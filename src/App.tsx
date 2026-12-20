import { useState, useEffect, useMemo, lazy, Suspense } from 'react'
import { Icon } from './components/Icon'
import { Logo, ErrorBanner, ORDER_STATUS_INFO } from './components/SharedUI'
import { useAuth } from './lib/auth'
import { firebaseInitError } from './lib/firebase'
import { LoginScreen } from './components/LoginScreen'
import { ROLE_LABELS } from './types'
import type { IconName, Role } from './types'
import {
  subscribeProducts, subscribeTables, subscribeOrders, subscribeServiceRequests,
  subscribePayments, fetchExpensesOnce, fetchReviewsOnce, fetchAttendanceOnce, fetchEmployeesOnce,
} from './lib/firestore'
import { fmtMoney, startOfToday, startOfMonth, activeTableIds } from './staff/shared'
import type { MenuItem, TableInfo, Order, ServiceRequest, Payment, Expense, Review, AttendanceRecord, Employee } from './types'

const adminNav = [
  ['dashboard', 'Vista general', 'grid'], ['products', 'Productos', 'bag'],
  ['employees', 'Equipo y permisos', 'users'], ['reports', 'Ventas y reportes', 'chart'],
  ['reviews', 'Reseñas privadas', 'message'], ['tables', 'Mesas y QR', 'table'],
  ['expenses', 'Gastos e insumos', 'wallet'],
] as const

// Cada módulo se descarga solo al entrar; el arranque trae únicamente
// la Vista general.
const ProductsView = lazy(() => import('./staff/admin/ProductsView').then((m) => ({ default: m.ProductsView })))
const TablesView = lazy(() => import('./staff/admin/TablesView').then((m) => ({ default: m.TablesView })))
const ExpensesView = lazy(() => import('./staff/admin/ExpensesView').then((m) => ({ default: m.ExpensesView })))
const EmployeesView = lazy(() => import('./staff/admin/EmployeesView').then((m) => ({ default: m.EmployeesView })))
const ReportsView = lazy(() => import('./staff/admin/ReportsView').then((m) => ({ default: m.ReportsView })))
const ReviewsView = lazy(() => import('./staff/admin/ReviewsView').then((m) => ({ default: m.ReviewsView })))

function ModuleFallback() {
  return <div className="loading-state"><div className="login-spinner"/><p>Cargando módulo…</p></div>
}

function TopBar({ title, subtitle }: { title: string; subtitle: string }) {
  const { user } = useAuth()
  const initials = user?.email ? user.email.slice(0, 2).toUpperCase() : 'CM'
  const label = user?.role ? ROLE_LABELS[user.role] : 'Administradora'
  return <header className="topbar">
    <div><p className="eyebrow">{subtitle}</p><h1>{title}</h1></div>
    <div className="top-actions">
      <div className="live"><i/> Operación en vivo</div>
      <div className="avatar">{initials}</div>
      <div className="user-meta"><strong>{user?.email || 'Casa Misti'}</strong><span>{label}</span></div>
    </div>
  </header>
}

