import { useEffect, useState } from 'react'

// Ciclo unificado de retención de registros: 40 días en Caja,
// Ventas y reportes, Reseñas privadas y Gastos e insumos.
export const RETENTION_DAYS = 40
export const RETENTION_WARN_DAYS = 5
export const RETENTION_WARNING =
  'Descarga tus registros, no te olvides o serán eliminados de manera automática'

/**
 * Cuadradito de retención en tiempo real: muestra los días y horas
 * restantes del ciclo de 40 días (se actualiza cada minuto) y pasa a
 * rojo cuando faltan 5 días o menos.
 */
export function RetentionTimer({ startedAt, label = 'Ciclo de 40 días' }: {
  startedAt: number | null
  label?: string
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])

  const end = startedAt !== null ? startedAt + RETENTION_DAYS * 86400000 : null
  const remaining = end !== null ? Math.max(0, end - now) : RETENTION_DAYS * 86400000
  const days = Math.floor(remaining / 86400000)
  const hours = Math.floor((remaining % 86400000) / 3600000)
  const urgent = days <= RETENTION_WARN_DAYS

  return <div className={`retention-timer${urgent ? ' urgent' : ''}`} role="status" aria-live="polite">
    <b>{days}<small>d</small> {String(hours).padStart(2, '0')}<small>h</small></b>
    <span>{label}</span>
    {urgent && <p>{RETENTION_WARNING}</p>}
  </div>
}
