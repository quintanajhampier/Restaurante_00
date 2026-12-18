import { signInWithCustomToken } from 'firebase/auth'
import { auth as authNullable } from './firebase'
import type { Auth } from 'firebase/auth'
import type { TableLinkStatus } from '../types'

// La app solo monta estas vistas cuando firebaseInitError es null.
const auth = authNullable as Auth

// El enlace llega como /mesa/<token>; también se acepta ?t=<token>
// por compatibilidad con enlaces previos.
export function qrTokenFromLocation(): string | null {
  const path = window.location.pathname
  const pathMatch = path.match(/^\/mesa\/([A-Za-z0-9_-]+)\/?$/)
  if (pathMatch) return pathMatch[1]
  const param = new URLSearchParams(window.location.search).get('t')
  return param && /^[A-Za-z0-9_-]+$/.test(param) ? param : null
}

// ------------------------------------------------------------------
// Persistencia local de la sesión (el token del enlace NO se guarda,
// solo el ID de sesión; sin él no se puede hacer nada).
// ------------------------------------------------------------------

const SESSION_KEY = 'casa_misti_table_session'

export interface StoredSession {
  sessionId: string
  tableId: string
}

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredSession>
    if (typeof parsed.sessionId === 'string' && typeof parsed.tableId === 'string') {
      return { sessionId: parsed.sessionId, tableId: parsed.tableId }
    }
  } catch {
    // almacenamiento dañado: se ignora
  }
  return null
}

export function storeSession(session: StoredSession): void {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)) } catch { /* sin storage */ }
}

export function clearStoredSession(): void {
  try { localStorage.removeItem(SESSION_KEY) } catch { /* sin storage */ }
}

// ------------------------------------------------------------------
// Llamadas al backend (Vercel Functions). Nunca se envía ni recibe
// el token de enlace por canales distintos a estas peticiones.
// ------------------------------------------------------------------

async function apiPost<T>(path: string, body: Record<string, unknown>, idToken?: string): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({})) as Record<string, unknown>
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'No se pudo completar la operación.')
  }
  return data as T
}

export interface JoinResult {
  tableId: string
  sessionId: string
}

export interface ResumeResult {
  sessionId: string
  tableId: string
}

/**
 * Escaneo del enlace: valida el token en el servidor, crea (o reutiliza)
 * la sesión de la mesa y deja el celular autenticado con Firebase
 * (usuario anónimo interno vía custom token).
 */
export async function joinTableSession(qrToken: string): Promise<JoinResult> {
  const data = await apiPost<{ customToken: string; tableId: string; sessionId: string }>(
    '/api/table-session', { action: 'join', qrToken })
  // La sesión de Firebase anterior (si existía) se reemplaza por la nueva.
  await signInWithCustomToken(auth, data.customToken)
  const session = { sessionId: data.sessionId, tableId: data.tableId }
  storeSession(session)
  return session
}

/**
 * Valida contra el servidor la sesión guardada en este celular:
 * sigue abierta, pertenece a la mesa del enlace escaneado y este
 * celular es participante (o queda agregado). El servidor siempre
 * devuelve un custom token con claims frescos: se firma para
 * garantizar la autenticación antes de entrar. Si la sesión guardada
 * dejó de servir (cerrada por caja, otra mesa), el servidor une a la
 * sesión abierta de la mesa o crea una nueva con el mismo enlace.
 * Sirve para recargar, reabrir el navegador o re-escanear el enlace.
 */
export async function resumeTableSession(qrToken: string, storedSessionId: string): Promise<ResumeResult> {
  // El ID Token actual (si existe) permite al servidor reutilizar la
  // misma identidad del celular en vez de crear usuarios nuevos.
  const idToken = await auth.currentUser?.getIdToken()
  const data = await apiPost<{ customToken: string; sessionId: string; tableId: string }>('/api/table-session',
    { action: 'resume', qrToken, storedSessionId }, idToken)
  await signInWithCustomToken(auth, data.customToken)
  const session = { sessionId: data.sessionId, tableId: data.tableId }
  storeSession(session)
  return session
}

/**
 * Caja cierra la sesión de la mesa cuando todos sus pedidos están pagados.
 * Autorizada con el ID Token del personal (caja, admin, owner).
 */
export async function closeTableSession(sessionId: string, idToken: string): Promise<void> {
  await apiPost<{ ok: boolean }>('/api/table-session', { action: 'close', sessionId }, idToken)
}

// ------------------------------------------------------------------
// Admin: gestión de enlaces de mesa vía /api/table-qr
// ------------------------------------------------------------------

async function adminQrPost<T>(body: Record<string, unknown>, idToken: string): Promise<T> {
  return apiPost<T>('/api/table-qr', body, idToken)
}

function appOrigin(): string {
  return window.location.origin
}

/** URL pública que el admin convierte en QR: <origen>/mesa/<token> */
export function tableLinkUrl(qrToken: string): string {
  return `${appOrigin()}/mesa/${qrToken}`
}

export async function fetchTableLink(tableId: string, idToken: string): Promise<TableLinkStatus> {
  const data = await adminQrPost<{ hasCredential: boolean; revoked?: boolean }>(
    { action: 'status', tableId }, idToken)
  if (!data.hasCredential || data.revoked) {
    return { hasCredential: data.hasCredential, revoked: data.revoked === true, url: null }
  }
  // reveal devuelve el mismo token cifrado en la base de datos.
  const revealed = await adminQrPost<{ qrToken: string }>({ action: 'reveal', tableId }, idToken)
  return { hasCredential: true, revoked: false, url: tableLinkUrl(revealed.qrToken) }
}

export async function generateTableLink(tableId: string, idToken: string): Promise<string> {
  const data = await adminQrPost<{ qrToken: string }>({ action: 'generate', tableId }, idToken)
  return tableLinkUrl(data.qrToken)
}

export async function rotateTableLink(tableId: string, idToken: string): Promise<string> {
  const data = await adminQrPost<{ qrToken: string }>({ action: 'rotate', tableId }, idToken)
  return tableLinkUrl(data.qrToken)
}

export async function revokeTableLink(tableId: string, idToken: string): Promise<void> {
  await adminQrPost<{ ok: boolean }>({ action: 'revoke', tableId }, idToken)
}

/** Elimina el enlace (y cierra la sesión abierta) al borrar la mesa. */
export async function deleteTableLink(tableId: string, idToken: string): Promise<void> {
  await adminQrPost<{ ok: boolean }>({ action: 'delete', tableId }, idToken)
}