function AdminDashboard() {
  // En tiempo real solo lo operativo del día a día: pedidos, pagos,
  // mesas, solicitudes, carta. Lo demás (gastos, reseñas, asistencia,
  // equipo) se lee una vez al entrar; no cambia minuto a minuto.
  const [orders, setOrders] = useState<Order[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [serviceReqs, setServiceReqs] = useState<ServiceRequest[]>([])
  const [products, setProducts] = useState<MenuItem[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [reviews, setReviews] = useState<Review[]>([])
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [loading, setLoading] = useState(true)
  const [listenerError, setListenerError] = useState<string | null>(null)

  useEffect(() => {
    let done = 0
    const step = () => { done++; if (done >= 9) setLoading(false) }
    const track = <T,>(fn: (cb: (v: T) => void, err?: (m: string) => void) => () => void, setter: (v: T) => void) => {
      return fn((v) => { setter(v); step() }, (m) => { setListenerError((prev) => prev ?? m); step() })
    }
    const unsubs = [
      track(subscribeOrders, setOrders),
      track(subscribePayments, setPayments),
      track(subscribeTables, setTables),
      track(subscribeServiceRequests, setServiceReqs),
      track(fetchExpensesOnce, setExpenses),
      track(fetchReviewsOnce, setReviews),
      track(fetchAttendanceOnce, setAttendance),
      track(fetchEmployeesOnce, setEmployees),
      track(subscribeProducts, setProducts),
    ]
    return () => unsubs.forEach((u) => u())
  }, [])

  const today = startOfToday()
  const paidPayments = payments.filter((p) => p.status === 'paid')
  const todayPayments = paidPayments.filter((p) => p.createdAt >= today)
  const salesToday = todayPayments.reduce((sum, p) => sum + p.amount, 0)
  const todayOrders = orders.filter((o) => o.createdAt >= today)
  const activeOrders = orders.filter((o) => !['paid', 'cancelled'].includes(o.status))
  const busyIds = activeTableIds(orders)
  const busyTables = tables.filter((t) => busyIds.has(t.id)).length
  const avgTicket = todayPayments.length > 0 ? salesToday / todayPayments.length : 0
  const expensesToday = expenses.filter((e) => e.createdAt >= today).reduce((s, e) => s + e.total, 0)
  const pendingReviews = reviews.filter((r) => r.status !== 'resuelto').length
  const workingNow = attendance.filter((a) => !a.checkOutAt).length
  const lowStockProducts = products.filter((p) => !p.isAvailable).length

  const metrics = [
    ['Ventas de hoy', fmtMoney(salesToday), `${todayPayments.length} pagos`, 'spark-a'],
    ['Pedidos', String(todayOrders.length), `${activeOrders.length} activos`, 'spark-b'],
    ['Mesas ocupadas', `${busyTables} / ${tables.length}`, tables.length ? `${Math.round(busyTables / tables.length * 100)}%` : '0%', 'spark-c'],
    ['Ticket promedio', fmtMoney(avgTicket), `${paidPayments.length} cobros verificados`, 'spark-d'],
  ]

  const weeklySales = useMemo(() => {
    const days = Array.from({ length: 7 }, () => 0)
    const now = new Date()
    const monday = new Date(now)
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    monday.setHours(0, 0, 0, 0)
    const mondayStart = monday.getTime()
    for (const p of paidPayments) {
      const dayIndex = Math.floor((p.createdAt - mondayStart) / 86400000)
      if (dayIndex >= 0 && dayIndex < 7) days[dayIndex] += p.amount
    }
    const weekTotal = days.reduce((s, v) => s + v, 0)
    const max = Math.max(...days, 1)
    return { days, weekTotal, max }
  }, [paidPayments])

  const activity = orders.slice(0, 4).map((o) => {
    const table = tables.find((t) => t.id === o.tableId)
    const mins = Math.max(1, Math.round((Date.now() - o.createdAt) / 60000))
    return [`#${o.id.slice(-4)}`, `Mesa ${table?.number ?? '?'}`, ORDER_STATUS_INFO[o.status][0], ORDER_STATUS_INFO[o.status][1], `${mins} min`]
  })

  const priceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const topProducts = useMemo(() => {
    const sales = new Map<string, { name: string; units: number; total: number }>()
    for (const o of orders.filter((o) => ['delivered', 'paid'].includes(o.status))) {
      for (const item of o.items) {
        const entry = sales.get(item.productId) ?? { name: item.name, units: 0, total: 0 }
        entry.units += item.quantity
        entry.total += (priceMap.get(item.productId) ?? 0) * item.quantity
        sales.set(item.productId, entry)
      }
    }
    return [...sales.values()].sort((a, b) => b.units - a.units).slice(0, 3)
  }, [orders, priceMap])

  const methodTotals = useMemo(() => {
    const byMethod = new Map<string, number>()
    for (const p of paidPayments) byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + p.amount)
    return [...byMethod.entries()].sort((a, b) => b[1] - a[1])
  }, [paidPayments])
  const totalPaidAll = methodTotals.reduce((s, [, v]) => s + v, 0)
  const METHOD_LABELS: Record<string, string> = { cash: 'Efectivo', yape: 'Yape' }

  return <div className="dashboard">
    <ErrorBanner message={listenerError} onClose={() => setListenerError(null)} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando datos del restaurante…</p></div> :
    <>
    <section className="metric-grid">
      {metrics.map((m, i) => <article className="metric-card" key={m[0]}>
        <div className={`metric-icon m${i}`}><Icon name={i === 0 ? 'wallet' : i === 1 ? 'bag' : i === 2 ? 'table' : 'chart'}/></div>
        <p>{m[0]}</p><div className="metric-value"><strong>{m[1]}</strong><span className={i === 1 ? 'neutral' : ''}>{m[2]}</span></div>
        <div className={`mini-spark ${m[3]}`}><i/><i/><i/><i/><i/><i/><i/><i/></div>
      </article>)}
    </section>
    <section className="dashboard-grid">
      <article className="panel sales-panel">
        <div className="panel-head"><div><p className="eyebrow">RENDIMIENTO</p><h2>Ventas de la semana</h2></div></div>
        <div className="chart-summary"><strong>{fmtMoney(weeklySales.weekTotal)}</strong><span>{paidPayments.length} cobros verificados</span></div>
        <div className="bar-chart">
          {weeklySales.days.map((v, i) => <div className="bar-col" key={i}><div className="bar-track"><i style={{height: `${Math.round(v / weeklySales.max * 100)}%`}} className={i === 5 ? 'focus' : ''}/></div><span>{['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'][i]}</span></div>)}
        </div>
      </article>
      <article className="panel activity-panel">
        <div className="panel-head"><div><p className="eyebrow">AHORA</p><h2>Actividad en vivo</h2></div><span className="live"><i/> {serviceReqs.filter((r) => r.status !== 'done').length > 0 ? `${serviceReqs.filter((r) => r.status !== 'done').length} solicitudes` : 'Todo en orden'}</span></div>
        {activity.length === 0 ? <div className="empty-state"><p>Sin pedidos activos todavía.</p></div> :
        activity.map((a) => <div className="activity-row" key={a[0]}><div className={`status-dot ${a[3]}`}/><div><strong>{a[0]} · {a[1]}</strong><span>{a[2]}</span></div><time>{a[4]}</time></div>)}
      </article>
      <article className="panel top-products">
        <div className="panel-head"><div><p className="eyebrow">MENÚ</p><h2>Más vendidos</h2></div></div>
        {topProducts.length === 0 ? <div className="empty-state"><p>Aún no hay ventas registradas.</p></div> :
        topProducts.map((d, i) => <div className="product-rank" key={d.name}><b>0{i+1}</b><img src="/assets/chaufa.png"/><div><strong>{d.name}</strong><span>{d.units} unidades</span></div><em>{fmtMoney(d.total)}</em></div>)}
      </article>
      <article className="panel payment-split">
        <div className="panel-head"><div><p className="eyebrow">COBROS</p><h2>Métodos de pago</h2></div></div>
        {totalPaidAll === 0 ? <div className="empty-state"><p>Sin pagos verificados todavía.</p></div> :
        <div style={{ marginTop: 40, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {methodTotals.map(([method, amount]) => {
            const pct = Math.round((amount / totalPaidAll) * 100)
            return <div key={method}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, marginBottom: 5 }}>
                <strong>{METHOD_LABELS[method] ?? method}</strong><span>{fmtMoney(amount)} · {pct}%</span>
              </div>
              <div style={{ height: 8, background: '#eceae2', borderRadius: 6 }}>
                <div style={{ height: '100%', width: `${pct}%`, background: method === 'cash' ? '#d56544' : method === 'yape' ? '#5a6554' : '#6187a9', borderRadius: 6, transition: 'width .4s' }}/>
              </div>
            </div>
          })}
        </div>}
      </article>
    </section>
    <section className="dashboard-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
      <article className="panel">
        <div className="panel-head"><div><p className="eyebrow">GASTOS DE HOY</p><h2>{fmtMoney(expensesToday)}</h2></div><Icon name="wallet"/></div>
        <p style={{ fontSize: 10, color: '#888', marginTop: 10 }}>{expenses.filter((e) => e.createdAt >= startOfMonth()).reduce((s, e) => s + e.total, 0) !== 0 ? `${expenses.length} registros este mes` : 'Sin registros aún'}</p>
      </article>
      <article className="panel">
        <div className="panel-head"><div><p className="eyebrow">PERSONAL</p><h2>{workingNow} trabajando</h2></div><Icon name="users"/></div>
        <p style={{ fontSize: 10, color: '#888', marginTop: 10 }}>{employees.filter((e) => e.status === 'active').length} empleados activos · {pendingReviews} reseñas pendientes</p>
      </article>
      <article className="panel">
        <div className="panel-head"><div><p className="eyebrow">CARTA</p><h2>{products.length} productos</h2></div><Icon name="bag"/></div>
        <p style={{ fontSize: 10, color: '#888', marginTop: 10 }}>{lowStockProducts > 0 ? `${lowStockProducts} agotados` : 'Todo disponible'}</p>
      </article>
    </section>
    </>}
  </div>
}

