import { useState, useEffect } from 'react'
import { Icon } from '../components/Icon'
import { LogoutButton } from '../components/LogoutButton'
import { Logo, ErrorBanner } from '../components/SharedUI'
import { subscribeActiveOrders, subscribeTables, updateOrderStatus } from '../lib/firestore'
import type { IconName, Role, TableInfo, Order } from '../types'

// Cronómetro de cocina: cuenta cuánto tiempo lleva el pedido en demora
// desde que se tomó, y se congela cuando cocina lo marca como listo.
function KitchenTimer({ order }: { order: Order }) {
  const [now, setNow] = useState(() => Date.now())
  const running = !['ready', 'delivered', 'paid', 'cancelled'].includes(order.status)
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [running])
  const end = running ? now : (order.preparedAt ?? now)
  const elapsed = Math.max(0, end - (order.createdAt || end))
  const mins = Math.floor(elapsed / 60000)
  const secs = Math.floor((elapsed % 60000) / 1000)
  const late = running && mins >= 15
  return <span className={`order-timer ${late ? 'late' : ''} ${!running ? 'done' : ''}`}>
    <Icon name="clock" size={12} />
    {running ? `Demorado: ${mins}:${String(secs).padStart(2, '0')}` : `Listo en ${mins} min`}
  </span>
}

// Cocina solo escucha los estados que muestra su tablero; el histórico
// pagado/cancelado no se descarga aquí.
const KITCHEN_STATUSES: Order['status'][] = ['pending_review', 'accepted', 'preparing', 'ready']

export function KitchenApp({ role }: { role: Role }) {
  const [orders, setOrders] = useState<Order[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    const unsubO = subscribeActiveOrders(KITCHEN_STATUSES, (items) => { setOrders(items); setLoading(false) }, setError)
    const unsubT = subscribeTables(setTables, setError)
    return () => { unsubO(); unsubT() }
  }, [])

  const newOrders = orders.filter((o) => ['pending_review', 'accepted'].includes(o.status))
  const prepOrders = orders.filter((o) => o.status === 'preparing')
  const readyOrders = orders.filter((o) => o.status === 'ready')

  const handleStatus = async (id: string, status: Order['status']) => {
    setActionError(null)
    try {
      await updateOrderStatus(id, status)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error al actualizar el pedido.')
    }
  }

  return <div className="ops-shell">
    <header className="ops-header"><Logo /><div className="ops-title"><Icon name="chef" /><div><strong>Panel de cocina</strong><span>{orders.filter((o) => !['paid', 'cancelled', 'delivered'].includes(o.status)).length} pedidos activos</span></div></div><div className="ops-right"><div className="live"><i/> Sincronizado</div></div></header>
    <main className="kitchen-main">
      <ErrorBanner message={error || actionError} onClose={() => { setError(null); setActionError(null) }} />
      <div className="kitchen-summary"><div><p className="eyebrow">COCINA EN VIVO</p><h1>Buen servicio, equipo.</h1></div></div>
      {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando pedidos…</p></div> :
      <div className="kanban">{[
        { title: 'Aceptados', items: newOrders, color: 'new', action: 'Comenzar a preparar', next: 'preparing' as const },
        { title: 'En preparación', items: prepOrders, color: 'prep', action: 'Marcar como listo', next: 'ready' as const },
        { title: 'Listos para entregar', items: readyOrders, color: 'ready', action: null, next: null },
      ].map((col) => <section className={`kanban-col ${col.color}`} key={col.title}>
        <div className="kanban-head"><div><i /><h2>{col.title}</h2><b>{col.items.length}</b></div></div>
        <div className="order-stack">
          {col.items.length === 0 ? <div className="empty-requests"><div><Icon name="check" /></div><p>Sin pedidos</p></div> :
          col.items.map((o) => {
            const table = tables.find((t) => t.id === o.tableId)
            return <article className="order-card" key={o.id}>
            <div className="order-top"><div><span>PEDIDO</span><strong>#{o.id.slice(-4)}</strong></div><span className="table-number">Mesa {table?.number ?? '?'}</span></div>
            <div className="order-time"><Icon name="clock" size={15} /><span>{new Date(o.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</span></div>
            <KitchenTimer order={o} />
            <ul>{o.items.map((item, i) => <li key={i}><b>{item.quantity}×</b><span>{item.name}{item.note ? ` — ${item.note}` : ''}</span></li>)}</ul>
            {o.notes && <div className="order-note"><strong>NOTA</strong><span>{o.notes}</span></div>}
            {col.action && col.next
              ? <button className="order-action" onClick={() => handleStatus(o.id, col.next)}>{col.action}<Icon name="arrow" /></button>
              : <div className="order-note"><strong>EN MESA</strong><span>Esperando que el mesero lo entregue</span></div>}
          </article>
          })}
        </div>
      </section>)}</div>}
    </main><LogoutButton role={role} />
  </div>
}
