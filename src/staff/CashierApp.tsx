import { useState, useEffect, useMemo } from 'react'
import { Icon } from '../components/Icon'
import { LogoutButton } from '../components/LogoutButton'
import { Logo, ErrorBanner } from '../components/SharedUI'
import {
  subscribeRecentOrders, subscribeTables, subscribeRecentPayments,
  subscribeProducts, verifyPayment, registerCashPayment,
} from '../lib/firestore'
import { fmtMoney, startOfToday } from './shared'
import type { Role, Order, TableInfo, Payment, MenuItem } from '../types'

export function CashierApp({ role }: { role: Role }) {
  const [orders, setOrders] = useState<Order[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [products, setProducts] = useState<MenuItem[]>([])
  const [loading, setLoading] = useState(true)
  const [actingId, setActingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [listenerError, setListenerError] = useState<string | null>(null)
  const [paying, setPaying] = useState<Order | null>(null)
  const [payMethod, setPayMethod] = useState<'cash' | 'yape' | 'other' | null>(null)
  const [payRef, setPayRef] = useState('')

  useEffect(() => {
    const unsubO = subscribeRecentOrders((items) => { setOrders(list = items); setLoading(false) }, setListenerError)
    const unsubT = subscribeTables(setTables, setListenerError)
    const unsubP = subscribeRecentPayments((items) => setPayments(items), setListenerError)
    const unsubPr = subscribeProducts(setProducts, setListenerError)
    return () => { unsubO(); unsubT(); unsubP(); unsubPr() }
  }, [])

  // Los pedidos del cliente llegan sin precios (el cliente no envía
  // precios). El importe real se calcula desde /products.
  const priceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const orderTotal = (o: Order) => o.items.reduce((s, i) => s + (priceMap.get(i.productId) ?? 0) * i.quantity, 0)
  const dueOrders = orders.filter((o) => ['delivered', 'pending_payment'].includes(o.status) && !payments.some((p) => p.orderId === o.id && p.status === 'paid'))
  const today = startOfToday()
  const todayPaid = payments.filter((p) => p.status === 'paid' && p.createdAt >= today)
  const cashToday = todayPaid.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0)
  const yapeToday = todayPaid.filter((p) => p.method === 'yape').reduce((s, p) => s + p.amount, 0)
  const otherToday = todayPaid.filter((p) => p.method === 'other').reduce((s, p) => s + p.amount, 0)

  const handleVerify = async (paymentId: string, status: 'paid' | 'rejected') => {
    setActingId(paymentId)
    setError(null)
    try {
      await verifyPayment(paymentId, status)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al actualizar el pago.')
    } finally {
      setActingId(null)
    }
  }

  const handleCash = async (order: Order, method: 'cash' | 'yape' | 'other', reference: string) => {
    setActingId(order.id)
    setError(null)
    try {
      await registerCashPayment(order.id, method, reference.trim())
      setPaying(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al registrar el pago.')
    } finally {
      setActingId(null)
    }
  }

  const pendingYape = payments.filter((p) => p.status === 'pending_verification' && p.method === 'yape')
  const history = payments.filter((p) => p.status !== 'pending_verification').slice(0, 12)

  return <div className="ops-shell cashier-shell">
    <header className="ops-header"><Logo /><div className="ops-title"><Icon name="cash" /><div><strong>Panel de caja</strong><span>Turno de caja 01</span></div></div><div className="ops-right"><div className="live"><i /> En vivo</div><button className="icon-button"><Icon name="bell" />{pendingYape.length > 0 && <b>{pendingYape.length}</b>}</button></div></header>
    <main className="cashier-main">
      <ErrorBanner message={listenerError} onClose={() => setListenerError(null)} />
      <section className="cash-summary" aria-label="Arqueo del turno">
        <article className="cash-stat cash-stat-cash"><span>Efectivo</span><strong>{fmtMoney(cashToday)}</strong></article>
        <article className="cash-stat cash-stat-yape"><span>Yape</span><strong>{fmtMoney(yapeToday)}</strong></article>
        <article className="cash-stat cash-stat-other"><span>Otros</span><strong>{fmtMoney(otherToday)}</strong></article>
        <article className="cash-stat grand"><span>Total cobrado hoy</span><strong>{fmtMoney(cashToday + yapeToday + otherToday)}</strong></article>
      </section>
      <p className="cash-note">Los totales se actualizan solos con cada cobro registrado.</p>

      <section className="cash-section">
        <div className="section-title"><div><p className="eyebrow">CUENTAS ABIERTAS</p><h1>Mesas por cobrar</h1></div><span className="live"><i /> {dueOrders.length} pendientes</span></div>
        {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando cuentas…</p></div> :
        dueOrders.length === 0 ? <div className="empty-requests"><div><Icon name="check" /></div><h3>Todas las cuentas están al día</h3><p>Los pedidos pendientes de pago aparecerán aquí en tiempo real.</p></div> :
        dueOrders.map((o) => {
          const table = tables.find((t) => t.id === o.tableId)
          const total = orderTotal(o)
          return <article className="cash-card" key={o.id}>
            <div className="cash-card-num">{table?.number ?? '?'}</div>
            <div className="cash-card-info">
              <strong>Pedido #{o.id.slice(-4)} · Mesa {table?.number ?? '?'}</strong>
              <small>{o.items.reduce((s, i) => s + i.quantity, 0)} productos · {new Date(o.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</small>
              <ul className="cash-order-items">{o.items.map((item, i) => <li key={i}><b>{item.quantity}×</b> {item.name}</li>)}</ul>
            </div>
            <div className="cash-card-right">
              <span className="cash-card-amount">{total > 0 ? fmtMoney(total) : 'Al cobrar'}</span>
              <button className="cash-table-pay" disabled={actingId === o.id} onClick={() => { setPaying(o); setPayMethod(null); setPayRef('') }}>
                {actingId === o.id ? '…' : 'Cobrar'}
              </button>
            </div>
          </article>
        })}
      </section>

      <section className="cash-section">
        <div className="section-title"><div><p className="eyebrow">POR VERIFICAR</p><h1>Comprobantes Yape</h1></div><span className="live"><i /> {pendingYape.length} pendientes</span></div>
        {pendingYape.length === 0 ? <div className="empty-state"><p>No hay comprobantes pendientes.</p></div> :
        pendingYape.map((p) => {
          const order = orders.find((o) => o.id === p.orderId)
          const table = tables.find((t) => t.id === order?.tableId)
          return <article className="cashier-card" key={p.id}>
            <div className="cash-card-num yape">Y</div>
            <div className="cash-card-info">
              <strong>Mesa {table?.number ?? '?'}</strong>
              <small>{p.reference || 'Sin número de operación'} · {new Date(p.createdAt).toLocaleString('es-PE', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</small>
            </div>
            <div className="cash-card-right">
              <span className="cash-card-amount">{fmtMoney(p.amount)}</span>
              <div className="row-actions">
                <button className="confirm-yes" disabled={actingId === p.id} onClick={() => handleVerify(p.id, 'paid')}>Aprobar</button>
                <button className="confirm-no" disabled={actingId === p.id} onClick={() => handleVerify(p.id, 'rejected')}>Rechazar</button>
              </div>
            </div>
          </article>
        })}
      </section>

      <section className="cash-section">
        <div className="section-title"><div><p className="eyebrow">HISTORIAL</p><h1>Últimos pagos procesados</h1></div></div>
        {history.length === 0 ? <div className="empty-state"><p>Sin pagos procesados todavía.</p></div> :
        history.map((p) => {
          const order = orders.find((o) => o.id === p.orderId)
          const table = tables.find((t) => t.id === order?.tableId)
          return <div className={`cash-history-row ${p.status !== 'paid' ? 'rejected' : ''}`} key={p.id}>
            <span className={`method-chip ${p.method}`}>{p.method === 'cash' ? 'Efectivo' : p.method === 'yape' ? 'Yape' : 'Otro'}</span>
            <div className="cash-card-info">
              <strong>Mesa {table?.number ?? '—'}</strong>
              <small>{p.reference || '—'} · {new Date(p.createdAt).toLocaleString('es-PE', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</small>
            </div>
            <span className="cash-card-amount">{fmtMoney(p.amount)}</span>
            <span className={`pay-state ${p.status === 'paid' ? 'ok' : 'bad'}`}>{p.status === 'paid' ? 'Pagado' : 'Rechazado'}</span>
          </div>
        })}
      </section>

      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
    </main>
    {paying && <div className="modal-backdrop" onClick={() => actingId !== paying.id && setPaying(null)}>
      <div className="attention-modal" onClick={(e) => e.stopPropagation()}>
        {!payMethod ? <>
          <div className="attention-heading"><div className="attention-icon"><Icon name="cash" /></div><div><span>MESA {tables.find((t) => t.id === paying.tableId)?.number ?? '?'}</span><h2>¿Con qué pagaron?</h2></div><button onClick={() => setPaying(null)}>×</button></div>
          <p className="attention-intro">Total a cobrar: <strong>{fmtMoney(orderTotal(paying))}</strong></p>
          <button className="client-pay" onClick={() => setPayMethod('cash')}><Icon name="cash" /><div><strong>Efectivo</strong><span>Recibes el dinero directamente en caja</span></div><Icon name="arrow" /></button>
          <button className="client-pay" onClick={() => setPayMethod('yape')}><b className="yape-dot">Y</b><div><strong>Yape</strong><span>Ya te enviaron el comprobante o lo pagará ahora</span></div><Icon name="arrow" /></button>
          <button className="client-pay" onClick={() => setPayMethod('other')}><Icon name="wallet" /><div><strong>Otros</strong><span>Plin, tarjeta u otro método</span></div><Icon name="arrow" /></button>
        </> : <>
          <div className="attention-heading"><div className="attention-icon"><Icon name="check" /></div><div><span>CONFIRMAR COBRO</span><h2>{payMethod === 'cash' ? 'Pago en efectivo' : payMethod === 'yape' ? 'Pago con Yape' : 'Otro método'}</h2></div><button onClick={() => setPayMethod(null)}>×</button></div>
          <p className="attention-intro">Se registrará un cobro de <strong>{fmtMoney(orderTotal(paying))}</strong> como pagado.</p>
          {payMethod !== 'cash' && <label className="form-label">{payMethod === 'yape' ? 'Número de operación Yape (opcional)' : 'Referencia (opcional)'}<input className="attention-input" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder={payMethod === 'yape' ? 'Ej. 123456789' : 'Ej. Plin, tarjeta…'} /></label>}
          <button className="attention-submit" disabled={actingId === paying.id} onClick={() => handleCash(paying, payMethod, payRef)}>
            {actingId === paying.id ? 'Registrando…' : 'Confirmar cobro'}
          </button>
        </>}
      </div>
    </div>}
    <LogoutButton role={role} />
  </div>
}