function AdminApp({ role }: { role: Role }) {
  const [view, setView] = useState('dashboard')
  const current = adminNav.find((n) => n[0] === view)
  const subtitle = view === 'dashboard'
    ? new Date().toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()
    : 'ADMINISTRACIÓN'
  return <div className="admin-shell">
    <aside className="sidebar"><Logo /><div className="restaurant-chip"><div>CM</div><span><small>RESTAURANTE</small><strong>Casa Misti</strong></span><b>⌄</b></div>
      <nav><p>GESTIÓN</p>{adminNav.map(([id, label, icon]) => <button className={view === id ? 'active' : ''} onClick={() => setView(id)} key={id}><Icon name={icon as IconName} /><span>{label}</span></button>)}</nav>
      <div className="sidebar-bottom"><button><Icon name="settings" />Configuración</button><div className="help-card"><strong>Centro de ayuda</strong><span>¿Necesitas asistencia?</span><button>Contactar soporte</button></div></div>
    </aside>
    <main className="admin-main"><TopBar title={current?.[1] || 'Vista general'} subtitle={subtitle} />
      <div className="admin-content">
        {view === 'dashboard' ? <AdminDashboard /> :
        <Suspense fallback={<ModuleFallback />}>
          {view === 'products' && <ProductsView />}
          {view === 'tables' && <TablesView />}
          {view === 'expenses' && <ExpensesView />}
          {view === 'employees' && <EmployeesView />}
          {view === 'reports' && <ReportsView />}
          {view === 'reviews' && <ReviewsView />}
        </Suspense>}
      </div>
    </main>
    <LogoutButton role={role} />
  </div>
}

