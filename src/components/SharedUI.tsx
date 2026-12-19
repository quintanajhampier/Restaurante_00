import { Icon } from './Icon'

export function Logo({ compact = false }: { compact?: boolean }) {
  return <div className="logo-wrap"><div className="logo-mark">S</div>{!compact && <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>}</div>
}

export function ErrorBanner({ message, onClose }: { message: string | null | undefined; onClose?: () => void }) {
  if (!message) return null
  return <div className="login-error" style={{ margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 10 }}>
    <span style={{ flex: 1 }}>{message}</span>
    {onClose && <button onClick={onClose} style={{ border: 0, background: 'none', color: '#b44f35', fontWeight: 800 }}>×</button>}
  </div>
}

export const ORDER_STATUS_INFO: Record<string, [string, string]> = {
  pending_review: ['Pendiente de revisión', 'amber'],
  accepted: ['Pedido aceptado', 'blue'],
  preparing: ['En preparación', 'amber'],
  ready: ['Listo para entregar', 'green'],
  delivered: ['Entregado', 'green'],
  pending_payment: ['Pendiente de pago', 'purple'],
  paid: ['Pagado', 'green'],
  cancelled: ['Cancelado', 'red'],
}
