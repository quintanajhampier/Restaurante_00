import { useState, useEffect, useRef, useMemo } from 'react'
import { Icon } from './components/Icon'
import { LogoutButton } from './components/LogoutButton'
import { useAuth } from './lib/auth'
import { firebaseInitError } from './lib/firebase'
import { LoginScreen } from './components/LoginScreen'
import type { IconName, Role, PanelType, MenuItem, Category, TableInfo, TableSession, Order, ServiceRequest, OrderItem, Payment, Expense, Review, AttendanceRecord, Employee, ExpenseCategory, ReviewKind, ReviewStatus } from './types'
import { ROLE_LABELS } from './types'
import {
  subscribeProducts, subscribeAvailableProducts, subscribeCategories,
  subscribeTables, subscribeSessions, ensureTableSession, closeTableSession,
  subscribeOrders, subscribeClientOrders, subscribeServiceRequests, subscribeMyServiceRequests,
  createProduct, updateProduct, deleteProduct, createCategory, deleteCategory,
  createTable, deleteTable,
  createOrder, updateOrderStatus,
  createServiceRequest, updateServiceRequestStatus,
  subscribePayments, verifyPayment, registerCashPayment, createPayment,
  subscribeExpenses, createExpense, deleteExpense,
  subscribeReviews, createReview, updateReview,
  subscribeEmployees, subscribeAttendance, checkIn, checkOut,
  updateEmployeeStatus, createEmployeeRecord,
} from './lib/firestore'
import { saveClientVisit, getClientVisit, clearClientVisit } from './lib/clientSession'

const adminNav = [
  ['dashboard', 'Vista general', 'grid'], ['products', 'Productos', 'bag'],
  ['employees', 'Equipo y permisos', 'users'], ['reports', 'Ventas y reportes', 'chart'],
  ['reviews', 'Reseñas privadas', 'message'], ['tables', 'Mesas y QR', 'table'],
  ['expenses', 'Gastos e insumos', 'wallet'],
] as const

function Logo({ compact = false }: { compact?: boolean }) {
  return <div className="logo-wrap"><div className="logo-mark">S</div>{!compact && <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>}</div>
}

const ORDER_STATUS_INFO: Record<Order['status'], [string, string]> = {
  pending_review: ['Pendiente de revisión', 'amber'],
  accepted: ['Pedido aceptado', 'blue'],
  preparing: ['En preparación', 'amber'],
  ready: ['Listo para entregar', 'green'],
  delivered: ['Entregado', 'green'],
  pending_payment: ['Pendiente de pago', 'purple'],
  paid: ['Pagado', 'green'],
  cancelled: ['Cancelado', 'red'],
}

function ErrorBanner({ message, onClose }: { message: string | null | undefined; onClose?: () => void }) {
  if (!message) return null
  return <div className="login-error" style={{ margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 10 }}>
    <span style={{ flex: 1 }}>{message}</span>
    {onClose && <button onClick={onClose} style={{ border: 0, background: 'none', color: '#b44f35', fontWeight: 800 }}>×</button>}
  </div>
}

// Rango de fechas local (inicio del día en la zona horaria del restaurante)
function startOfToday(): number { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() }
function startOfWeek(): number {
  const now = new Date()
  const monday = new Date(now)
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
  monday.setHours(0, 0, 0, 0)
  return monday.getTime()
}
function startOfMonth(): number { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime() }

const fmtMoney = (n: number) => `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// Cronómetro en vivo: corre desde que se tomó el pedido y se detiene
// cuando el mozo confirma la entrega (deliveredAt). Se redibuja cada segundo.
function OrderTimer({ order }: { order: Order }) {
  const [now, setNow] = useState(() => Date.now())
  const stopped = order.deliveredAt !== null
  useEffect(() => {
    if (stopped) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [stopped])
  const end = order.deliveredAt ?? now
  const elapsed = Math.max(0, end - (order.createdAt || end))
  const mins = Math.floor(elapsed / 60000)
  const secs = Math.floor((elapsed % 60000) / 1000)
  return <span className={`order-timer ${stopped ? 'done' : ''}`}>
    <Icon name="clock" size={12} />
    {stopped ? `Entregado en ${mins} min ${secs} s` : `Esperando: ${mins}:${String(secs).padStart(2, '0')}`}
  </span>
}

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

// Mesas con pedido activo (no pagado ni cancelado): ocupadas.
// Al quedar pagado, la mesa vuelve a estar disponible.
function activeTableIds(orders: Order[]): Set<string> {
  return new Set(orders.filter((o) => o.tableId && !['paid', 'cancelled'].includes(o.status)).map((o) => o.tableId))
}

// Total real de un pedido: los precios viven en /products, no en el
// pedido (el cliente no envía importes). Se calcula desde la carta.
function orderTotal(o: Order, priceMap: Map<string, number>): number {
  return o.items.reduce((s, i) => s + (priceMap.get(i.productId) ?? 0) * i.quantity, 0)
}

// Bloqueo de mesa ocupada para CUALQUIER visitante (con o sin cuenta):
// se revisa el estado de la mesa en /tables Y los pedidos activos en
// /orders. Si un pedido activo pertenece a otro clientId, o la mesa
// está marcada busy sin pedido propio activo, queda bloqueada. Los
// clientes no pueden leer pedidos ajenos (regla de seguridad), así
// que la señal confiable para ellos es el estado de la mesa.
function isTableBlockedFor(t: TableInfo, orders: Order[], uid: string | undefined): boolean {
  const active = orders.filter((o) => o.tableId === t.id && !['paid', 'cancelled'].includes(o.status))
  if (active.some((o) => o.clientId !== uid)) return true
  if (t.status === 'busy' && !active.some((o) => o.clientId === uid)) return true
  return false
}

// Ticket de compra descargable en PDF: mesa, número de pedido, fecha,
// platos con cantidades, precios y total. Se genera en el celular del
// cliente, sin imprimir papel.
async function downloadTicket(order: Order, tableNumber: string, priceMap: Map<string, number>): Promise<void> {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ unit: 'mm', format: [80, 180] })
  const width = 80
  const margin = 8
  let y = 12

  const center = (text: string, size: number, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal')
    doc.setFontSize(size)
    doc.text(text, width / 2, y, { align: 'center' })
    y += size * 0.45 + 1.5
  }
  const left = (text: string, size = 8, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal')
    doc.setFontSize(size)
    doc.text(text, margin, y)
    y += size * 0.45 + 1.5
  }

  center('CASA MISTI', 14, true)
  center('Ticket de compra', 9)
  y += 1
  doc.setDrawColor(180)
  doc.line(margin, y, width - margin, y)
  y += 4

  left(`Mesa: ${tableNumber}`, 9, true)
  left(`Pedido: #${order.id.slice(-4)}`, 9, true)
  left(`Fecha: ${new Date(order.createdAt).toLocaleString('es-PE')}`)
  y += 1
  doc.line(margin, y, width - margin, y)
  y += 4

  for (const item of order.items) {
    const price = priceMap.get(item.productId) ?? 0
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(9)
    doc.text(`${item.quantity}× ${item.name}`, margin, y)
    doc.setFont('helvetica', 'normal')
    doc.text(`S/ ${(price * item.quantity).toFixed(2)}`, width - margin, y, { align: 'right' })
    y += 5
    if (item.note) {
      doc.setFontSize(7)
      doc.text(`Nota: ${item.note}`, margin + 3, y)
      y += 4
    }
  }

  y += 1
  doc.line(margin, y, width - margin, y)
  y += 4
  const total = order.items.reduce((s, i) => s + (priceMap.get(i.productId) ?? 0) * i.quantity, 0)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.text('TOTAL', margin, y)
  doc.text(`S/ ${total.toFixed(2)}`, width - margin, y, { align: 'right' })
  y += 6
  doc.line(margin, y, width - margin, y)
  y += 5
  center('Gracias por su visita', 8)

  doc.save(`ticket-mesa-${tableNumber}-${order.id.slice(-4)}.pdf`)
}

