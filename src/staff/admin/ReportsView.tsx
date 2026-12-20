import { useState, useEffect, useMemo } from 'react'
import { ErrorBanner } from '../components/SharedUI'
import { subscribePayments, subscribeOrders, subscribeExpenses, subscribeProducts } from '../lib/firestore'
import { fmtMoney, startOfToday, startOfWeek, startOfMonth } from '../staff/shared'
import type { Payment, Order, Expense, MenuItem } from '../types'

export function ReportsView() {
  const [payments, setPayments] = useState<Payment[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [products, setProducts] = useState<MenuItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [range, setRange] = useState<'day' | 'week' | 'month'>('day')

  useEffect(() => {
    const unsubP = subscribePayments((items) => { setPayments(items); setLoading(false) }, setError)
    const unsubO = subscribeOrders(setOrders, setError)
    const unsubE = subscribeExpenses(setExpenses, setError)
    const unsubPr = subscribeProducts(setProducts, setError)
    return () => { unsubP(); unsubO(); unsubE(); unsubPr() }
  }, [])

  const from = range === 'day' ? startOfToday() : range === 'week' ? startOfWeek() : startOfMonth()
  const inRange = payments.filter((p) => p.status === 'paid' && p.createdAt >= from)
  const sales = inRange.reduce((s, p) => s + p.amount, 0)
  const ordersInRange = orders.filter((o) => o.createdAt >= from)
  const paidOrders = ordersInRange.filter((o) => o.status === 'paid').length
  const expensesInRange = expenses.filter((e) => e.createdAt >= from).reduce((s, e) => s + e.total, 0)
  const netProfit = sales - expensesInRange

  const topProducts = useMemo(() => {
    const priceMap = new Map(products.map((p) => [p.id, p.price]))
    const sales = new Map<string, { name: string; units: number; total: number }>()
    for (const o of orders.filter((o) => o.createdAt >= from && ['delivered', 'paid'].includes(o.status))) {
      for (const item of o.items) {
        const entry = sales.get(item.productId) ?? { name: item.name, units: 0, total: 0 }
        entry.units += item.quantity
        entry.total += (priceMap.get(item.productId) ?? 0) * item.quantity
        sales.set(item.productId, entry)
      }
    }
    return [...sales.values()].sort((a, b) => b.total - a.total).slice(0, 5)
  }, [orders, products, from])

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        {(['day', 'week', 'month'] as const).map((r) => <button key={r} className={`filter-button ${range === r ? 'active' : ''}`} style={range === r ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setRange(r)}>
          {r === 'day' ? 'Hoy' : r === 'week' ? 'Esta semana' : 'Este mes'}
        </button>)}
      </div>
    </div>
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando reportes…</p></div> :
    <>
    <div className="report-strip">
      <div><span>VENTAS COBRADAS</span><strong>{fmtMoney(sales)}</strong></div>
      <div><span>PAGOS VERIFICADOS</span><strong>{inRange.length}</strong></div>
      <div><span>PEDIDOS</span><strong>{paidOrders} pagados</strong></div>
      <div><span>GASTOS DEL PERÍODO</span><strong>{fmtMoney(expensesInRange)}</strong></div>
      <div><span>UTILIDAD NETA</span><strong style={{ color: netProfit >= 0 ? '#5f8b53' : '#b44f35' }}>{fmtMoney(netProfit)}</strong></div>
    </div>
    <ErrorBanner message={error} onClose={() => setError(null)} />
    <div className="panel" style={{ padding: 19 }}>
      <div className="panel-head"><div><p className="eyebrow">DETALLE</p><h2>Productos más vendidos</h2></div></div>
      {topProducts.length === 0 ? <div className="empty-state"><p>Sin ventas en este período.</p></div> :
      topProducts.map((d, i) => <div className="product-rank" key={d.name}><b>0{i+1}</b><div style={{ flex: 1 }}><strong>{d.name}</strong><span>{d.units} unidades</span></div><em>{fmtMoney(d.total)}</em></div>)}
    </div>
    </>}
  </div>
}
