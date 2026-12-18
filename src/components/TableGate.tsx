import { useEffect, useState } from 'react'
import { qrTokenFromLocation, joinTableSession, resumeTableSession, clearStoredSession } from '../lib/sessionClient'
import { useAuth } from '../lib/auth'
import { Icon } from './Icon'
import { Logo } from './Logo'

/**
 * Puerta de entrada del cliente por enlace de mesa.
 * El cliente escanea el QR con la cámara; la URL /mesa/<token> valida el
 * token en el servidor, une (o reutiliza) la sesión abierta de la mesa y
 * entra directo al menú. Si ya había una sesión abierta, la recupera.
 */
export function TableGate({ onReady }: { onReady: () => void }) {
  const [status, setStatus] = useState<'joining' | 'error'>('joining')
  const [message, setMessage] = useState('')
  const { user } = useAuth()

  useEffect(() => {
    if (user) { onReady(); return }
    const token = qrTokenFromLocation()
    if (!token) {
      setStatus('error')
      setMessage('Este enlace no corresponde a una mesa. Usa el código QR pegado en tu mesa.')
      return
    }

    let cancelled = false
    const run = async () => {
      try {
        // 1. ¿Hay sesión abierta para este enlace? (recarga / re-escaneo)
        const resumed = await resumeTableSession(token)
        if (cancelled) return
        if (!resumed) {
          // 2. Sin sesión abierta: crea una nueva (el enlace sigue válido).
          await joinTableSession(token)
        }
        if (!cancelled) onReady()
      } catch (err) {
        if (cancelled) return
        setMessage(err instanceof Error ? err.message : 'No se pudo abrir el menú de la mesa.')
        setStatus('error')
        // Sesión local obsoleta: sin ella la app no permite pedir.
        clearStoredSession()
      }
    }
    void run()
    return () => { cancelled = true }
  }, [user, onReady])

  if (user) return null

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand"><Logo /></div>
        {status === 'error' ? (
          <>
            <h1 className="login-title">Enlace no válido</h1>
            <p className="login-subtitle">{message}</p>
            <button className="login-submit" onClick={() => window.location.reload()}>
              Intentar de nuevo
            </button>
          </>
        ) : (
          <div className="login-loading">
            <div className="login-spinner" />
            <p>Abriendo el menú de tu mesa…</p>
          </div>
        )}
      </div>
    </div>
  )
}