// ==================================================================
// PANELES DE OPERACIÓN
// ==================================================================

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
  const [orders, setOrders] = useState<Order[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [serviceReqs, setServiceReqs] = useState<ServiceRequest[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [reviews, setReviews] = useState<Review[]>([])
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [products, setProducts] = useState<MenuItem[]>([])
  const [loading, setLoading] = useState(true)
  const [listenerError, setListenerError] = useState<string | null>(null)

  useEffect(() => {
    // Cada lista marca su carga (o su error) para no bloquear la vista
    // si una fuente de datos falla.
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
      track(subscribeExpenses, setExpenses),
      track(subscribeReviews, setReviews),
      track(subscribeAttendance, setAttendance),
      track(subscribeEmployees, setEmployees),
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

  // Métodos de pago calculados desde datos reales, con soporte
  // para cualquier método (no solo efectivo/Yape).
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

function ProductsView() {
  const [products, setProducts] = useState<MenuItem[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [activeCat, setActiveCat] = useState('all')
  const [editing, setEditing] = useState<MenuItem | null>(null)
  const [showForm, setShowForm] = useState(false)

  useEffect(() => {
    const unsubP = subscribeProducts((items) => { setProducts(items); setLoading(false) })
    const unsubC = subscribeCategories((cats) => setCategories(cats))
    return () => { unsubP(); unsubC() }
  }, [])

  const filtered = products.filter((p) => {
    const matchesSearch = !search || p.name.toLowerCase().includes(search.toLowerCase()) || p.description.toLowerCase().includes(search.toLowerCase())
    const matchesCat = activeCat === 'all' || p.category === activeCat
    return matchesSearch && matchesCat
  })

  const catCount = (catId: string) => catId === 'all' ? products.length : products.filter((p) => p.category === catId).length

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="search"><Icon name="search"/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar producto o categoría"/></div>
      <button className="primary" onClick={() => { setEditing(null); setShowForm(true) }}><Icon name="plus"/> Nuevo producto</button>
    </div>
    <div className="category-tabs">
      <button className={activeCat === 'all' ? 'active' : ''} onClick={() => setActiveCat('all')}>Todos <b>{catCount('all')}</b></button>
      {categories.map((c) => <button key={c.id} className={activeCat === c.id ? 'active' : ''} onClick={() => setActiveCat(c.id)}>{c.name} <b>{catCount(c.id)}</b></button>)}
    </div>
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando productos…</p></div> :
    <div className="table-card">
      <div className="data-row data-head"><span>PRODUCTO</span><span>CATEGORÍA</span><span>PRECIO</span><span>DISPONIBILIDAD</span><span></span><span></span></div>
      {filtered.length === 0 ? <div className="empty-state"><p>No hay productos para mostrar.</p></div> :
      filtered.map((p) => <div className="data-row" key={p.id}>
        <span className="product-cell"><img src={p.imageUrl || '/assets/chaufa.png'}/><span><strong>{p.name}</strong><small>{p.description}</small></span></span>
        <span>{categories.find((c) => c.id === p.category)?.name || 'Sin categoría'}</span>
        <strong>S/ {p.price.toFixed(2)}</strong>
        <span><i className={`toggle ${p.isAvailable ? 'on' : ''}`} /> {p.isAvailable ? 'Disponible' : 'Agotado'}</span>
        <span></span>
        <div className="row-actions">
          <button className="icon-button" onClick={() => { setEditing(p); setShowForm(true) }}><Icon name="edit" size={14}/></button>
          <button className="icon-button" onClick={async () => { if (confirm(`¿Eliminar "${p.name}"?`)) await deleteProduct(p.id) }}><Icon name="trash" size={14}/></button>
        </div>
      </div>)}
    </div>}
    {showForm && <ProductForm product={editing} categories={categories} onClose={() => setShowForm(false)} />}
  </div>
}

function ProductForm({ product, categories, onClose }: { product: MenuItem | null; categories: Category[]; onClose: () => void }) {
  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [price, setPrice] = useState(product?.price ?? 0)
  const [category, setCategory] = useState(product?.category ?? (categories[0]?.id ?? ''))
  const [isAvailable, setIsAvailable] = useState(product?.isAvailable ?? true)
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? '')
  const [imagePublicId, setImagePublicId] = useState<string>(product?.imagePublicId ?? '')
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const { uploadProductImage } = await import('./lib/storage')
      const result = await uploadProductImage(file)
      setImageUrl(result.url)
      setImagePublicId(result.publicId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al subir la imagen.')
    } finally {
      setUploading(false)
    }
  }

  const handleSave = async () => {
    setError(null)
    if (!name.trim()) { setError('El nombre es obligatorio.'); return }
    if (price < 0) { setError('El precio no puede ser negativo.'); return }
    setSaving(true)
    try {
      const data = { name: name.trim(), description: description.trim(), price, category, imageUrl, imagePublicId, isAvailable }
      if (product) {
        await updateProduct(product.id, data)
      } else {
        await createProduct(data)
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head">
        <h2>{product ? 'Editar producto' : 'Nuevo producto'}</h2>
        <button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button>
      </div>
      <div className="form-modal-body">
        <label className="form-field"><span>Nombre</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Arroz chaufa especial"/></label>
        <label className="form-field"><span>Descripción</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ingredientes, preparación…"/></label>
        <div className="form-row">
          <label className="form-field"><span>Precio (S/)</span><input type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(parseFloat(e.target.value) || 0)}/></label>
          <label className="form-field"><span>Categoría</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              {categories.length === 0 && <option value="">Sin categorías</option>}
            </select>
          </label>
        </div>
        <label className="form-field"><span>Imagen del producto</span>
          <div className="image-upload-area">
            {imageUrl && <img src={imageUrl} className="image-preview" />}
            <input ref={fileRef} type="file" accept="image/jpeg,image/jpg,image/png,image/webp" onChange={handleImageUpload} style={{ display: 'none' }} />
            <button type="button" className="secondary" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? 'Subiendo…' : imageUrl ? 'Cambiar imagen' : 'Subir imagen (JPG, PNG, WebP · máx. 5 MB)'}
            </button>
          </div>
        </label>
        <label className="form-field"><span>Disponibilidad</span>
          <button type="button" className="toggle-button" onClick={() => setIsAvailable(!isAvailable)}>
            <i className={`toggle ${isAvailable ? 'on' : ''}`} /> {isAvailable ? 'Disponible' : 'Agotado'}
          </button>
        </label>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </div>
  </div>
}

function TablesView() {
  const [tables, setTables] = useState<TableInfo[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [newNumber, setNewNumber] = useState('')
  const [newSeats, setNewSeats] = useState(4)
  const [qrMap, setQrMap] = useState<Record<string, string>>({})

  useEffect(() => {
    const unsub = subscribeTables((items) => { setTables(items); setLoading(false) })
    const unsubO = subscribeOrders(setOrders)
    return () => { unsub(); unsubO() }
  }, [])

  // QR real por mesa: apunta a la app con ?table=ID para que al
  // escanearlo el cliente entre directo a su mesa.
  useEffect(() => {
    const missing = tables.filter((t) => !qrMap[t.id])
    if (missing.length === 0) return
    let cancelled = false
    ;(async () => {
      const QRCode = await import('qrcode')
      const pairs = await Promise.all(missing.map(async (t) => {
        const url = `${window.location.origin}${window.location.pathname}?table=${t.id}`
        const dataUrl = await QRCode.toDataURL(url, { width: 220, margin: 1 })
        return [t.id, dataUrl] as const
      }))
      if (!cancelled) setQrMap((prev) => ({ ...prev, ...Object.fromEntries(pairs) }))
    })()
    return () => { cancelled = true }
  }, [tables, qrMap])

  const printQr = (t: TableInfo) => {
    const dataUrl = qrMap[t.id]
    if (!dataUrl) return
    const win = window.open('', 'qr-print', 'width=380,height=520')
    if (!win) return
    win.document.write(`<html><head><title>QR Mesa ${t.number}</title></head><body style="font-family:Arial,sans-serif;text-align:center;padding:40px"><h1>Casa Misti</h1><h2>Mesa ${t.number}</h2><img src="${dataUrl}" width="240" height="240" alt="QR"/><p>Escanea para ver la carta y pedir</p></body></html>`)
    win.document.close()
    win.focus()
    win.print()
  }

  const statusLabels: Record<TableInfo['status'], string> = { free: 'Disponible', busy: 'Ocupada', prep: 'En preparación', ready: 'Pedido listo', due: 'Cuenta pendiente' }
  // Estado automático: la mesa está ocupada mientras tenga un pedido
  // activo y vuelve a estar disponible en cuanto queda pagado.
  const occupied = activeTableIds(orders)
  const effectiveStatus = (t: TableInfo): TableInfo['status'] => occupied.has(t.id) ? 'busy' : t.status

  const handleCreate = async () => {
    if (!newNumber.trim()) return
    await createTable(newNumber.trim(), newSeats)
    setNewNumber('')
    setNewSeats(4)
    setShowForm(false)
  }

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <span><i className="free"/>{tables.filter((t) => effectiveStatus(t) === 'free').length} disponibles</span>
        <span><i className="busy"/>{tables.filter((t) => effectiveStatus(t) !== 'free').length} ocupadas</span>
      </div>
      <button className="primary" onClick={() => setShowForm(true)}><Icon name="plus"/> Nueva mesa</button>
    </div>
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando mesas…</p></div> :
    <div className="tables-grid">{tables.map((t) => <article className="table-tile" key={t.id}>
      <div className="table-tile-top"><span>MESA</span>
        <div className="row-actions">
          <button onClick={() => { if (confirm(`¿Eliminar la mesa ${t.number}?`)) deleteTable(t.id) }}><Icon name="trash" size={14}/></button>
        </div>
      </div>
      <strong>{t.number}</strong>
      <span className={`status-badge ${effectiveStatus(t)}`}><i/>{statusLabels[effectiveStatus(t)]}</span>
      <div className="table-meta"><span>Asientos <b>{t.seats}</b></span></div>
      {qrMap[t.id]
        ? <img className="tile-qr" src={qrMap[t.id]} alt={`QR mesa ${t.number}`} />
        : <div className="fake-qr">{Array.from({ length: 25 }).map((_, i) => <i key={i} className={(i * 7) % 4 === 0 || [0, 1, 5, 6, 18, 19, 23, 24].includes(i) ? 'dark' : ''} />)}</div>}
      <button className="tile-action" onClick={() => printQr(t)}><Icon name="image" size={13}/> Imprimir QR</button>
    </article>)}</div>}
    {showForm && <div className="modal-backdrop" onClick={() => setShowForm(false)}>
      <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
        <div className="form-modal-head"><h2>Nueva mesa</h2><button className="modal-close" onClick={() => setShowForm(false)}><Icon name="close" size={18}/></button></div>
        <div className="form-modal-body">
          <label className="form-field"><span>Número de mesa</span><input value={newNumber} onChange={(e) => setNewNumber(e.target.value)} placeholder="Ej. 09"/></label>
          <label className="form-field"><span>Asientos</span><input type="number" min="1" max="20" value={newSeats} onChange={(e) => setNewSeats(parseInt(e.target.value) || 4)}/></label>
        </div>
        <div className="form-modal-foot"><button className="secondary" onClick={() => setShowForm(false)}>Cancelar</button><button className="primary" onClick={handleCreate}>Crear mesa</button></div>
      </div>
    </div>}
  </div>
}

// ==================================================================
// MÓDULOS ADMINISTRATIVOS REALES
// ==================================================================

function ExpensesView() {
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => subscribeExpenses((items) => { setExpenses(items); setLoading(false) }, setError), [])

  const today = startOfToday()
  const week = startOfWeek()
  const month = startOfMonth()
  const total = (from: number) => expenses.filter((e) => e.createdAt >= from).reduce((s, e) => s + e.total, 0)

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <span><i className="free"/>Hoy {fmtMoney(total(today))}</span>
        <span><i className="busy"/>Semana {fmtMoney(total(week))}</span>
        <span><i className="busy"/>Mes {fmtMoney(total(month))}</span>
      </div>
      <button className="primary" onClick={() => setShowForm(true)}><Icon name="plus"/> Nuevo registro</button>
    </div>
    <ErrorBanner message={error} onClose={() => setError(null)} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando gastos…</p></div> :
    <div className="table-card">
      <div className="data-row data-head" style={{ gridTemplateColumns: '1fr 1.4fr 1fr .8fr .8fr 40px' }}><span>FECHA</span><span>INGREDIENTE / INSUMO</span><span>PROVEEDOR</span><span>CANTIDAD</span><span>TOTAL</span><span></span></div>
      {expenses.length === 0 ? <div className="empty-state"><p>No hay gastos registrados. Usa "Nuevo registro" para agregar el primero.</p></div> :
      expenses.map((e) => <div className="data-row" key={e.id} style={{ gridTemplateColumns: '1fr 1.4fr 1fr .8fr .8fr 40px' }}>
        <span>{e.date}</span>
        <span className="product-cell"><span><strong>{e.ingredient}</strong><small>{e.description}</small></span></span>
        <span>{e.supplier}</span>
        <span>{e.quantity}</span>
        <strong>{fmtMoney(e.total)}</strong>
        <div className="row-actions"><button className="icon-button" onClick={() => { if (confirm('¿Eliminar este registro de gasto?')) deleteExpense(e.id) }}><Icon name="trash" size={14}/></button></div>
      </div>)}
    </div>}
    {showForm && <ExpenseForm onClose={() => setShowForm(false)} />}
  </div>
}

function ExpenseForm({ onClose }: { onClose: () => void }) {
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA'))
  const [description, setDescription] = useState('')
  const [supplier, setSupplier] = useState('')
  const [ingredient, setIngredient] = useState('')
  const [quantity, setQuantity] = useState('')
  const [unitCost, setUnitCost] = useState(0)
  const [total, setTotal] = useState(0)
  const [category, setCategory] = useState<ExpenseCategory>('ingredientes')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    setError(null)
    if (!ingredient.trim()) { setError('El ingrediente o insumo es obligatorio.'); return }
    if (total <= 0) { setError('El total debe ser mayor a cero.'); return }
    setSaving(true)
    try {
      await createExpense({ date, description: description.trim(), supplier: supplier.trim(), ingredient: ingredient.trim(), quantity: quantity.trim(), unitCost, total, category })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar el gasto.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Nuevo registro de gasto</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        <div className="form-row">
          <label className="form-field"><span>Fecha de compra</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)}/></label>
          <label className="form-field"><span>Categoría</span>
            <select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
              <option value="ingredientes">Ingredientes</option>
              <option value="bebidas">Bebidas</option>
              <option value="insumos">Insumos</option>
              <option value="servicios">Servicios</option>
              <option value="otros">Otros</option>
            </select>
          </label>
        </div>
        <label className="form-field"><span>Ingrediente o insumo</span><input value={ingredient} onChange={(e) => setIngredient(e.target.value)} placeholder="Ej. Arroz superior"/></label>
        <label className="form-field"><span>Descripción (opcional)</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Detalle de la compra…"/></label>
        <div className="form-row">
          <label className="form-field"><span>Proveedor</span><input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Ej. Mercado Central"/></label>
          <label className="form-field"><span>Cantidad</span><input value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Ej. 25 kg"/></label>
        </div>
        <div className="form-row">
          <label className="form-field"><span>Costo unitario (S/)</span><input type="number" step="0.01" min="0" value={unitCost} onChange={(e) => setUnitCost(parseFloat(e.target.value) || 0)}/></label>
          <label className="form-field"><span>Total (S/)</span><input type="number" step="0.01" min="0" value={total} onChange={(e) => setTotal(parseFloat(e.target.value) || 0)}/></label>
        </div>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Guardando…' : 'Guardar gasto'}</button>
      </div>
    </div>
  </div>
}

