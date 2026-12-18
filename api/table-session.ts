import type { VercelRequest, VercelResponse } from '@vercel/node'
import { FieldValue } from 'firebase-admin/firestore'
import { applyCors, sendError, readJsonBody, bearerOf } from '../server/apiUtils'
import { getAdminApp, getAdminDb, getAdminAuth, requireStaffRole, hashQrToken } from '../server/firebaseAdmin'
import type { Auth as FirebaseAuth } from 'firebase-admin/auth'

/**
 * POST /api/table-session
 * Gestiona sesiones de mesa (compartidas por mesa).
 * Acciones:
 *  - join:   { qrToken }                  -> sesión anónima (nueva o compartida)
 *  - resume: { qrToken, storedSessionId } -> valida la sesión guardada y
 *             reexpide autenticación con claims frescos; si la sesión
 *             guardada ya no sirve (cerrada por caja, otra mesa), abre
 *             una nueva con el mismo enlace.
 *  - close:  { sessionId } + Authorization -> caja cierra sesión (solo si todo pagado)
 *
 * El enlace siempre se valida en el servidor contra el hash guardado.
 * Nunca se confía en tableId o sessionId enviados sin validar.
 */

const OPEN_ORDER_STATUSES = ['pending_review', 'accepted', 'preparing', 'ready', 'delivered', 'pending_payment']

interface SessionDoc {
  tableId: string
  status: 'open' | 'closed'
  participants: string[]
}

/**
 * Resuelve la identidad del celular para una sesión de cliente. Si trae
 * un ID Token de una sesión de cliente válida (custom token de este
 * flujo) se reutiliza ese usuario; cualquier otra credencial (p. ej. un
 * miembro del personal) se ignora y se crea un usuario anónimo nuevo,
 * para no mezclar identidades del personal con participantes de mesa.
 */
