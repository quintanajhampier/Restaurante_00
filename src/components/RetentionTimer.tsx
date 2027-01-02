import { useEffect, useState } from 'react'

export const RETENTION_DAYS = 40
export const RETENTION_WARN_MS = 5 * 86400000

/** Reloj compartido que avanza cada minuto sin recargar la página.
 * Los paneles lo usan para recalcular los días restantes del ciclo y
 * disparar la limpieza automática apenas llega a cero. */
export function useMinuteTick(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  return now
}

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * Cronómetro en vivo del ciclo de retención de 40 días, en formato
 * horizontal DÍAS : HORAS : MINUTOS. Se actualiza solo cada segundo.
 * Cuando faltan 5 días o menos se pone rojo y muestra el aviso de
 * descarga; al llegar a cero se queda en 00 : 00 : 00.
 */
export function RetentionTimer({ startedAt, label }: { startedAt: number | null; label: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const end = (startedAt ?? now) + RETENTION_DAYS * 86400000
  const remainingMs = Math.max(0, end - now)
  const totalMinutes = Math.floor(remainingMs / 60000)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const mins = totalMinutes % 60
  const warn = remainingMs <= RETENTION_WARN_MS

  return <div className={`retention-timer ${warn ? 'warn' : ''}`}>
    <div className="retention-cells" role="timer" aria-label={`${label}: faltan ${days} días, ${hours} horas y ${mins} minutos`}>
      <div className="retention-cell"><strong>{pad(days)}</strong><small>Días</small></div>
      <i>:</i>
      <div className="retention-cell"><strong>{pad(hours)}</strong><small>Horas</small></div>
      <i>:</i>
      <div className="retention-cell"><strong>{pad(mins)}</strong><small>Min</small></div>
    </div>
    <small className="retention-label">{label}</small>
    {warn && <p>Descarga tus registros, no te olvides o serán eliminados de manera automática</p>}
  </div>
}