function EmployeesView() {
  const [employees, setEmployees] = useState<Employee[]>([])
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { user } = useAuth()

  useEffect(() => {
    const unsubE = subscribeEmployees((items) => { setEmployees(items); setLoading(false) }, setError)
    const unsubA = subscribeAttendance(setAttendance, setError)
    return () => { unsubE(); unsubA() }
  }, [])

  const today = new Date().toLocaleDateString('en-CA')
  const todayRecords = attendance.filter((a) => a.date === today)

  const toggleStatus = async (emp: Employee) => {
    // Cambiar el estado requiere permisos de propietario (las reglas
    // de Firestore lo validan también en el servidor).
    try {
      await updateEmployeeStatus(emp.uid, emp.status === 'active' ? 'inactive' : 'active')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el empleado.')
    }
  }

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <span><i className="free"/>{employees.filter((e) => e.status === 'active').length} activos</span>
        <span><i className="busy"/>{todayRecords.filter((r) => !r.checkOutAt).length} trabajando ahora</span>
      </div>
      <button className="primary" onClick={() => setShowForm(true)}><Icon name="plus"/> Nuevo trabajador</button>
    </div>
    <ErrorBanner message={error ?? null} onClose={() => setError(null)} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando equipo…</p></div> :
    <>
    <div className="table-card">
      <div className="data-row data-head" style={{ gridTemplateColumns: '1.3fr 1fr 1fr .9fr 40px' }}><span>TRABAJADOR</span><span>ROL</span><span>ESTADO</span><span>HOY</span><span></span></div>
      {employees.length === 0 ? <div className="empty-state"><p>No hay trabajadores registrados.</p></div> :
      employees.map((emp) => {
        const record = todayRecords.find((r) => r.employeeId === emp.uid)
        return <div className="data-row" key={emp.uid} style={{ gridTemplateColumns: '1.3fr 1fr 1fr .9fr 40px' }}>
          <span className="product-cell"><span><strong>{emp.fullName || 'Sin nombre'}</strong><small>{emp.email}</small></span></span>
          <span>{ROLE_LABELS[emp.role]}</span>
          <span>
            {user?.role === 'owner'
              ? <button className="toggle-button" style={{ padding: '5px 10px', fontSize: 10 }} onClick={() => toggleStatus(emp)}>
                  <i className={`toggle ${emp.status === 'active' ? 'on' : ''}`}/> {emp.status === 'active' ? 'Activo' : 'Inactivo'}
                </button>
              : <span>{emp.status === 'active' ? 'Activo' : 'Inactivo'}</span>}
          </span>
          <span>{record ? (record.checkOutAt ? `Salida ${new Date(record.checkOutAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}` : `Entrada ${new Date(record.checkInAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}`) : '—'}</span>
          <div className="row-actions"></div>
        </div>
      })}
    </div>

    <div className="panel" style={{ padding: 19 }}>
      <div className="panel-head"><div><p className="eyebrow">ASISTENCIA</p><h2>Registros de hoy</h2></div><span className="live"><i/> {todayRecords.length} registros</span></div>
      {todayRecords.length === 0 ? <div className="empty-state"><p>Sin registros de asistencia hoy.</p></div> :
      todayRecords.map((r) => {
        const hours = r.checkOutAt ? ((r.checkOutAt - r.checkInAt) / 3600000).toFixed(1) : null
        const emp = employees.find((e) => e.uid === r.employeeId)
        const late = new Date(r.checkInAt).getHours() >= 9
        return <div className="activity-row" key={r.id}>
          <div className={`status-dot ${late ? 'amber' : 'green'}`}/>
          <div><strong>{r.employeeName || emp?.fullName || r.employeeId}</strong><span>{late ? 'Entrada tardía' : 'Puntual'} · entrada {new Date(r.checkInAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}{r.checkOutAt ? ` · salida ${new Date(r.checkOutAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}` : ' · aún trabajando'}</span></div>
          <time>{hours ? `${hours} h` : 'En curso'}</time>
        </div>
      })}
    </div>
    </>}
    {showForm && <EmployeeForm onClose={() => setShowForm(false)} />}
  </div>
}