async function resolveClientUid(auth: FirebaseAuth, bearer: string | null): Promise<string> {
  if (bearer) {
    try {
      const decoded = await auth.verifyIdToken(bearer, true)
      if (decoded.firebase?.sign_in_provider === 'custom') return decoded.uid
    } catch { /* token ausente o inválido: se crea usuario nuevo */ }
  }
  return (await auth.createUser({})).uid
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
    // JOIN: escaneo del QR. Crea (o reutiliza) la sesión de la mesa.
    // -------------------------------------------------------
    if (action === 'join') {
      const qrToken = typeof body.qrToken === 'string' ? body.qrToken.trim() : ''
      if (!qrToken || qrToken.length > 200) { sendError(res, 400, 'Enlace no válido.'); return }

      const resolved = await resolveQrToken(db, qrToken)
      if (!resolved) {
        sendError(res, 401, 'Este enlace ya no está activo. Pide al personal que te asigne uno nuevo.')
        return
      }

      const auth = getAdminAuth()

      // Reutiliza la identidad anónima ya presente en el celular si su
      // ID Token es válido; si no, crea un usuario anónimo nuevo.
      const participantUid = await resolveClientUid(auth, bearerOf(req))

      // Transacción: reutiliza la sesión abierta de la mesa o crea
      // exactamente una, aunque dos celulares escaneen a la vez.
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
          if (!participants.includes(participantUid)) participants.push(participantUid)
          tx.update(existing.ref, { participants })
          return { sessionId: existing.id, tableId: resolved.tableId, reused: true }
        }
        const ref = db.collection('table_sessions').doc()
        tx.set(ref, {
          tableId: resolved.tableId,
          status: 'open',
          participants: [participantUid],
          openedAt: FieldValue.serverTimestamp(),
          closedAt: null,
        })
        return { sessionId: ref.id, tableId: resolved.tableId, reused: false }
      })

      // Token personalizado: el celular queda autenticado como el
      // usuario anónimo recién creado, con la mesa y sesión en sus claims.
      const customToken = await auth.createCustomToken(participantUid, {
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
    // RESUME: recarga, cierre del navegador o re-escaneo. Valida el
    // enlace y la sesión guardada en el celular contra la base de
    // datos: sigue abierta, corresponde a la mesa del enlace Y este
    // celular es participante. Siempre reexpide un custom token con
    // claims frescos para garantizar la autenticación antes de entrar.
    // Si la sesión guardada ya no sirve (cerrada por caja, de otra
    // mesa o inexistente), el mismo QR abre una nueva.
    // -------------------------------------------------------
    if (action === 'resume') {
      const qrToken = typeof body.qrToken === 'string' ? body.qrToken.trim() : ''
      const storedSessionId = typeof body.storedSessionId === 'string' ? body.storedSessionId.trim() : ''
      if (!qrToken || qrToken.length > 200) { sendError(res, 400, 'Enlace no válido.'); return }

      const resolved = await resolveQrToken(db, qrToken)
      if (!resolved) {
        sendError(res, 401, 'Este enlace ya no está activo. Pide al personal que te asigne uno nuevo.')
        return
      }

      const auth = getAdminAuth()
      // Autenticación del celular: si ya trae una sesión de cliente
      // válida se reutiliza ese usuario; si no, se crea uno anónimo.
      // Sin usuario autenticado no se puede entrar (las reglas lo exigen).
      const participantUid = await resolveClientUid(auth, bearerOf(req))

      // 1. La sesión guardada sirve si sigue abierta, corresponde a la
      // mesa del enlace y este celular es participante (o se le agrega).
      let sessionId: string | null = null
      if (storedSessionId) {
        try {
          sessionId = await db.runTransaction(async (tx) => {
            const ref = db.collection('table_sessions').doc(storedSessionId)
            const snap = await tx.get(ref)
            if (!snap.exists) return null
            const data = snap.data() as Partial<SessionDoc>
            if (data.status !== 'open' || data.tableId !== resolved.tableId) return null
            const participants: string[] = Array.isArray(data.participants) ? [...data.participants] : []
            if (!participants.includes(participantUid)) {
              participants.push(participantUid)
              tx.update(ref, { participants })
            }
            return storedSessionId
          })
        } catch {
          sessionId = null
        }
      }

      // 2. Sin sesión guardada válida (cerrada por caja, de otra mesa o
      // inexistente): reutiliza la sesión abierta de la mesa o crea una
      // nueva; el mismo QR siempre permite volver a pedir.
      if (!sessionId) {
        sessionId = await db.runTransaction(async (tx) => {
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
            if (!participants.includes(participantUid)) participants.push(participantUid)
            tx.update(existing.ref, { participants })
            return existing.id
          }
          const ref = db.collection('table_sessions').doc()
          tx.set(ref, {
            tableId: resolved.tableId,
            status: 'open',
            participants: [participantUid],
            openedAt: FieldValue.serverTimestamp(),
            closedAt: null,
          })
          return ref.id
        })
      }

      // Custom token con claims frescos de mesa y sesión: el celular
      // entra garantizado como participante autenticado.
      const customToken = await auth.createCustomToken(participantUid, {
        tableId: resolved.tableId,
        sessionId,
      })
      res.status(200).json({ valid: true, customToken, sessionId, tableId: resolved.tableId })
      return
    }

    // -------------------------------------------------------
    // CLOSE: caja cierra la sesión cuando TODOS los pedidos están pagados.
    // Autorización por ID Token del personal (caja, admin, owner).
    // -------------------------------------------------------
    if (action === 'close') {
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
      if (!sessionId) { sendError(res, 400, 'Datos incompletos.'); return }

      try {
        await requireStaffRole(bearerOf(req), ['cashier', 'owner', 'admin'])
      } catch (err) {
        const code = err instanceof Error ? err.message : ''
        if (code === 'UNAUTHENTICATED') { sendError(res, 401, 'Inicia sesión de nuevo.'); return }
        if (code === 'SERVER_MISCONFIGURED') { sendError(res, 500, 'El servidor no está configurado. Revisa los Secrets de Vercel.'); return }
        sendError(res, 403, 'Solo el personal de caja puede cerrar la sesión de una mesa.')
        return
      }

      const sessionRef = db.collection('table_sessions').doc(sessionId)
      try {
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(sessionRef)
          if (!snap.exists) throw new Error('SESSION_NOT_FOUND')
          const data = snap.data() as Partial<SessionDoc>
          if (data.status === 'closed') return // idempotente

          const tableId = String(data.tableId ?? '')
          // Consultas NO están permitidas dentro de una transacción:
          // primero se leen los pedidos abiertos de la sesión fuera de
          // ella y aquí solo se revalida cada documento individual.
          for (const status of OPEN_ORDER_STATUSES) {
            const q = await tx.get(
              db.collection('orders')
                .where('sessionId', '==', sessionId)
                .where('status', '==', status)
                .limit(1),
            )
            if (!q.empty) throw new Error('UNPAID_ORDERS')
          }

          tx.update(sessionRef, { status: 'closed', closedAt: FieldValue.serverTimestamp() })
          if (tableId) tx.update(db.collection('tables').doc(tableId), { status: 'free' })
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : ''
        if (msg === 'SESSION_NOT_FOUND') { sendError(res, 404, 'La sesión no existe.'); return }
        if (msg === 'UNPAID_ORDERS') { sendError(res, 409, 'Hay pedidos sin pagar en esta mesa. Cobra todos antes de cerrar la sesión.'); return }
        throw err
      }

      res.status(200).json({ ok: true })
      return
    }

    sendError(res, 400, 'Acción no reconocida.')
  } catch (err) {
    console.error('[table-session] error:', err instanceof Error ? err.message : err)
    sendError(res, 500, 'No se pudo completar la operación.')
  }
}
