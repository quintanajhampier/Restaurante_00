import type { VercelRequest, VercelResponse } from '@vercel/node'

// Orígenes permitidos: localhost en desarrollo y cualquier preview o
// producción publicada en vercel.app. Sin comodines abiertos.
const ALLOWED_ORIGINS = [
  'http://localhost:8443',
  'https://localhost:8443',
]

export function applyCors(req: VercelRequest, res: VercelResponse): void {
  const origin = req.headers.origin ?? ''
  const isVercelApp = /\.vercel\.app$/.test(origin)
  const allowed = ALLOWED_ORIGINS.includes(origin) || isVercelApp
  res.setHeader('Access-Control-Allow-Origin', allowed ? origin : ALLOWED_ORIGINS[0])
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.setHeader('Access-Control-Max-Age', '86400')
  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }
}

/** Respuesta genérica: sin detalles internos ni tokens en el cuerpo o logs. */
export function sendError(res: VercelResponse, status: number, message: string): void {
  res.status(status).json({ error: message })
}

export async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  const body = req.body
  if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>
  return {}
}

export function bearerOf(req: VercelRequest): string | null {
  const header = req.headers.authorization
  return typeof header === 'string' ? header : null
}
