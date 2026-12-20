import { useEffect, useState, useCallback } from 'react'

// Aviso temporal no bloqueante: sustituye a alert() para confirmaciones
// y errores pequeños. Se cierra solo a los ~3 segundos.
export function useToast() {
  const [message, setMessage] = useState<string | null>(null)
  const showToast = useCallback((msg: string) => setMessage(msg), [])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), 2800)
    return () => clearTimeout(t)
  }, [message])
  return { message, showToast }
}

export function Toast({ message, className }: { message: string | null; className?: string }) {
  if (!message) return null
  return <div className={`toast${className ? ` ${className}` : ''}`} role="status">{message}</div>
}