const KitchenApp = lazy(() => import('./staff/KitchenApp').then((m) => ({ default: m.KitchenApp })))
const CashierApp = lazy(() => import('./staff/CashierApp').then((m) => ({ default: m.CashierApp })))
const WaiterApp = lazy(() => import('./staff/WaiterApp').then((m) => ({ default: m.WaiterApp })))

function ConfigErrorScreen({ message }: { message: string }) {
  return <div className="login-screen"><div className="login-card"><div className="login-brand"><div className="logo-mark">S</div><div><strong>Salvia</strong><span>RESTAURANT OS</span></div></div>
    <div className="login-error" style={{ textAlign: 'center', padding: '20px' }}><strong style={{ display: 'block', fontSize: '13px', marginBottom: '8px' }}>Error de configuración</strong><p style={{ fontSize: '11px', lineHeight: '1.5', margin: 0 }}>{message}</p></div>
  </div></div>
}

function LoadingScreen() {
  return <div className="login-screen"><div className="login-card"><div className="login-brand"><div className="logo-mark">S</div><div><strong>Salvia</strong><span>RESTAURANT OS</span></div></div>
    <div className="login-loading"><div className="login-spinner" /><p>Conectando al sistema…</p></div></div></div>
}

export default function App() {
  const { user, loading } = useAuth()

  if (firebaseInitError) return <ConfigErrorScreen message={firebaseInitError} />
  if (loading) return <LoadingScreen />
  if (!user || !user.role) return <LoginScreen />

  const role = user.role
  const panel = user.activePanel

  if (role === 'owner') {
    if (panel === 'kitchen') return <Suspense fallback={<LoadingScreen />}><KitchenApp role={role} /></Suspense>
    if (panel === 'cashier') return <Suspense fallback={<LoadingScreen />}><CashierApp role={role} /></Suspense>
    if (panel === 'waiter') return <Suspense fallback={<LoadingScreen />}><WaiterApp role={role} /></Suspense>
    return <AdminApp role={role} />
  }

  if (role === 'kitchen') return <Suspense fallback={<LoadingScreen />}><KitchenApp role={role} /></Suspense>
  if (role === 'cashier') return <Suspense fallback={<LoadingScreen />}><CashierApp role={role} /></Suspense>
  if (role === 'waiter') return <Suspense fallback={<LoadingScreen />}><WaiterApp role={role} /></Suspense>
  return <AdminApp role={role} />
}
