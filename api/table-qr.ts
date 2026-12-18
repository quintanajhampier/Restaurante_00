import type { VercelRequest, VercelResponse } from '@vercel/node'
import { applyCors, sendError, readJsonBody, bearerOf } from '../server/apiUtils'
import { getAdminApp, getAdminDb, requireStaffRole, generateQrToken, hashQrToken, encryptQrToken, decryptQrToken, FieldValue } from '../server/firebaseAdmin'

/**
 * POST /api/table-qr
 * Panel de administración: gestiona el enlace secreto de cada mesa.
 * Acciones:
 *  - status:  { tableId }        -> { hasCredential, revoked }
 *  - generate:{ tableId }        -> { qrToken } (solo esta vez, mesa nueva)
 *  - reveal:  { tableId }        -> { qrToken } (vuelve a entregar el mismo enlace)
 *  - revoke:  { tableId }        -> { ok } (invalida el enlace; la sesión abierta sigue hasta el pago)
 *  - rotate:  { tableId }        -> { qrToken } (revoca y genera uno nuevo)
 *  - delete:  { tableId }        -> { ok } (borra el enlace y cierra la sesión abierta)
 *
 * Autorización: solo personal activo con rol owner o admin.
 * El token vuelve en claro SOLO en la respuesta al administrador;
 * en la base de datos se guarda su hash + versión cifrada.
 */

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res)
  if (req.method !== 'POST') {
    sendError(res, 405, 'Método no permitido.')
    return
  }

  try {
    getAdminApp()
    await requireStaffRole(bearerOf(req), ['owner', 'admin'])
  } catch (err) {
    const code = err instanceof Error ? err.message : ''
    if (code === 'UNAUTHENTICATED') { sendError(res, 401, 'Inicia sesión de nuevo.'); return }
    if (code === 'SERVER_MISCONFIGURED') { sendError(res, 500, 'El servidor no está configurado. Revisa los Secrets de Vercel.'); return }
    sendError(res, 403, 'Solo el administrador puede gestionar los enlaces de mesa.')
    return
  }

  try {
    const body = await readJsonBody(req)
    const action = typeof body.action === 'string' ? body.action : ''
    const tableId = typeof body.tableId === 'string' ? body.tableId.trim() : ''
    if (!tableId) { sendError(res, 400, 'Falta la mesa.'); return }

    const db = getAdminDb()
    const credRef = db.collection('table_credentials').doc(tableId)

    if (action === 'status') {
      const snap = await credRef.get()
      if (!snap.exists) {
        res.status(200).json({ hasCredential: false })
        return
      }
      const data = snap.data() ?? {}
      res.status(200).json({ hasCredential: true, revoked: data.revoked === true })
      return
    }

    if (action === 'generate' || action === 'rotate') {
      const tableSnap = await db.collection('tables').doc(tableId).get()
      if (!tableSnap.exists) { sendError(res, 404, 'La mesa no existe.'); return }

      const token = generateQrToken()
      await credRef.set({
        tokenHash: hashQrToken(token),
        encryptedToken: encryptQrToken(token),
        revoked: false,
        rotatedAt: FieldValue.serverTimestamp(),
      }, { merge: true })

      res.status(200).json({ qrToken: token })
      return
    }

    if (action === 'reveal') {
      const snap = await credRef.get()
      if (!snap.exists) { sendError(res, 404, 'Esta mesa aún no tiene un enlace generado.'); return }
      const data = snap.data() ?? {}
      if (data.revoked === true) { sendError(res, 409, 'El enlace de esta mesa está revocado. Regénéralo primero.'); return }
      const token = decryptQrToken(String(data.encryptedToken ?? ''))
      res.status(200).json({ qrToken: token })
      return
    }

    if (action === 'revoke') {
      // Invalida el enlace para nuevos accesos. La sesión ya abierta
      // continúa hasta que caja cierre la cuenta.
      await credRef.set({ revoked: true, revokedAt: FieldValue.serverTimestamp() }, { merge: true })
      res.status(200).json({ ok: true })
      return
    }

    if (action === 'delete') {
      // La mesa se elimina: el enlace deja de existir y la sesión
      // abierta de la mesa se cierra de inmediato.
      const openSessions = await db.collection('table_sessions')
        .where('tableId', '==', tableId)
        .where('status', '==', 'open')
        .get()
      const batch = db.batch()
      openSessions.forEach((s) => batch.update(s.ref, { status: 'closed', closedAt: FieldValue.serverTimestamp() }))
      batch.delete(credRef)
      await batch.commit()
      res.status(200).json({ ok: true })
      return
    }

    sendError(res, 400, 'Acción no reconocida.')
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN'
    if (code === 'SERVER_MISCONFIGURED') { sendError(res, 500, 'El servidor no está configurado. Revisa los Secrets de Vercel.'); return }
    console.error('[table-qr] error:', code)
    sendError(res, 500, 'No se pudo procesar la operación del enlace.')
  }
}
