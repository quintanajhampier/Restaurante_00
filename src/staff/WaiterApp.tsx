import { useState, useEffect } from 'react'
import { Icon } from '../components/Icon'
import { LogoutButton } from '../components/LogoutButton'
import { Logo, ErrorBanner } from '../components/SharedUI'
import {
  subscribeActiveOrders, subscribeTables, subscribeServiceRequests,
  updateOrderStatus, updateServiceRequestStatus,
} from '../lib/firestore'
import type { Role, Order, TableInfo, ServiceRequest } from '../types'

const WAITER_STATUSES: Order['status'][] = ['pending_review', 'accepted', 'preparing', 'ready']

export function WaiterApp({ role }: { role: Role }) {
  const [requests, setRequests] = useState<ServiceRequest[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    const unsubR = subscribeServiceRequests((items) => { setRequests(items); setLoading(false) }, setError)
    const unsubO = subscribeActiveOrders(WAITER_STATUSES, setOrders, setError)
    const unsubT = subscribeTables(setTables, setError)
    return () => { unsubR(); unsubO(); unsubT() }
  }, [])

  const active = requests.filter((r) => r.status !== 'done')
  const completed = requests.filter((r) => r.status === 'done')
  const readyOrders = orders.filter((o) => o.status === 'ready')
  const activeOrders = orders.filter((o) => !['paid', 'cancelled', 'delivered'].includes(o.status))

  const handleDeliver = async (orderId: string) => {
    setActionError(null)
    try {
      await updateOrderStatus(orderId, 'delivered')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error al marcar la entrega.')
    }
  }

  const handleRequest = async (id: string, status: ServiceRequest['status']) => {
    setActionError(null)
    try {
      await updateServiceRequestStatus(id, status)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error al actualizar la solicitud.')
    }
  }

  return <div className="ops-shell waiter-shell">
    <header className="ops-header"><Logo /><div className="ops-title"><Icon name="bell" /><div><strong>Atención de mesas</strong><span>Panel exclusivo para mozos · Salón principal</span></div></div><div className="ops-right"><div className="live"><i /> Solicitudes en vivo</div><button className="icon-button"><Icon name="bell" />{active.length + readyOrders.length > 0 && <b>{active.length + readyOrders.length}</b>}</button></div></header>
    <main className="waiter-main">
      <ErrorBanner message={error || actionError} onClose={() => { setError(null); setActionError(null) }} />
      <section className="waiter-heading"><div><p className="eyebrow">SERVICIO EN SALÓN</p><h1>Peticiones de clientes</h1><p>Recibe y atiende las solicitudes enviadas desde cada mesa.</p></div>
        <div className="waiter-stats"><article><span>PENDIENTES</span><strong>{requests.filter((r) => r.status === 'pending').length}</strong></article><article><span>EN CAMINO</span><strong>{requests.filter((r) => r.status === 'attending').length}</strong></article><article><span>PEDIDOS LISTOS</span><strong>{readyOrders.length}</strong></article></div>
      </section>
      {readyOrders.length > 0 && <section className="request-feed" style={{ marginBottom: 15 }}>
        <div className="feed-head"><div><i style={{ background: '#61905c' }} /><h2>Listos para entregar</h2><b>{readyOrders.length}</b></div><span>Cocina terminó estos pedidos</span></div>
        {readyOrders.map((o) => {
          const table = tables.find((t) => t.id === o.tableId)
          return <article className="service-request" key={o.id} style={{ background: '#f2f8f0' }}>
            <div className="request-table" style={{ background: '#587c53' }}><span>MESA</span><strong>{table?.number ?? '?'}</strong></div>
            <div className="request-detail"><div><span className="request-state" style={{ background: '#e1efe2', color: '#4d8252' }}><i />Pedido listo</span><time><Icon name="clock" size={13} />{new Date(o.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</time></div><h3>#{o.id.slice(-4)} · Mesa {table?.number ?? '?'}</h3>
            <ul className="request-items">{o.items.map((item, i) => <li key={i}><b>{item.quantity}×</b> {item.name}{item.note ? ` — ${item.note}` : ''}</li>)}</ul>
            {o.notes && <p>"{o.notes}"</p>}</div>
            <div className="request-actions"><button className="complete-request" onClick={() => handleDeliver(o.id)}><Icon name="check" /> Marcar entregado</button></div>
          </article>
        })}
      </section>}
      <div className="waiter-layout"><section className="request-feed"><div className="feed-head"><div><i /><h2>Solicitudes activas</h2><b>{active.length}</b></div><span>Actualizado ahora</span></div>
        {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando…</p></div> :
        active.length === 0 ? <div className="empty-requests"><div><Icon name="check" /></div><h3>Todo está atendido</h3><p>Las nuevas solicitudes aparecerán aquí en tiempo real.</p></div> :
        active.map((item) => <article className={`service-request ${item.status}`} key={item.id}>
          <div className="request-table"><span>MESA</span><strong>{item.tableNumber}</strong></div>
          <div className="request-detail"><div><span className={`request-state ${item.status}`}><i />{item.status === 'pending' ? 'Nueva solicitud' : 'Mozo en camino'}</span><time><Icon name="clock" size={13} />{new Date(item.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</time></div><h3>Mesa {item.tableNumber} necesita {item.request.toLowerCase()}</h3>{item.comment && <p>"{item.comment}"</p>}</div>
          <div className="request-actions">{item.status === 'pending' ? <button onClick={() => handleRequest(item.id, 'attending')}>Voy a atender <Icon name="arrow" /></button> : <><button className="complete-request" onClick={() => handleRequest(item.id, 'done')}><Icon name="check" /> Marcar atendida</button></>}</div>
        </article>)}
      </section>
      <aside className="waiter-side">
        <div className="recent-card"><div><h2>Atendidas recientemente</h2><Icon name="check" /></div>{completed.slice(0, 3).map((item) => <p key={item.id}><span><strong>Mesa {item.tableNumber} · {item.request}</strong><small>{new Date(item.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</small></span><i><Icon name="check" size={12} /></i></p>)}</div>
        <div className="service-tip"><Icon name="bell" /><div><strong>Pedidos activos</strong><p>{activeOrders.length} pedidos en curso. Los listos de cocina aparecen arriba para entregar de inmediato.</p></div></div>
      </aside>
      </div>
    </main><LogoutButton role={role} />
  </div>
}
