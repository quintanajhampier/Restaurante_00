import { useEffect, useState } from 'react'
import { Icon } from './Icon'

export const RETENTION_DAYS = 40
export const RETENTION_WARN_MS = 5 * 86400000

/**
 * Cronómetro unificado del ciclo de retención de 40 días. Recibe la fecha
 * de inicio del ciclo vigente y muestra en vivo (se actualiza solo) los
 * días y horas restantes. Cuando faltan 5 días o menos se pone rojo y
 * muestra el aviso de descarga.
 */
export function RetentionTimer({ startedAt, label }: { startedAt: number | null; label: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])

  const end = (startedAt ?? now) + RETENTION_DAYS * 86400000
  const remainingMs = Math.max(0, end - now)
  const days = Math.floor(remainingMs / 86400000)
  const hours = Math.floor((remainingMs % 86400000) / 3600000)
  const warn = remainingMs <= RETENTION_WARN_MS

  return <div className={`retention-timer ${warn ? 'warn' : ''}`}>
    <div className="retention-clock">
      <Icon name="clock" size={15} />
      <span>{days}<small>d</small> {hours}<small>h</small></span>
    </div>
    <small>{label}</small>
    {warn && <p>Descarga tus registros, no te olvides o serán eliminados de manera automática</p>}
  </div>
}