function EmployeeForm({ onClose }: { onClose: () => void }) {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'admin' | 'cashier' | 'kitchen' | 'waiter'>('waiter')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    setError(null)
    if (!fullName.trim() || !email.trim()) { setError('El nombre y el correo son obligatorios.'); return }
    setSaving(true)
    try {
      await createEmployeeRecord(fullName.trim(), email.trim().toLowerCase(), role)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al registrar al trabajador.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Nuevo trabajador</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        <label className="form-field"><span>Nombre completo</span><input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ej. Lucía Torres"/></label>
        <label className="form-field"><span>Correo de acceso</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correo@casamisti.pe"/></label>
        <label className="form-field"><span>Rol</span>
          <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            <option value="waiter">Mesero</option>
            <option value="kitchen">Cocina</option>
            <option value="cashier">Caja</option>
            <option value="admin">Administrador</option>
          </select>
        </label>
        <div className="login-error" style={{ background: '#f3ebd7', borderColor: '#e4d5ae', color: '#8a6a25' }}>
          El trabajador deberá iniciar sesión con este correo. Si aún no tiene cuenta de Firebase Auth, créala desde la consola; el rol quedará vinculado automáticamente.
        </div>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Guardando…' : 'Registrar trabajador'}</button>
      </div>
    </div>
  </div>
}

function ReportsView() {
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

function ReviewsView() {
  const [reviews, setReviews] = useState<Review[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | ReviewStatus>('all')
  const [responding, setResponding] = useState<Review | null>(null)

  useEffect(() => subscribeReviews((items) => { setReviews(items); setLoading(false) }, setError), [])

  const filtered = filter === 'all' ? reviews : reviews.filter((r) => r.status === filter)
  const statusLabel: Record<ReviewStatus, string> = { pendiente: 'Pendiente', en_revision: 'En revisión', resuelto: 'Resuelto' }
  const kindLabel: Record<ReviewKind, string> = { comentario: 'Comentario', sugerencia: 'Sugerencia', queja: 'Queja' }

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <button className={`filter-button ${filter === 'all' ? 'active' : ''}`} style={filter === 'all' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('all')}>Todas <b>{reviews.length}</b></button>
        <button className={`filter-button ${filter === 'pendiente' ? 'active' : ''}`} style={filter === 'pendiente' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('pendiente')}>Pendientes <b>{reviews.filter((r) => r.status === 'pendiente').length}</b></button>
        <button className={`filter-button ${filter === 'en_revision' ? 'active' : ''}`} style={filter === 'en_revision' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('en_revision')}>En revisión <b>{reviews.filter((r) => r.status === 'en_revision').length}</b></button>
        <button className={`filter-button ${filter === 'resuelto' ? 'active' : ''}`} style={filter === 'resuelto' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('resuelto')}>Resueltas <b>{reviews.filter((r) => r.status === 'resuelto').length}</b></button>
      </div>
    </div>
    <ErrorBanner message={error} onClose={() => setError(null)} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando reseñas…</p></div> :
    <div className="table-card">
      <div className="data-row data-head" style={{ gridTemplateColumns: '.7fr .6fr 2fr .8fr 1fr' }}><span>TIPO</span><span>MESA</span><span>MENSAJE</span><span>ESTADO</span><span>ACCIONES</span></div>
      {filtered.length === 0 ? <div className="empty-state"><p>No hay reseñas {filter === 'all' ? '' : 'en este estado'}. Las que envíen los clientes aparecerán aquí en tiempo real.</p></div> :
      filtered.map((r) => <div className="data-row" key={r.id} style={{ gridTemplateColumns: '.7fr .6fr 2fr .8fr 1fr' }}>
        <span className="product-cell"><span><strong>{kindLabel[r.kind]}</strong><small>{'★'.repeat(r.rating)}</small></span></span>
        <span>{r.tableNumber || '—'}</span>
        <span><small style={{ display: 'block', whiteSpace: 'normal', lineHeight: 1.4 }}>"{r.message}"</small>{r.adminResponse && <small style={{ display: 'block', marginTop: 4, color: '#5f8b53' }}>Respuesta: {r.adminResponse}</small>}{r.solution && <small style={{ display: 'block', marginTop: 2, color: '#6187a9' }}>Solución: {r.solution}</small>}</span>
        <span><span className={`status-badge ${r.status === 'resuelto' ? 'ready' : r.status === 'en_revision' ? 'prep' : 'busy'}`}><i/>{statusLabel[r.status]}</span></span>
        <div className="row-actions">
          <button className="secondary" style={{ padding: '6px 10px', fontSize: 9, borderRadius: 7, border: '1px solid #dbdad1', background: '#fff' }} onClick={() => setResponding(r)}>Gestionar</button>
        </div>
      </div>)}
    </div>}
    {responding && <ReviewManageForm review={responding} onClose={() => setResponding(null)} />}
  </div>
}

function ReviewManageForm({ review, onClose }: { review: Review; onClose: () => void }) {
  const [status, setStatus] = useState<ReviewStatus>(review.status)
  const [adminResponse, setAdminResponse] = useState(review.adminResponse ?? '')
  const [solution, setSolution] = useState(review.solution ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      await updateReview(review.id, { status, adminResponse: adminResponse.trim() || undefined, solution: solution.trim() || undefined })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al actualizar la reseña.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Gestionar reseña</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        <div className="login-error" style={{ background: '#f7f6f1', borderColor: '#e5e4dc', color: '#555' }}>
          <strong style={{ display: 'block', marginBottom: 4 }}>{'★'.repeat(review.rating)} · Mesa {review.tableNumber || '—'}</strong>
          "{review.message}"
        </div>
        <label className="form-field"><span>Estado del caso</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as ReviewStatus)}>
            <option value="pendiente">Pendiente</option>
            <option value="en_revision">En revisión</option>
            <option value="resuelto">Resuelto</option>
          </select>
        </label>
        <label className="form-field"><span>Respuesta del administrador</span><textarea value={adminResponse} onChange={(e) => setAdminResponse(e.target.value)} placeholder="Respuesta interna o nota del caso…"/></label>
        <label className="form-field"><span>Solución aplicada</span><textarea value={solution} onChange={(e) => setSolution(e.target.value)} placeholder="Acción tomada para resolver el caso…"/></label>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </div>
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
      <div className="admin-content">{view === 'dashboard' ? <AdminDashboard /> : view === 'products' ? <ProductsView /> : view === 'tables' ? <TablesView /> : view === 'expenses' ? <ExpensesView /> : view === 'employees' ? <EmployeesView /> : view === 'reports' ? <ReportsView /> : view === 'reviews' ? <ReviewsView /> : null}</div>
    </main>
    <LogoutButton role={role} />
  </div>
}

function KitchenApp({ role }: { role: Role }) {
  const [orders, setOrders] = useState<Order[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    const unsubO = subscribeOrders((items) => { setOrders(items); setLoading(false) }, setError)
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

function CashierApp({ role }: { role: Role }) {
  const [orders, setOrders] = useState<Order[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [products, setProducts] = useState<MenuItem[]>([])
  const [loading, setLoading] = useState(true)
  const [actingId, setActingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [listenerError, setListenerError] = useState<string | null>(null)
  const [paying, setPaying] = useState<TableSession | null>(null)
  const [sessions, setSessions] = useState<TableSession[]>([])
  const [payMethod, setPayMethod] = useState<'cash' | 'yape' | 'other' | null>(null)
  const [payRef, setPayRef] = useState('')

  useEffect(() => {
    const unsubO = subscribeOrders((items) => { setOrders(items); setLoading(false) }, setListenerError)
    const unsubT = subscribeTables(setTables, setListenerError)
    const unsubS = subscribeSessions(setSessions, setListenerError)
    const unsubP = subscribePayments(setPayments, setListenerError)
    const unsubPr = subscribeProducts(setProducts, setListenerError)
    return () => { unsubO(); unsubT(); unsubS(); unsubP(); unsubPr() }
  }, [])

  // Caja agrupa por SESIÓN (visita a la mesa), no por pedido: una
  // misma visita puede tener varios pedidos de varios celulares.
  const openSessions = useMemo(() =>
    sessions.filter((s) => s.status === 'active'
      && orders.some((o) => o.sessionId === s.id && !['paid', 'cancelled'].includes(o.status))),
  [sessions, orders])

  const sessionOrders = (sessionId: string) =>
    orders.filter((o) => o.sessionId === sessionId && !['paid', 'cancelled'].includes(o.status))
  const sessionPaid = (sessionId: string) =>
    payments.filter((p) => p.sessionId === sessionId && p.status === 'paid').reduce((s, p) => s + p.amount, 0)
  const today = startOfToday()
  const todayPaid = payments.filter((p) => p.status === 'paid' && p.createdAt >= today)
  const cashToday = todayPaid.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0)
  const yapeToday = todayPaid.filter((p) => p.method === 'yape').reduce((s, p) => s + p.amount, 0)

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

  const handleCash = async (session: TableSession, amount: number, method: 'cash' | 'yape' | 'other', reference: string) => {
    setActingId(session.id)
    setError(null)
    try {
      const sOrders = sessionOrders(session.id)
      // Un pago por pedido (el total de la visita se reparte entre los
      // pedidos que la componen, guardando sessionId y tableId en cada
      // pago para que el arqueo y los reportes sigan cuadrando).
      let remaining = amount
      for (const o of sOrders) {
        const orderAmount = orderTotal(o, priceMapCashier)
        const alreadyPaid = payments.filter((p) => p.orderId === o.id && p.status === 'paid').reduce((s, p) => s + p.amount, 0)
        const outstanding = Math.max(0, orderAmount - alreadyPaid)
        if (outstanding <= 0) continue
        const pay = Math.min(remaining, outstanding)
        await registerCashPayment(o.id, pay, method, reference.trim())
        remaining -= pay
        if (remaining <= 0.001) break
      }
      // Con la cuenta saldada, caja cierra la sesión: la mesa queda
      // libre y el próximo escaneo inicia una visita nueva.
      await closeTableSession(session.id)
      setPaying(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al registrar el pago.')
    } finally {
      setActingId(null)
    }
  }

  const priceMapCashier = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const pendingYape = payments.filter((p) => p.status === 'pending_verification' && p.method === 'yape')
  const history = payments.filter((p) => p.status !== 'pending_verification').slice(0, 12)
  const otherToday = todayPaid.filter((p) => p.method === 'other').reduce((s, p) => s + p.amount, 0)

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
        <div className="section-title"><div><p className="eyebrow">CUENTAS ABIERTAS</p><h1>Mesas por cobrar</h1></div><span className="live"><i /> {openSessions.length} pendientes</span></div>
        {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando cuentas…</p></div> :
        openSessions.length === 0 ? <div className="empty-requests"><div><Icon name="check" /></div><h3>Todas las cuentas están al día</h3><p>Las mesas con cuenta abierta aparecerán aquí en tiempo real.</p></div> :
        openSessions.map((s) => {
          const sOrders = sessionOrders(s.id)
          const table = tables.find((t) => t.id === s.tableId)
          const total = sOrders.reduce((sum, o) => sum + orderTotal(o, priceMapCashier), 0)
          const paid = sessionPaid(s.id)
          const balance = total - paid
          return <article className="cash-card" key={s.id}>
            <div className="cash-card-num">{table?.number ?? '?'}</div>
            <div className="cash-card-info">
              <strong>Mesa {table?.number ?? '?'} · {sOrders.length} pedido{sOrders.length === 1 ? '' : 's'}</strong>
              <small>Abierta {new Date(s.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · Pagado {fmtMoney(paid)}</small>
              <ul className="cash-order-items">{sOrders.map((o) => o.items.map((item, i) => <li key={`${o.id}-${i}`}><b>{item.quantity}×</b> {item.name}</li>))}</ul>
            </div>
            <div className="cash-card-right">
              <span className="cash-card-amount">{balance > 0 ? fmtMoney(balance) : 'Saldada'}</span>
              <button className="cash-table-pay" disabled={actingId === s.id || sOrders.length === 0} onClick={() => { setPaying(s); setPayMethod(null); setPayRef('') }}>
                {actingId === s.id ? '…' : 'Cobrar'}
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
          return <article className="cash-card" key={p.id}>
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
    {paying && (() => {
      const sOrders = sessionOrders(paying.id)
      const total = sOrders.reduce((sum, o) => sum + orderTotal(o, priceMapCashier), 0)
      const paid = sessionPaid(paying.id)
      const balance = Math.max(0, total - paid)
      return <div className="modal-backdrop" onClick={() => actingId !== paying.id && setPaying(null)}>
      <div className="attention-modal" onClick={(e) => e.stopPropagation()}>
        {!payMethod ? <>
          <div className="attention-heading"><div className="attention-icon"><Icon name="cash" /></div><div><span>MESA {tables.find((t) => t.id === paying.tableId)?.number ?? '?'}</span><h2>¿Con qué pagaron?</h2></div><button onClick={() => setPaying(null)}>×</button></div>
          <p className="attention-intro">Total de la visita: <strong>{fmtMoney(total)}</strong>{paid > 0 && <> · Ya pagado: {fmtMoney(paid)}</>} · Por cobrar: <strong>{fmtMoney(balance)}</strong></p>
          {sOrders.length > 1 && <p className="attention-intro">Esta visita incluye {sOrders.length} pedidos de distintos celulares.</p>}
          <button className="client-pay" onClick={() => setPayMethod('cash')}><Icon name="cash" /><div><strong>Efectivo</strong><span>Recibes el dinero directamente en caja</span></div><Icon name="arrow" /></button>
          <button className="client-pay" onClick={() => setPayMethod('yape')}><b className="yape-dot">Y</b><div><strong>Yape</strong><span>Ya te enviaron el comprobante o lo pagará ahora</span></div><Icon name="arrow" /></button>
          <button className="client-pay" onClick={() => setPayMethod('other')}><Icon name="wallet" /><div><strong>Otros</strong><span>Plin, tarjeta u otro método</span></div><Icon name="arrow" /></button>
        </> : <>
          <div className="attention-heading"><div className="attention-icon"><Icon name="check" /></div><div><span>CONFIRMAR COBRO</span><h2>{payMethod === 'cash' ? 'Pago en efectivo' : payMethod === 'yape' ? 'Pago con Yape' : 'Otro método'}</h2></div><button onClick={() => setPayMethod(null)}>×</button></div>
          <p className="attention-intro">Se registrará un cobro de <strong>{fmtMoney(balance)}</strong>. Al confirmar, la cuenta queda saldada y la mesa se libera.</p>
          {payMethod !== 'cash' && <label className="form-label">{payMethod === 'yape' ? 'Número de operación Yape (opcional)' : 'Referencia (opcional)'}<input className="attention-input" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder={payMethod === 'yape' ? 'Ej. 123456789' : 'Ej. Plin, tarjeta…'} /></label>}
          <button className="attention-submit" disabled={actingId === paying.id || balance <= 0} onClick={() => handleCash(paying, balance, payMethod, payRef)}>
            {actingId === paying.id ? 'Registrando…' : 'Confirmar cobro y cerrar mesa'}
          </button>
        </>}
      </div>
    </div>
    })()}
    <LogoutButton role={role} />
  </div>
}

function WaiterApp({ role }: { role: Role }) {
  const [requests, setRequests] = useState<ServiceRequest[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    const unsubR = subscribeServiceRequests((items) => { setRequests(items); setLoading(false) }, setError)
    const unsubO = subscribeOrders(setOrders, setError)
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

function DetailModal({ product, onAdd, onClose }: { product: MenuItem; onAdd: (p: MenuItem, note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState('')
  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-modal" onClick={(e) => e.stopPropagation()}>
      <button className="modal-close" onClick={onClose}>×</button>
      <img src={product.imageUrl || '/assets/chaufa.png'} />
      <div>
        <h2>{product.name}</h2>
        <p>{product.description}</p>
        <label>Observaciones</label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Ej. sin cebolla, ají aparte…"
        />
        <button onClick={() => { onAdd(product, note.trim()); onClose() }}>Agregar · S/ {product.price.toFixed(2)}</button>
      </div>
    </div>
  </div>
}

function ClientApp({ role }: { role: Role }) {
  const [tab, setTab] = useState<'menu' | 'orders' | 'review'>('menu')
  const [products, setProducts] = useState<MenuItem[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedTable, setSelectedTable] = useState<string>('')
  const [cart, setCart] = useState<OrderItem[]>([])
  const [detail, setDetail] = useState<MenuItem | null>(null)
  const [sent, setSent] = useState(false)
  const [attention, setAttention] = useState(false)
  const [attentionSent, setAttentionSent] = useState(false)
  const [attentionOption, setAttentionOption] = useState('')
  const [attentionText, setAttentionText] = useState('')
  const [search, setSearch] = useState('')
  const [activeCat, setActiveCat] = useState('all')
  const [orderNote, setOrderNote] = useState('')
  const [sendingOrder, setSendingOrder] = useState(false)
  const [orderError, setOrderError] = useState<string | null>(null)
  // Reseña
  const [rating, setRating] = useState(0)
  const [reviewKind, setReviewKind] = useState<ReviewKind>('comentario')
  const [reviewText, setReviewText] = useState('')
  const [reviewSent, setReviewSent] = useState(false)
  const [sendingReview, setSendingReview] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  // Sincronizar estado de solicitudes con la mesa seleccionada
  const [myRequests, setMyRequests] = useState<ServiceRequest[]>([])
  // Persistencia de visita: al reabrir la app se restaura la mesa
  // guardada y, si hay un pedido activo, se abre directo en Pedidos.
  const [restored, setRestored] = useState(false)
  // Acceso por QR: la URL trae ?table=ID y la mesa bloqueada por otro
  // cliente muestra un aviso claro en lugar de dejarse elegir.
  const [blockedTable, setBlockedTable] = useState<string | null>(null)
  // Los pedidos propios llegan por un listener en vivo: hasta el primer
  // snapshot no se puede decidir si una mesa ocupada es la propia.
  const [ordersReady, setOrdersReady] = useState(false)
  // Sesión activa de la mesa: se resuelve al entrar y se guarda en el
  // ref para que cada pedido confirme quede ligado a ella.
  const sessionIdRef = useRef<string>('')
  const [sessionReady, setSessionReady] = useState(false)

  useEffect(() => {
    const unsubP = subscribeAvailableProducts((items) => { setProducts(items); setLoading(false) }, setOrderError)
    const unsubT = subscribeTables((t) => setTables(t))
    const unsubO = subscribeClientOrders((o) => { setOrders(o); setOrdersReady(true) })
    return () => { unsubP(); unsubT(); unsubO() }
  }, [])

  const { user } = useAuth()
  const clientUid = user?.uid

  useEffect(() => {
    if (!clientUid) return
    return subscribeMyServiceRequests(clientUid, (reqs) => {
      setMyRequests(reqs.filter((r) => r.clientId === clientUid))
    })
  }, [clientUid])

  // Restaurar la visita una sola vez, cuando ya cargaron las mesas Y
  // los pedidos propios (sin eso no se distingue una mesa propia de
  // una ocupada por otro). Prioridad 1: QR (?table=ID). Prioridad 2:
  // visita guardada con este uid.
  useEffect(() => {
    if (restored || !clientUid || tables.length === 0 || !ordersReady) return
    setRestored(true)
    const urlTable = new URLSearchParams(window.location.search).get('table')
    if (urlTable) {
      const table = tables.find((t) => t.id === urlTable)
      if (table) {
        // El QR identifica la mesa: si ya tiene una sesión activa se
        // entra a ella (varios celulares comparten la visita); si no,
        // se crea una nueva al enviar el primer pedido.
        setSelectedTable(urlTable)
        window.history.replaceState({}, '', window.location.pathname)
      }
      return
    }
    const visit = getClientVisit()
    if (!visit || visit.uid !== clientUid) return
    if (!tables.some((t) => t.id === visit.tableId)) {
      clearClientVisit()
      return
    }
    setSelectedTable(visit.tableId)
  }, [restored, clientUid, tables, ordersReady, orders])

  // Mientras la mesa bloqueada siga ocupada, el aviso se mantiene;
  // al liberarse (pago o cancelación) desaparece solo.
  useEffect(() => {
    if (!blockedTable) return
    const table = tables.find((t) => t.id === blockedTable)
    if (!table || !isTableBlockedFor(table, orders, clientUid)) setBlockedTable(null)
  }, [blockedTable, tables, orders, clientUid])

  // Con la mesa restaurada, si ya tiene un pedido activo se abre
  // directo en la pestaña Pedidos para verlo en tiempo real.
  const tabAutoSet = useRef(false)
  useEffect(() => {
    if (tabAutoSet.current || !restored || !selectedTable || orders.length === 0) return
    tabAutoSet.current = true
    if (orders.some((o) => !['paid', 'cancelled'].includes(o.status))) setTab('orders')
  }, [restored, selectedTable, orders])

  // Resolver la sesión activa de la mesa elegida. Al escanear el QR
  // (o restaurar la visita guardada), Firebase busca la sesión abierta
  // de esa mesa y la reutiliza; si no existe, la crea. Varios
  // celulares entran así a la misma visita con pedidos independientes.
  useEffect(() => {
    if (!selectedTable || !clientUid) {
      if (!selectedTable) setSessionReady(false)
      return
    }
    let cancelled = false
    setSessionReady(false)
    ensureTableSession(selectedTable)
      .then((s) => {
        if (cancelled) return
        sessionIdRef.current = s.id
        saveClientVisit({ uid: clientUid, tableId: selectedTable, sessionId: s.id, startedAt: Date.now() })
        setSessionReady(true)
      })
      .catch(() => {
        if (!cancelled) setOrderError('No se pudo abrir la sesión de la mesa. Verifica tu conexión e intenta de nuevo.')
      })
    return () => { cancelled = true }
  }, [selectedTable, clientUid])

  // Limpiar la visita local cuando la sesión de la mesa se cerró en
  // caja: el próximo escaneo del QR iniciará una visita nueva.
  useEffect(() => {
    if (!clientUid || !selectedTable || !sessionReady) return
    const visitEnded = orders.some((o) => ['paid', 'cancelled'].includes(o.status))
    const hasActiveOrder = orders.some((o) => !['paid', 'cancelled'].includes(o.status))
    if (visitEnded && !hasActiveOrder) {
      clearClientVisit()
      sessionIdRef.current = ''
      setSessionReady(false)
      setSelectedTable('')
      setTab('menu')
    }
  }, [clientUid, selectedTable, orders, sessionReady])

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0)
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0)
  // Los pedidos guardados no traen precios: se calculan desde la carta.
  const savedPriceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])

  const addToCart = (product: MenuItem, note = '') => {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id)
      if (existing) return prev.map((i) => i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i)
      return [...prev, { productId: product.id, name: product.name, price: product.price, quantity: 1, note }]
    })
  }

  const changeQty = (productId: string, delta: number) => {
    setCart((prev) => prev
      .map((i) => i.productId === productId ? { ...i, quantity: Math.max(0, i.quantity + delta) } : i)
      .filter((i) => i.quantity > 0))
  }

  const removeItem = (productId: string) => {
    setCart((prev) => prev.filter((i) => i.productId !== productId))
  }

  const setItemNote = (productId: string, note: string) => {
    setCart((prev) => prev.map((i) => i.productId === productId ? { ...i, note } : i))
  }

  const handleSendOrder = async () => {
    if (cart.length === 0 || !selectedTable || sendingOrder) return
    setSendingOrder(true)
    setOrderError(null)
    try {
      const session = await ensureTableSession(selectedTable)
      sessionIdRef.current = session.id
      await createOrder(selectedTable, session.id, cart, orderNote.trim())
      setCart([])
      setOrderNote('')
      setSent(false)
      setTab('orders')
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Error al enviar el pedido.')
    } finally {
      setSendingOrder(false)
    }
  }

  const handleAttention = async () => {
    if (!attentionOption && !attentionText.trim()) return
    const table = tables.find((t) => t.id === selectedTable)
    try {
      await createServiceRequest(selectedTable, table?.number ?? '', attentionOption || 'Solicitud especial', attentionText.trim())
      setAttentionOption('')
      setAttentionText('')
      setAttentionSent(true)
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Error al enviar la solicitud.')
    }
  }

  const handleSendReview = async () => {
    if (rating === 0 || reviewText.trim().length < 3) {
      setReviewError('Selecciona una puntuación y escribe tu comentario.')
      return
    }
    setSendingReview(true)
    setReviewError(null)
    try {
      const table = tables.find((t) => t.id === selectedTable)
      await createReview(table?.number ?? '', reviewKind, rating, reviewText.trim())
      setReviewSent(true)
      setRating(0)
      setReviewText('')
      setReviewKind('comentario')
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Error al enviar tu comentario.')
    } finally {
      setSendingReview(false)
    }
  }

  const filteredProducts = products.filter((p) => {
    const matchesSearch = !search || p.name.toLowerCase().includes(search.toLowerCase())
    const matchesCat = activeCat === 'all' || p.category === activeCat
    return matchesSearch && matchesCat
  })

  const categories = [...new Set(products.map((p) => p.category))].filter(Boolean)
  const selectedTableNumber = tables.find((t) => t.id === selectedTable)?.number ?? '?'

  if (!selectedTable && tables.length > 0) {
    return <div className="client-bg"><div className="phone-app">
      <header className="client-header"><Logo /></header>
      <div className="client-page">
        <p className="eyebrow">BIENVENIDO</p>
        <h1>Selecciona tu mesa</h1>
        <p className="page-intro">Escanea el QR de tu mesa o elige el número para empezar a pedir.</p>
        {blockedTable && <div className="blocked-table-msg">Esta mesa está ocupada. Pide ayuda a un mesero si es un error.</div>}
        <div className="table-selector">
          {tables.map((t) => {
            const occupied = isTableBlockedFor(t, orders, clientUid)
            return <button key={t.id} className={`table-select-btn ${occupied ? 'occupied' : ''}`}
              onClick={() => {
                if (occupied) { setBlockedTable(t.id); return }
                setSelectedTable(t.id)
              }}>
              <strong>{t.number}</strong>
              <span>{occupied ? 'Ocupada' : `${t.seats} asientos`}</span>
            </button>
          })}
        </div>
      </div>
      <LogoutButton role={role} />
    </div></div>
  }

  return <div className="client-bg"><div className="phone-app">
    <header className="client-header"><Logo /><button className="client-table"><span>MESA</span><strong>{selectedTableNumber}</strong></button></header>
    <div className="welcome"><div><p>Buenas,</p><h1>¿Qué se te antoja hoy?</h1></div><button aria-label="Solicitar atención" onClick={() => { setAttention(true); setAttentionSent(false) }} className="icon-button attention-bell"><Icon name="bell" /><span>Atención</span></button></div>
    {orderError && <div style={{ padding: '0 19px 10px' }}><ErrorBanner message={orderError} onClose={() => setOrderError(null)} /></div>}
    {tab === 'menu' && <>
      <div className="client-search"><Icon name="search" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar en la carta…" /></div>
      <div className="food-tabs"><button className={activeCat === 'all' ? 'active' : ''} onClick={() => setActiveCat('all')}>Todo</button>{categories.map((c) => <button key={c} className={activeCat === c ? 'active' : ''} onClick={() => setActiveCat(c)}>{c}</button>)}</div>
      {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando menú…</p></div> :
      filteredProducts.length === 0 ? <div className="client-page"><p className="page-intro">No hay productos disponibles en este momento.</p></div> :
      <div className="client-products">{filteredProducts.map((d) => <article onClick={() => setDetail(d)} key={d.id}><img src={d.imageUrl || '/assets/chaufa.png'} /><h3>{d.name}</h3><p>{d.description}</p><div><strong>S/ {d.price.toFixed(2)}</strong><button onClick={(e) => { e.stopPropagation(); addToCart(d) }}><Icon name="plus" /></button></div></article>)}</div>}
    </>}
    {tab === 'orders' && <div className="client-page"><p className="eyebrow">MESA {selectedTableNumber}</p><h1>Mis pedidos</h1>
      {orders.length === 0 ? <div className="empty-requests"><div><Icon name="bag" /></div><h3>Aún no tienes pedidos</h3><p>Cuando envíes un pedido, podrás seguir su estado aquí.</p></div> :
      // El pedido más nuevo primero: el cliente no debe hacer scroll
      // para encontrar el botón de descargar su ticket.
      [...orders].sort((a, b) => b.createdAt - a.createdAt).map((o) =><div className="client-order-card" key={o.id} style={{ marginBottom: 10 }}><div><span>PEDIDO #{o.id.slice(-4)}</span><b>{ORDER_STATUS_INFO[o.status][0]}</b></div>
        <OrderTimer order={o} />
        <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0' }}>{o.items.map((item, i) => <li key={i} style={{ fontSize: 11, padding: '4px 0' }}><b>{item.quantity}×</b> {item.name}</li>)}</ul>
        <div className="order-total"><span>{o.items.reduce((s, i) => s + i.quantity, 0)} productos</span><strong>S/ {orderTotal(o, savedPriceMap).toFixed(2)}</strong></div>
        <button className="ticket-download" onClick={() => { void downloadTicket(o, selectedTableNumber, savedPriceMap) }}>
          <Icon name="download" size={14} /> Descargar ticket
        </button>
      </div>)}
      {myRequests.filter((r) => r.status !== 'done').length > 0 && <>
        <h3 style={{ fontSize: 12, margin: '20px 0 8px' }}>Tus solicitudes de atención</h3>
        {myRequests.filter((r) => r.status !== 'done').map((r) => <div key={r.id} className="payment-history"><p><span><strong>{r.request}</strong><small>{r.status === 'pending' ? 'Pendiente de atención' : 'El mozo va en camino'}</small></span><Icon name={r.status === 'pending' ? 'clock' : 'check'} size={14} /></p></div>)}
      </>}
    </div>}
    {tab === 'review' && <div className="client-page"><p className="eyebrow">SOLO PARA NOSOTROS</p><h1>Cuéntanos tu experiencia</h1><p className="page-intro">Tu opinión es privada y solo será leída por la administración de Casa Misti.</p>
      {reviewSent ? <div className="attention-success"><div className="confirm-icon"><Icon name="check" /></div><span>RESEÑA ENVIADA</span><h2>Gracias por contarnos</h2><p>La administración leerá tu mensaje y, si requiere respuesta, la registrará internamente.</p><button onClick={() => { setReviewSent(false); setTab('menu') }}>Volver al menú</button></div> :
      <>
        <div className="rating">{[1, 2, 3, 4, 5].map((n) => <button key={n} className={n <= rating ? 'active' : ''} onClick={() => setRating(n)}>★</button>)}</div>
        <label className="form-label">Tipo de comentario</label>
        <div className="review-tags">
          {(['comentario', 'sugerencia', 'queja'] as const).map((k) => <button key={k} className={reviewKind === k ? 'active' : ''} onClick={() => setReviewKind(k)}>{k === 'comentario' ? 'Comentario' : k === 'sugerencia' ? 'Sugerencia' : 'Queja'}</button>)}
        </div>
        <label className="form-label">Tu comentario</label><textarea value={reviewText} onChange={(e) => setReviewText(e.target.value)} placeholder="Cuéntanos qué ocurrió o cómo podemos mejorar…" />
        {reviewError && <div className="login-error" style={{ marginTop: 10 }}>{reviewError}</div>}
        <button className="client-submit" disabled={sendingReview || !rating || reviewText.trim().length < 3} onClick={handleSendReview}>{sendingReview ? 'Enviando…' : 'Enviar comentario privado'} <Icon name="arrow" /></button>
      </>}
    </div>}
    <nav className="client-nav"><button className={tab === 'menu' ? 'active' : ''} onClick={() => setTab('menu')}><Icon name="grid" /><span>Menú</span></button><button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}><Icon name="bag" /><span>Pedidos</span></button><button className={tab === 'review' ? 'active' : ''} onClick={() => setTab('review')}><Icon name="message" /><span>Opinión</span></button></nav>
    {cartCount > 0 && tab === 'menu' && <button className="cart-bar" onClick={() => setSent(true)}><span><b>{cartCount}</b> Ver mi pedido</span><strong>S/ {cartTotal.toFixed(2)} <Icon name="arrow" /></strong></button>}
    {detail && <DetailModal product={detail} onAdd={addToCart} onClose={() => setDetail(null)} />}
    {sent && <div className="modal-backdrop" onClick={() => setSent(false)}>
      <div className="cart-modal" onClick={(e) => e.stopPropagation()}>
        <div className="form-modal-head"><h2>Tu pedido</h2><button className="modal-close" onClick={() => setSent(false)}><Icon name="close" size={18}/></button></div>
        <div className="cart-items">
          {cart.length === 0 && <div className="empty-state"><p>Tu carrito está vacío.</p></div>}
          {cart.map((item) => <div className="cart-item" key={item.productId}>
            <div className="cart-item-info">
              <strong>{item.name}</strong>
              <span>S/ {item.price.toFixed(2)} c/u</span>
            </div>
            <div className="qty-controls">
              <button onClick={() => changeQty(item.productId, -1)} aria-label="Quitar uno">−</button>
              <b>{item.quantity}</b>
              <button onClick={() => changeQty(item.productId, 1)} aria-label="Agregar uno">+</button>
            </div>
            <div className="cart-item-total">S/ {(item.price * item.quantity).toFixed(2)}</div>
            <button className="cart-item-remove" onClick={() => removeItem(item.productId)} aria-label="Quitar del pedido"><Icon name="trash" size={14}/></button>
            <input
              className="cart-item-note"
              value={item.note ?? ''}
              onChange={(e) => setItemNote(item.productId, e.target.value)}
              placeholder="Ej. sin ají, más cremas…"
            />
          </div>)}
        </div>
        <label className="form-label">Nota para todo el pedido (opcional)</label>
        <textarea
          className="cart-order-note"
          value={orderNote}
          onChange={(e) => setOrderNote(e.target.value)}
          placeholder="Ej. entregar todo junto, es para llevar…"
        />
        {orderError && <div style={{ padding: '0 18px' }}><ErrorBanner message={orderError} onClose={() => setOrderError(null)} /></div>}
        <div className="confirm-modal" style={{ boxShadow: 'none', margin: 0, padding: '12px 0 0' }}>
          <div><span>Total</span><strong>S/ {cartTotal.toFixed(2)}</strong></div>
          <button className="client-submit" onClick={handleSendOrder} disabled={cart.length === 0 || sendingOrder}>{sendingOrder ? 'Enviando…' : 'Confirmar y enviar pedido'} <Icon name="arrow" /></button>
          <button className="ghost" onClick={() => setSent(false)}>Seguir explorando</button>
        </div>
      </div>
    </div>}
    {attention && <div className="modal-backdrop" onClick={() => setAttention(false)}><div className="attention-modal" onClick={(e) => e.stopPropagation()}>
      {!attentionSent ? <>
        <div className="attention-heading"><div className="attention-icon"><Icon name="bell" /></div><div><span>SOLICITAR ATENCIÓN</span><h2>¿Qué necesitas?</h2></div><button onClick={() => setAttention(false)}>×</button></div>
        <p className="attention-intro">Enviaremos tu solicitud al personal para que se acerque a tu mesa.</p>
        <div className="attention-options">{['Más sal', 'Más cremas', 'Una cuchara', 'Servilletas', 'Cubiertos', 'Llamar al mesero'].map((option) => <button className={attentionOption === option ? 'active' : ''} onClick={() => setAttentionOption(option)} key={option}><span>{option}</span>{attentionOption === option && <Icon name="check" size={14} />}</button>)}</div>
        <label className="form-label">¿Necesitas algo diferente?</label><textarea value={attentionText} onChange={(e) => setAttentionText(e.target.value)} placeholder="Escribe aquí lo que necesitas…" />
        <button className="attention-submit" disabled={!attentionOption && !attentionText.trim()} onClick={handleAttention}>Enviar solicitud <Icon name="arrow" /></button>
      </> : <div className="attention-success"><div className="confirm-icon"><Icon name="check" /></div><span>SOLICITUD ENVIADA</span><h2>Ya avisamos al personal</h2><p>Tu solicitud fue enviada. Alguien se acercará pronto a tu mesa.</p><button onClick={() => setAttention(false)}>Entendido</button></div>}
    </div></div>}
    <LogoutButton role={role} />
  </div></div>
}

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
  const { user, loading, loginClient } = useAuth()
  // Cualquier visitante sin sesión que llegue (escaneo de QR incluido)
  // recibe identidad anónima al instante: así tiene uid para que su
  // pedido quede ligado a él y el bloqueo de mesas funcione para todos.
  const askedAnon = useRef(false)
  useEffect(() => {
    // Solo entrada por QR (?table=ID): el visitante recibe identidad
    // anónima al instante. El resto de accesos usa la pantalla de
    // login (donde está "Entrar sin correo") para no bloquear al personal.
    const fromQr = new URLSearchParams(window.location.search).has('table')
    if (!fromQr || user || loading || firebaseInitError || askedAnon.current) return
    askedAnon.current = true
    loginClient().catch(() => { /* sin sesión anónima se usa el login normal */ })
  }, [user, loading, loginClient])

  if (firebaseInitError) return <ConfigErrorScreen message={firebaseInitError} />
  if (loading) return <LoadingScreen />
  if (!user || !user.role) return <LoginScreen />

  const role = user.role
  const panel = user.activePanel

  if (role === 'owner') {
    if (panel === 'kitchen') return <KitchenApp role={role} />
    if (panel === 'cashier') return <CashierApp role={role} />
    if (panel === 'waiter') return <WaiterApp role={role} />
    if (panel === 'client') return <ClientApp role={role} />
    return <AdminApp role={role} />
  }

  if (role === 'kitchen') return <KitchenApp role={role} />
  if (role === 'cashier') return <CashierApp role={role} />
  if (role === 'waiter') return <WaiterApp role={role} />
  if (role === 'client') return <ClientApp role={role} />
  return <AdminApp role={role} />
}
