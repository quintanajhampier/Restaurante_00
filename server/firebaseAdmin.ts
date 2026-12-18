import crypto from 'node:crypto'
import { initializeApp, getApps, cert, type App } from 'firebase-admin/app'
import { getAuth, type Auth } from 'firebase-admin/auth'
import { getFirestore, type Firestore, FieldValue } from 'firebase-admin/firestore'

// Credenciales del servidor: SOLO variables de entorno (Secrets de Vercel).
// Nunca se exponen al frontend ni se registran en logs.
function requireEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error('SERVER_MISCONFIGURED')
  return value
}

let cachedApp: App | null = null

export function getAdminApp(): App {
  if (cachedApp) return cachedApp
  const projectId = requireEnv('FIREBASE_PROJECT_ID')
  const clientEmail = requireEnv('FIREBASE_CLIENT_EMAIL')
  const privateKey = requireEnv('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n')
  const existing = getApps()
  cachedApp = existing.length > 0
    ? existing[0]
    : initializeApp({ credential: cert({ projectId, clientEmail, privateKey }), projectId })
  return cachedApp
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp())
}

export function getAdminDb(): Firestore {
  return getAdminDbCached()
}

let cachedDb: Firestore | null = null
function getAdminDbCached(): Firestore {
  if (!cachedDb) cachedDb = getFirestore(getAdminApp())
  return cachedDb
}

export { FieldValue }

export interface StaffIdentity {
  uid: string
  role: string
}

/**
 * Verifica el Firebase ID Token del encabezado Authorization y comprueba
 * que el usuario sea personal activo con uno de los roles indicados.
 * Nunca registra el token ni los secretos.
 */
export async function requireStaffRole(bearer: string | null, roles: string[]): Promise<StaffIdentity> {
  if (!bearer || !bearer.startsWith('Bearer ')) throw new Error('UNAUTHENTICATED')
  const idToken = bearer.slice(7).trim()
  if (!idToken) throw new Error('UNAUTHENTICATED')
  const decoded = await getAdminAuth().verifyIdToken(idToken, true)
  const snap = await getAdminDb().collection('employees').doc(decoded.uid).get()
  if (!snap.exists) throw new Error('FORBIDDEN')
  const data = snap.data() ?? {}
  if (data.status !== 'active' || !roles.includes(String(data.role))) throw new Error('FORBIDDEN')
  return { uid: decoded.uid, role: String(data.role) }
}

/** Token QR de alta entropía: 32 bytes aleatorios en base64url (~256 bits). */
export function generateQrToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

/** Nunca se guarda el token en claro: solo su hash SHA-256. */
export function hashQrToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}

function encryptionKey(): Buffer {
  const raw = requireEnv('QR_ENCRYPTION_KEY')
  const key = Buffer.from(raw, 'hex')
  if (key.length !== 32) throw new Error('SERVER_MISCONFIGURED')
  return key
}

/** Versión cifrada del token (AES-256-GCM) para poder re-descargar el mismo QR. */
export function encryptQrToken(token: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [iv.toString('hex'), tag.toString('hex'), encrypted.toString('hex')].join(':')
}

export function decryptQrToken(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':')
  if (!ivHex || !tagHex || !dataHex) throw new Error('SERVER_MISCONFIGURED')
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivHex, 'hex'))
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8')
}
