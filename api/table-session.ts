import type { VercelRequest, VercelResponse } from '@vercel/node'
import { applyCors, sendError, readJsonBody, bearerOf } from '../apiUtils'
import { getAdminApp, getAdminDb, hashQrToken } from '../firebaseAdmin'

/**
 * POST /api/table-session
 * Gestiona sesiones de mesa (compartidas por mesa).
 * Acciones:
 *  - join:   { qrToken }                 -> sesión anónima (nueva o compartida)
 *  - resume: { qrToken, uid }            -> recupera la sesión abierta al recargar
 *  - close:  { sessionId, Authorization} -> caja cierra sesión (solo si todo pagado)
 *
 * El QR siempre se valida en el servidor contra el hash guardado.
 * Nunca se confía en tableId o sessionId enviados sin validar.
 */

interface SessionDoc {
  tableId: string
  status: 'open' | 'closed'
  participants: string[]
}

async function resolveQrToken(db: FirebaseFirestore.Firestore, qrToken: string): Promise<{ tableId: string } | null> {
  const tokenHash = hashQrToken(qrToken)
  const snap = await db.collection('table_credentials')
    .where('tokenHash', '==', tokenHash)
    .limit(1)
    .get()
  const doc = snap.docs[0]
  if (!doc || doc.get('revoked') === true) return null
  return { tableId: doc.id }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res)
  if (req.method !== 'POST') {
    sendError(res, 405, 'Método no permitido.')
    return
  }

  try {
    getAdminApp()
  } catch {
    sendError(res, 500, 'El servidor no está configurado. Revisa los Secrets de Vercel.')
    return
  }

  const db = getAdminDb()
  const body = await readJsonBody(req)
  const action = typeof body.action === 'string' ? body.action : ''

  try {
    // -------------------------------------------------------
    // JOIN
    // -------------------------------------------------------
    if (action === 'join') {
      const qrToken = typeof body.qrToken === 'string' ? body.qrToken.trim() : ''
      if (!qrToken || qrToken.length > 200) { sendError(res, 400, 'Código QR no válido.'); return }

      const resolved = await resolveQrToken(db, qrToken)
      if (!resolved) {
        sendError(res, 401, 'Este código QR ya no está activo. Pide al personal que te asigne uno nuevo.')
        return
      }

      const { getAdminAuth } = await import('../firebaseAdmin')
      const auth = getAdminAuth()
      const anon = await auth.createUser({})

      // Transacción: reutiliza la sesión abierta o crea exactamente una.
      const result = await db.runTransaction(async (tx) => {
        const openSnap = await tx.get(
          db.collection('table_sessions')
            .where('tableId', '==', resolved.tableId)
            .where('status', '==', 'open')
            .limit(1),
        )
        const existing = openSnap.docs[0]
        if (existing) {
          const data = existing.data() as Partial<SessionDoc>
          const participants: string[] = Array.isArray(data.participants) ? [...data.participants] : []
          if (!participants.includes(anon.uid)) participants.push(anon.uid)
          tx.update(existing.ref, { participants })
          return { sessionId: existing.id, tableId: resolved.tableId, reused: true }
        }
        const ref = db.collection('table_sessions').doc()
        tx.set(ref, {
          tableId: resolved.tableId,
          status: 'open',
          participants: [anon.uid],
          openedAt: FieldValue.serverTimestamp(),
          closedAt: null,
        })
        return { sessionId: ref.id, tableId: resolved.tableId, reused: false }
      })

      const customToken = await auth.createCustomToken(anon.uid, {
        tableId: result.tableId,
        sessionId: result.sessionId,
      })
      res.status(200).json({
        customToken,
        tableId: result.tableId,
        sessionId: result.sessionId,
        reused: result.reused,
      })
      return
    }

    // -------------------------------------------------------
    // RESUME: recarga, cierre del navegador o reconexión
    // -------------------------------------------------------
    if (action === 'resume') {
      const qrToken = typeof body.qrToken === 'string' ? body.qrToken.trim() : ''
      const uid = typeof body.uid === 'string' ? body.uid.trim() : ''
      if (!qrToken || qrToken.length > 200 || !uid) { sendError(res, 400, 'Datos incompletos para recuperar la sesión.'); return }

      const resolved = await resolveQrToken(db, qrToken)
      if (!resolved) { sendError(res, 401, 'Este código QR ya no está activo.'); return }

      const openSnap = await db.collection('table_sessions')
        .where('tableId', '==', resolved.tableId)
        .where('status', '==', 'open')
        .limit(1)
        .get()
      const existing = openSnap.docs[0]
      if (!existing) {
        res.status(200).json({ open: false })
        return
      }
      const data = existing.data() as Partial<SessionDoc>
      if (!Array.isArray(data.participants) || !data.participants.includes(uid)) {
        const participants: string[] = Array.isArray(data.participants) ? [...data.participants, uid] : [uid]
        await existing.ref.update({ participants })
      }
      res.status(200).json({ open: true, sessionId: existing.id, tableId: resolved.tableId })
      return
    }

    // -------------------------------------------------------
    // CLOSE: caja cierra la sesión cuando TODOS los pedidos están pagados
    // -------------------------------------------------------
    if (action === 'close') {
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
      const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : ''
      if (!sessionId || !idToken) { sendError(res, 400, 'Datos incompletos.'); return }

      const { getAdminAuth, requireStaffRole } = await import('../firebaseAdmin')
      await getAdminAuth().verifyIdToken(idToken, true)
      await requireStaffRole(bearerOf(req), ['cashier', 'owner', 'admin'])

      const sessionRef = db.collection('table_sessions').doc(sessionId)
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(sessionRef)
        if (!snap.exists) throw new Error('SESSION_NOT_FOUND')
        const data = snap.data() as Partial<SessionDoc>
        if (data.status === 'closed') return // idempotente

        const tableId = String(data.tableId ?? '')
        const unpaid = await tx.get(
          db.collection('orders')
            .where('sessionId', '==', sessionId)
            .where('status', 'in', ['pending_review', 'accepted', 'preparing', 'ready', 'delivered', 'pending_payment']),
        )
        if (!unpaid.empty) throw new Error('UNPAID_ORDERS')

        tx.update(sessionRef, { status: 'closed', closedAt: FieldValue.serverTimestamp() })
        if (tableId) tx.update(db.collection('tables').doc(tableId), { status: 'free' })
      })

      res.status(200).json({ ok: true })
      return
    }

    sendError(res, 400, 'Acción no reconocida.')
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'UNKNOWN'
    if (msg === 'SESSION_NOT_FOUND') { sendError(res, 404, 'La sesión no existe.'); return }
    if (msg === 'UNPAID_ORDERS') { sendError(res, 409, 'Hay pedidos sin pagar en esta mesa. Cobra todos antes de cerrar la sesión.'); return }
    console.error('[table-session] error:', msg)
    sendError(res, 500, 'No se pudo completar la operación.')
  }
}
