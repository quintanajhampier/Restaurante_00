import { useEffect, useRef, useState } from 'react'
import {
  qrTokenFromLocation, joinTableSession, resumeTableSession,
  loadStoredSession, clearStoredSession,
} from '../lib/sessionClient'
import { useAuth } from '../lib/auth'
import { Icon } from './Icon'
import { Logo } from './Logo'

/**
 * Puerta de entrada del cliente por enlace de mesa.
 * El cliente escanea el QR con la cámara; la URL /mesa/<token> valida el
 * token en el servidor, une (o reutiliza) la sesión abierta de la mesa y
 * entra directo al menú. La validación ocurre SIEMPRE, aunque Firebase
 * ya tenga un usuario autenticado (recarga, re-escaneo o sesión previa):
 * así una sesión cerrada por caja obliga a abrir una nueva, y un enlace
 * revocado bloquea el acceso de inmediato. El personal con sesión de
 * trabajador no pasa por la puerta: ve su panel normal.
 */
export function TableGate({ onReady }: { onReady: () => void }) {
  const [status, setStatus] = useState<'joining' | 'error'>('joining')
  const [message, setMessage] = useState('')
  const { user } = useAuth()
  const startedRef = useRef(false)

  const isStaff = user !== null && !user.isAnonymous && user.role !== 'client'

  useEffect(() => {
    if (isStaff) { onReady(); return }
    if (startedRef.current) return
    startedRef.current = true

    const token = qrTokenFromLocation()
    if (!token) {
      setStatus('error')
      setMessage('Este enlace no corresponde a una mesa. Usa el código QR pegado en tu mesa.')
      return
    }

    let cancelled = false
    const run = async () => {
      try {
        // 1. ¿Hay una sesión guardada en este celular y sigue abierta y
        // válida para este enlace? (recarga, cierre del navegador,
        // reinicio del celular). El servidor verifica los participantes
        // y devuelve autenticación fresca antes de entrar.
        const stored = loadStoredSession()
        if (stored) {
          const resumed = await resumeTableSession(token, stored.sessionId)
          if (cancelled) return
          if (resumed) { onReady(); return }
        }
        // 2. Sin sesión guardada válida: el servidor reutiliza la sesión
        // abierta de la mesa o crea exactamente una, y autentica el celular
        // para ella. Cubre primer escaneo y sesión cerrada por caja: el
        // mismo QR permite iniciar una nueva sesión.
        await joinTableSession(token)
        if (!cancelled) onReady()
      } catch (err) {
        if (cancelled) return
        setMessage(err instanceof Error ? err.message : 'No se pudo abrir el menú de la mesa.')
        setStatus('error')
        clearStoredSession()
      }
    }
    void run()
    return () => { cancelled = true }
  }, [isStaff, onReady])

  if (isStaff) return null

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
