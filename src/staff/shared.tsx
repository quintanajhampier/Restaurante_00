import type { Order } from '../types'

// Rango de fechas local (inicio del día en la zona horaria del restaurante)
export function startOfToday(): number { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() }
export function startOfWeek(): number {
  const now = new Date()
  const monday = new Date(now)
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
  monday.setHours(0, 0, 0, 0)
  return monday.getTime()
}
export function startOfMonth(): number { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime() }

export const fmtMoney = (n: number) => `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// Mesas con pedido activo (no pagado ni cancelado): ocupadas.
// Al quedar pagado, la mesa vuelve a estar disponible.
export function activeTableIds(orders: Order[]): Set<string> {
  return new Set(orders.filter((o) => o.tableId && !['paid', 'cancelled'].includes(o.status)).map((o) => o.tableId))
}
