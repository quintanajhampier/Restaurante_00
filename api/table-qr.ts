import type { VercelRequest, VercelResponse } from '@vercel/node'
import { applyCors, sendError, readJsonBody, bearerOf } from '../apiUtils'
import { FieldValue } from 'firebase-admin/firestore'
import { getAdminApp, getAdminDb, requireStaffRole, generateQrToken, hashQrToken, encryptQrToken, decryptQrToken } from '../firebaseAdmin'

/**
 * POST /api/table-qr
 * Panel de administración: gestiona credenciales QR por mesa.
 * Acciones:
 *  - status:  { tableId }                     -> { hasCredential, revoked }
 *  - generate:{ tableId }                     -> { qrToken } (solo esta vez)
 *  - reveal:  { tableId }                     -> { qrToken } (re-descarga, sin revocar)
 *  - revoke:  { tableId }                     -> { ok }
 *  - rotate:  { tableId }                     -> { qrToken } (revoca y genera nuevo)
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
    sendError(res, 403, 'Solo el administrador puede gestionar los códigos QR.')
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
      const tokenHash = hashQrToken(token)
      const encrypted = encryptQrToken(token)

      await credRef.set({
        tokenHash,
        encryptedToken: encrypted,
        revoked: false,
        rotatedAt: FieldValue.serverTimestamp(),
      }, { merge: true })

      res.status(200).json({ qrToken })
      return
    }

    if (action === 'reveal') {
      const snap = await credRef.get()
      if (!snap.exists) { sendError(res, 404, 'Esta mesa aún no tiene un QR generado.'); return }
      const data = snap.data() ?? {}
      if (data.revoked === true) { sendError(res, 409, 'El QR de esta mesa está revocado. Regénéralo primero.'); return }
      const token = decryptQrToken(String(data.encryptedToken ?? ''))
      res.status(200).json({ qrToken: token })
      return
    }

    if (action === 'revoke') {
      await credRef.set({ revoked: true, revokedAt: FieldValue.serverTimestamp() }, { merge: true })
      res.status(200).json({ ok: true })
      return
    }

    sendError(res, 400, 'Acción no reconocida.')
  } catch (err) {
    const code = err instanceof Error ? err.message : 'UNKNOWN'
    if (code === 'SERVER_MISCONFIGURED') { sendError(res, 500, 'El servidor no está configurado. Revisa los Secrets de Vercel.'); return }
    console.error('[table-qr] error:', code)
    sendError(res, 500, 'No se pudo procesar la operación del QR.')
  }
}
