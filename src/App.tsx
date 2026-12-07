import { useState, useEffect, useRef, useMemo } from 'react'
import * as QRCode from 'qrcode'
import { Icon } from './components/Icon'
import { LogoutButton } from './components/LogoutButton'
import { useAuth } from './lib/auth'
import { firebaseInitError } from './lib/firebase'
import { LoginScreen } from './components/LoginScreen'
import type { IconName, Role, PanelType, MenuItem, Category, TableInfo, Order, ServiceRequest, OrderItem, Payment, Expense, Review, AttendanceRecord, Employee, ExpenseCategory, ReviewKind, ReviewStatus } from './types'
import { ROLE_LABELS } from './types'
import {
  subscribeProducts, subscribeAvailableProducts, subscribeCategories,
  subscribeTables, subscribeOrders, subscribeClientOrders, subscribeServiceRequests, subscribeClientServiceRequests,
  createProduct, updateProduct, deleteProduct, createCategory, deleteCategory,
  createTable, rotateTableQrToken, updateTableStatus, deleteTable,
  createOrder, updateOrderStatus,
  createServiceRequest, updateServiceRequestStatus,
  subscribePayments, verifyPayment, registerCashPayment, createPayment,
  subscribeExpenses, createExpense, deleteExpense,
  subscribeReviews, createReview, updateReview,
  subscribeEmployees, subscribeAttendance, subscribeEmployeeAttendance, checkIn, checkOut,
  updateEmployeeStatus, createEmployeeRecord,
} from './lib/firestore'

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

// ==================================================================
// PANELES DE OPERACIÓN
// ==================================================================

function AttendanceWidget() {
  const { user } = useAuth()
  const [record, setRecord] = useState<AttendanceRecord | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date())

  useEffect(() => {
    if (!user || user.role === 'client' || user.isAnonymous) {
      setLoading(false)
      return
    }
    setLoading(true)
    return subscribeEmployeeAttendance(user.uid, (records) => {
      setRecord(records.find((entry) => entry.date === today) ?? null)
      setLoading(false)
    }, (message) => {
      setError(message)
      setLoading(false)
    })
  }, [user?.uid, user?.role, user?.isAnonymous, today])

  if (!user || user.role === 'client' || user.isAnonymous) return null

  const closed = Boolean(record?.checkOutAt)
  const onShift = Boolean(record && !record.checkOutAt)
  const actionLabel = loading ? 'Cargando asistencia…'
    : saving ? 'Registrando…'
      : closed ? 'Jornada cerrada'
        : onShift ? 'Marcar salida'
          : 'Marcar entrada'

  const handleClick = async () => {
    if (loading || saving || closed) return
    setSaving(true)
    setError(null)
    try {
      if (onShift) {
        await checkOut()
        setRecord((current) => current ? { ...current, checkOutAt: Date.now() } : current)
      } else {
        await checkIn()
        setRecord({
          id: `${user.uid}_${today}`,
          employeeId: user.uid,
          employeeName: user.email ?? 'Trabajador',
          date: today,
          checkInAt: Date.now(),
          checkOutAt: null,
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar la asistencia.')
    } finally {
      setSaving(false)
    }
  }

  const time = record?.checkInAt
    ? new Date(record.checkInAt).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit' })
    : null

  return <div className="attendance-widget" style={{ display: 'inline-flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
    <span style={{ fontSize: 10, color: '#687165', whiteSpace: 'nowrap' }}>
      {closed ? 'Jornada finalizada' : onShift ? `Entrada ${time ?? ''}` : 'Asistencia sin marcar'}
    </span>
    <button
      type="button"
      className="attendance-action"
      onClick={handleClick}
      disabled={loading || saving || closed}
      style={{ border: 0, borderRadius: 8, padding: '8px 10px', fontSize: 10, fontWeight: 700, cursor: closed ? 'default' : 'pointer', background: closed ? '#e7e9e4' : '#2e3b30', color: closed ? '#667064' : '#fff', opacity: loading || saving ? 0.7 : 1 }}
    >{actionLabel}</button>
    {error && <span role="alert" style={{ fontSize: 10, color: '#a33b2b' }}>{error}</span>}
  </div>
}

function TopBar({ title, subtitle }: { title: string; subtitle: string }) {
  const { user } = useAuth()
  const initials = user?.email ? user.email.slice(0, 2).toUpperCase() : 'CM'
  const label = user?.role ? ROLE_LABELS[user.role] : 'Administradora'
  return <header className="topbar">
    <div><p className="eyebrow">{subtitle}</p><h1>{title}</h1></div>
    <div className="top-actions">
      <div className="live"><i/> Operación en vivo</div><AttendanceWidget />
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
  const todayPayments = paidPayments.filter((p) => (p.verifiedAt ?? p.createdAt) >= today)
  const salesToday = todayPayments.reduce((sum, p) => sum + p.amount, 0)
  const todayOrders = orders.filter((o) => o.createdAt >= today)
  const activeOrders = orders.filter((o) => !['paid', 'cancelled'].includes(o.status))
  const busyTables = tables.filter((t) => t.status !== 'free').length
  const paidOrderCountToday = new Set(todayPayments.map((p) => p.orderId)).size
  const avgTicket = paidOrderCountToday > 0 ? salesToday / paidOrderCountToday : 0
  const expensesToday = expenses.filter((e) => e.createdAt >= today).reduce((s, e) => s + e.total, 0)
  const pendingReviews = reviews.filter((r) => r.status !== 'resuelto').length
  const todayKey = new Date().toLocaleDateString('en-CA')
  const workingNow = attendance.filter((a) => a.date === todayKey && !a.checkOutAt).length
  const lowStockProducts = products.filter((p) => !p.isAvailable).length

  const metrics = [
    ['Ventas de hoy', fmtMoney(salesToday), `${todayPayments.length} pagos`, 'spark-a'],
    ['Pedidos', String(todayOrders.length), `${activeOrders.length} activos`, 'spark-b'],
    ['Mesas ocupadas', `${busyTables} / ${tables.length}`, tables.length ? `${Math.round(busyTables / tables.length * 100)}%` : '0%', 'spark-c'],
    ['Ticket promedio', fmtMoney(avgTicket), `${paidOrderCountToday} pedidos cobrados`, 'spark-d'],
  ]

  const weeklySales = useMemo(() => {
    const days = Array.from({ length: 7 }, () => 0)
    const now = new Date()
    const monday = new Date(now)
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    monday.setHours(0, 0, 0, 0)
    const mondayStart = monday.getTime()
    for (const p of paidPayments) {
      const dayIndex = Math.floor(((p.verifiedAt ?? p.createdAt) - mondayStart) / 86400000)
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
    for (const o of orders.filter((o) => o.status === 'paid')) {
      for (const item of o.items) {
        const entry = sales.get(item.productId) ?? { name: item.name, units: 0, total: 0 }
        entry.units += item.quantity
        entry.total += (item.price || priceMap.get(item.productId) || 0) * item.quantity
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
        <span className="product-cell"><img src={p.imageUrl || '/assets/chaufa.png'} alt={p.name} loading="lazy"/><span><strong>{p.name}</strong><small>{p.description}</small></span></span>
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
        <button className="primary" onClick={handleSave} disabled={saving || uploading}>{uploading ? 'Subiendo imagen…' : saving ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </div>
  </div>
}

function TableQrDialog({ title, url, onClose }: { title: string; url: string; onClose: () => void }) {
  const [imageUrl, setImageUrl] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    QRCode.toDataURL(url, { width: 320, margin: 2, errorCorrectionLevel: 'H' })
      .then((value) => { if (active) setImageUrl(value) })
      .catch(() => { if (active) setError('No se pudo generar el código QR.') })
    return () => { active = false }
  }, [url])

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(event) => event.stopPropagation()}>
      <div className="form-modal-head"><h2>{title}</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body" style={{ textAlign: 'center' }}>
        {imageUrl ? <img src={imageUrl} alt={title} style={{ width: 260, height: 260, objectFit: 'contain', margin: '0 auto' }} /> : <div className="loading-state"><div className="login-spinner"/><p>Generando QR seguro…</p></div>}
        <p style={{ fontSize: 11, overflowWrap: 'anywhere' }}>Este código identifica la mesa y autoriza el envío de pedidos desde su enlace. Al renovarlo, el QR anterior deja de funcionar.</p>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cerrar</button>
        <button className="secondary" onClick={() => { void navigator.clipboard.writeText(url).catch(() => setError('No se pudo copiar el enlace.')) }}>Copiar enlace</button>
        {imageUrl && <a className="primary" href={imageUrl} download={title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.png'} style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', padding: '10px 14px', borderRadius: 8 }}>Descargar QR</a>}
      </div>
    </div>
  </div>
}

function TablesView() {
  const [tables, setTables] = useState<TableInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [newNumber, setNewNumber] = useState('')
  const [newSeats, setNewSeats] = useState(4)
  const [qrDialog, setQrDialog] = useState<{ title: string; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const unsub = subscribeTables((items) => { setTables(items); setLoading(false) })
    return () => unsub()
  }, [])

  const statusLabels: Record<TableInfo['status'], string> = { free: 'Disponible', busy: 'Ocupada', prep: 'En preparación', ready: 'Pedido listo', due: 'Cuenta pendiente' }

  const makeQrUrl = (tableId: string, token: string) =>
    `${window.location.origin}/#tableId=${encodeURIComponent(tableId)}&tableToken=${encodeURIComponent(token)}`

  const handleQr = async (tableId: string, tableNumber: string) => {
    if (!confirm('Al renovar este código, el QR anterior dejará de funcionar. ¿Continuar?')) return
    setError(null)
    try {
      const result = await rotateTableQrToken(tableId)
      setQrDialog({ title: `QR · Mesa ${tableNumber}`, url: makeQrUrl(result.tableId, result.token) })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar el QR de la mesa.')
    }
  }

  const handleCreate = async () => {
    if (!newNumber.trim() || saving) return
    setSaving(true)
    setError(null)
    try {
      const result = await createTable(newNumber.trim(), newSeats)
      setNewNumber('')
      setNewSeats(4)
      setShowForm(false)
      setQrDialog({ title: `QR · Mesa ${result.number}`, url: makeQrUrl(result.tableId, result.token) })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la mesa.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="module-view">
    <ErrorBanner message={error} onClose={() => setError(null)} />
    <div className="module-toolbar">
      <div className="summary-pills">
        <span><i className="free"/>{tables.filter((t) => t.status === 'free').length} disponibles</span>
        <span><i className="busy"/>{tables.filter((t) => t.status !== 'free').length} ocupadas</span>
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
      <span className={`status-badge ${t.status}`}><i/>{statusLabels[t.status]}</span>
      <div className="table-meta"><span>Asientos <b>{t.seats}</b></span></div>
      <button className="secondary" type="button" onClick={() => handleQr(t.id, t.number)}>Generar / renovar QR seguro</button>
      <select className="tile-action-select" value={t.status} onChange={(e) => updateTableStatus(t.id, e.target.value as TableInfo['status'])}>
        <option value="free">Disponible</option>
        <option value="busy">Ocupada</option>
        <option value="prep">En preparación</option>
        <option value="ready">Pedido listo</option>
        <option value="due">Cuenta pendiente</option>
      </select>
    </article>)}</div>}
    {showForm && <div className="modal-backdrop" onClick={() => setShowForm(false)}>
      <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
        <div className="form-modal-head"><h2>Nueva mesa</h2><button className="modal-close" onClick={() => setShowForm(false)}><Icon name="close" size={18}/></button></div>
        <div className="form-modal-body">
          <label className="form-field"><span>Número de mesa</span><input value={newNumber} onChange={(e) => setNewNumber(e.target.value)} placeholder="Ej. 09"/></label>
          <label className="form-field"><span>Asientos</span><input type="number" min="1" max="20" value={newSeats} onChange={(e) => setNewSeats(parseInt(e.target.value) || 4)}/></label>
        </div>
        <div className="form-modal-foot"><button className="secondary" onClick={() => setShowForm(false)}>Cancelar</button><button className="primary" onClick={handleCreate} disabled={saving}>{saving ? 'Creando…' : 'Crear mesa'}</button></div>
      </div>
    </div>}
    {qrDialog && <TableQrDialog title={qrDialog.title} url={qrDialog.url} onClose={() => setQrDialog(null)} />}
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
      {user?.role === 'owner' && <button className="primary" onClick={() => setShowForm(true)}><Icon name="plus"/> Nuevo trabajador</button>}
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

  const [invitationLink, setInvitationLink] = useState<string | null>(null)

  const handleSave = async () => {
    setError(null)
    if (!fullName.trim() || !email.trim()) { setError('El nombre y el correo son obligatorios.'); return }
    setSaving(true)
    try {
      const invitation = await createEmployeeRecord(fullName.trim(), email.trim().toLowerCase(), role)
      setInvitationLink(invitation.passwordResetLink)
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
        {invitationLink ? <div className="login-error" style={{ background: '#eef5e9', borderColor: '#c9ddbd', color: '#42683c' }}>
          <strong style={{ display: 'block', marginBottom: 6 }}>Trabajador registrado correctamente.</strong>
          Envía este enlace al trabajador para que establezca su contraseña e inicie sesión:
          <input readOnly value={invitationLink} onFocus={(e) => e.currentTarget.select()} style={{ width: '100%', marginTop: 10, padding: 9, fontSize: 11 }} />
        </div> : <div className="login-error" style={{ background: '#f3ebd7', borderColor: '#e4d5ae', color: '#8a6a25' }}>
          El servidor creará la cuenta de acceso y generará un enlace para que el trabajador establezca su propia contraseña. Esta acción está disponible solo para el propietario.
        </div>}
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>{invitationLink ? 'Cerrar' : 'Cancelar'}</button>
        {invitationLink
          ? <button className="primary" onClick={() => { void navigator.clipboard.writeText(invitationLink) }}>Copiar enlace de acceso</button>
          : <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Registrando…' : 'Registrar trabajador'}</button>}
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
  const inRange = payments.filter((p) => p.status === 'paid' && (p.verifiedAt ?? p.createdAt) >= from)
  const sales = inRange.reduce((s, p) => s + p.amount, 0)
  const paidOrderIdsInRange = new Set(inRange.map((p) => p.orderId))
  const paidOrders = new Set(inRange.map((p) => p.orderId)).size
  const expensesInRange = expenses.filter((e) => new Date(e.date + 'T00:00:00').getTime() >= from).reduce((s, e) => s + e.total, 0)
  const salesMinusRecordedExpenses = sales - expensesInRange

  const topProducts = useMemo(() => {
    const priceMap = new Map(products.map((p) => [p.id, p.price]))
    const sales = new Map<string, { name: string; units: number; total: number }>()
    for (const o of orders.filter((o) => paidOrderIdsInRange.has(o.id))) {
      for (const item of o.items) {
        const entry = sales.get(item.productId) ?? { name: item.name, units: 0, total: 0 }
        entry.units += item.quantity
        entry.total += (item.price || priceMap.get(item.productId) || 0) * item.quantity
        sales.set(item.productId, entry)
      }
    }
    return [...sales.values()].sort((a, b) => b.total - a.total).slice(0, 5)
  }, [orders, products, paidOrderIdsInRange])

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
      <div><span>VENTAS - GASTOS REGISTRADOS</span><strong style={{ color: salesMinusRecordedExpenses >= 0 ? '#5f8b53' : '#b44f35' }}>{fmtMoney(salesMinusRecordedExpenses)}</strong></div>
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
      <div className="sidebar-bottom"><div className="help-card"><strong>Operación del restaurante</strong><span>Los cambios se sincronizan entre los paneles conectados.</span></div></div>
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

  const pendingOrders = orders.filter((o) => o.status === 'pending_review')
  const newOrders = orders.filter((o) => o.status === 'accepted')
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
    <header className="ops-header"><Logo /><div className="ops-title"><Icon name="chef" /><div><strong>Panel de cocina</strong><span>{orders.filter((o) => !['paid', 'cancelled', 'delivered'].includes(o.status)).length} pedidos activos</span></div></div><div className="ops-right"><div className="live"><i/> Sincronizado</div><AttendanceWidget /></div></header>
    <main className="kitchen-main">
      <ErrorBanner message={error || actionError} onClose={() => { setError(null); setActionError(null) }} />
      <div className="kitchen-summary"><div><p className="eyebrow">COCINA EN VIVO</p><h1>Buen servicio, equipo.</h1></div></div>
      {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando pedidos…</p></div> :
      <div className="kanban">{[
        { title: 'Por aceptar', items: pendingOrders, color: 'new', action: 'Aceptar pedido', next: 'accepted' as const },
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

  useEffect(() => {
    const unsubO = subscribeOrders((items) => { setOrders(items); setLoading(false) }, setListenerError)
    const unsubT = subscribeTables(setTables, setListenerError)
    const unsubP = subscribePayments(setPayments, setListenerError)
    const unsubPr = subscribeProducts(setProducts, setListenerError)
    return () => { unsubO(); unsubT(); unsubP(); unsubPr() }
  }, [])

  // Los pedidos del cliente llegan sin precios (el cliente no envía
  // precios). El importe real se calcula desde /products.
  const priceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const orderTotal = (o: Order) => o.totalAmount > 0 ? o.totalAmount : o.items.reduce((s, i) => s + ((i.price || priceMap.get(i.productId) || 0) * i.quantity), 0)
  const dueOrders = orders.filter((o) => ['delivered', 'pending_payment'].includes(o.status) && !payments.some((p) => p.orderId === o.id && p.status === 'paid'))
  const today = startOfToday()
  const todayPaid = payments.filter((p) => p.status === 'paid' && (p.verifiedAt ?? p.createdAt) >= today)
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

  const handleCash = async (order: Order) => {
    setActingId(order.id)
    setError(null)
    try {
      await registerCashPayment(order.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al registrar el pago.')
    } finally {
      setActingId(null)
    }
  }

  const pendingYape = payments.filter((p) => p.status === 'pending_verification' && p.method === 'yape')
  const history = payments.filter((p) => p.status === 'paid' || p.status === 'rejected').slice(0, 8)

  return <div className="ops-shell cashier-shell">
    <header className="ops-header"><Logo /><div className="ops-title"><Icon name="cash" /><div><strong>Panel de caja</strong><span>Turno de caja 01</span></div></div><div className="ops-right"><div className="live"><i /> Sincronizado</div><AttendanceWidget /><button className="icon-button" aria-label="Ver pagos Yape pendientes" onClick={() => document.getElementById('pending-yape')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><Icon name="bell" />{pendingYape.length > 0 && <b>{pendingYape.length}</b>}</button></div></header>
    <main className="cashier-main">
      <section className="accounts">
        <ErrorBanner message={listenerError} onClose={() => setListenerError(null)} />
        <div className="section-title"><div><p className="eyebrow">CUENTAS ABIERTAS</p><h1>Mesas por cobrar</h1></div></div>
      {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando cuentas…</p></div> :
      dueOrders.length === 0 ? <div className="empty-requests"><div><Icon name="check" /></div><h3>Todas las cuentas están al día</h3><p>Los pedidos pendientes de pago aparecerán aquí en tiempo real.</p></div> :
      dueOrders.map((o) => {
        const table = tables.find((t) => t.id === o.tableId)
        const total = orderTotal(o)
        return <div className="account-row" key={o.id}>
          <div className="account-icon due"><Icon name="wallet" size={18} /></div>
          <div><strong>Mesa {table?.number ?? '?'}</strong><span>#{o.id.slice(-4)} · {o.items.reduce((s, i) => s + i.quantity, 0)} productos</span></div>
          <strong>{total > 0 ? fmtMoney(total) : 'Al cobrar'}</strong>
          <span>{new Date(o.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</span>
          <button className="pay-button" style={{ gridRow: 'auto', width: 'auto', padding: '8px 14px' }} disabled={actingId === o.id} onClick={() => handleCash(o)}>
            {actingId === o.id ? 'Registrando…' : 'Cobrar'}
          </button>
        </div>
      })}

      <div id="pending-yape" className="section-title" style={{ marginTop: 30 }}><div><p className="eyebrow">POR VERIFICAR</p><h1>Avisos Yape por verificar</h1></div></div>
      {pendingYape.length === 0 ? <div className="empty-state"><p>No hay avisos pendientes.</p></div> :
      pendingYape.map((p) => {
        const order = orders.find((o) => o.id === p.orderId)
        const table = tables.find((t) => t.id === order?.tableId)
        return <div className="account-row" key={p.id}>
          <div className="account-icon prep"><b className="yape-dot">Y</b></div>
          <div><strong>Mesa {table?.number ?? '?'}</strong><span>Ref: {p.reference || '—'}</span></div>
          <strong>{fmtMoney(p.amount)}</strong>
          <span>{new Date(p.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</span>
          <div className="row-actions">
            <button className="confirm-yes" style={{ padding: '8px 12px', borderRadius: 8, border: 0, cursor: 'pointer' }} disabled={actingId === p.id} onClick={() => handleVerify(p.id, 'paid')}>Aprobar</button>
            <button className="confirm-no" style={{ padding: '8px 12px', borderRadius: 8, border: 0, cursor: 'pointer' }} disabled={actingId === p.id} onClick={() => handleVerify(p.id, 'rejected')}>Rechazar</button>
          </div>
        </div>
      })}

      <div className="section-title" style={{ marginTop: 30 }}><div><p className="eyebrow">HISTORIAL</p><h1>Últimos pagos procesados</h1></div></div>
      {history.length === 0 ? <div className="empty-state"><p>Sin pagos procesados todavía.</p></div> :
      history.map((p) => {
        const order = orders.find((o) => o.id === p.orderId)
        const table = tables.find((t) => t.id === order?.tableId)
        return <div className="account-row" key={p.id} style={{ opacity: 0.75 }}>
          <div className={`account-icon ${p.status === 'paid' ? 'ready' : 'due'}`}><Icon name={p.status === 'paid' ? 'check' : 'close'} size={16} /></div>
          <div><strong>Mesa {table?.number ?? '—'}</strong><span>{p.method === 'cash' ? 'Efectivo' : 'Yape'} · {new Date(p.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</span></div>
          <strong>{fmtMoney(p.amount)}</strong>
          <span>{p.status === 'paid' ? 'Pagado' : p.status === 'rejected' ? 'Rechazado' : 'Pendiente'}</span>
          <span></span>
        </div>
      })}

      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}
    </section>
    <aside className="checkout">
      <div className="checkout-head"><span>RESUMEN DEL TURNO</span><h2>Arqueo de hoy</h2><p>Se actualiza en tiempo real con cada cobro.</p></div>
      <div className="total-line"><span>Efectivo</span><strong>{fmtMoney(cashToday)}</strong></div>
      <div className="total-line"><span>Yape</span><strong>{fmtMoney(yapeToday)}</strong></div>
      <div className="total-line"><span>Total cobrado</span><strong>{fmtMoney(cashToday + yapeToday)}</strong></div>
      <p className="release-note">Los totales coinciden con los pagos verificados registrados en el sistema.</p>
    </aside>
    </main><LogoutButton role={role} />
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
    <header className="ops-header"><Logo /><div className="ops-title"><Icon name="bell" /><div><strong>Atención de mesas</strong><span>Panel exclusivo para mozos · Salón principal</span></div></div><div className="ops-right"><div className="live"><i /> Solicitudes en vivo</div><AttendanceWidget /><button className="icon-button" aria-label="Ver solicitudes y pedidos listos" onClick={() => document.getElementById('waiter-requests')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><Icon name="bell" />{active.length + readyOrders.length > 0 && <b>{active.length + readyOrders.length}</b>}</button></div></header>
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
            <div className="request-detail"><div><span className="request-state" style={{ background: '#e1efe2', color: '#4d8252' }}><i />Pedido listo</span><time><Icon name="clock" size={13} />{new Date(o.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</time></div><h3>#{o.id.slice(-4)} · {o.items.reduce((s, i) => s + i.quantity, 0)} productos</h3>{o.notes && <p>"{o.notes}"</p>}</div>
            <div className="request-actions"><button className="complete-request" onClick={() => handleDeliver(o.id)}><Icon name="check" /> Marcar entregado</button></div>
          </article>
        })}
      </section>}
      <div className="waiter-layout"><section id="waiter-requests" className="request-feed"><div className="feed-head"><div><i /><h2>Solicitudes activas</h2><b>{active.length}</b></div><span>Actualizado ahora</span></div>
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

function PayTab({ orders, tables, products }: { orders: Order[]; tables: TableInfo[]; products: MenuItem[] }) {
  // El total se calcula desde los precios reales de la carta.
  const priceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const orderTotal = (o: Order) => o.totalAmount > 0 ? o.totalAmount : o.items.reduce((s, i) => s + ((i.price || priceMap.get(i.productId) || 0) * i.quantity), 0)
  const [paying, setPaying] = useState<Order | null>(null)
  const [method, setMethod] = useState<Payment['method'] | null>(null)
  const [reference, setReference] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dueOrders = orders.filter((o) => ['delivered', 'pending_payment'].includes(o.status) && !['paid'].includes(o.status))
  const balance = dueOrders.reduce((s, o) => s + orderTotal(o), 0)
  const fmt = (n: number) => `S/ ${n.toFixed(2)}`

  const handleSubmit = async () => {
    if (!paying || !method) return
    setSending(true)
    setError(null)
    try {
      await createPayment(paying.id, orderTotal(paying), method, reference.trim())
      setPaying(null)
      setMethod(null)
      setReference('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al enviar el pago.')
    } finally {
      setSending(false)
    }
  }

  return <div className="client-page">
    <p className="eyebrow">TU CUENTA</p>
    <h1>Pagos</h1>
    <div className="balance-card"><span>SALDO PENDIENTE</span><strong>{fmt(balance)}</strong><p>{dueOrders.length} pedidos por pagar</p></div>
    {dueOrders.length === 0 ? <p className="page-intro">No tienes pedidos pendientes de pago.</p> :
      dueOrders.map((o) => {
        const table = tables.find((t) => t.id === o.tableId)
        return <div className="client-order-card" key={o.id} style={{ marginBottom: 10 }}>
          <div><span>PEDIDO #{o.id.slice(-4)}</span><b>Mesa {table?.number ?? '?'}</b></div>
          <div className="order-total"><span>{o.items.reduce((s, i) => s + i.quantity, 0)} productos</span><strong>{fmt(orderTotal(o))}</strong></div>
          <button className="client-submit" style={{ marginTop: 10 }} onClick={() => { setPaying(o); setMethod(null); setReference('') }}>Pagar este pedido <Icon name="arrow" /></button>
        </div>
      })}

    {paying && <div className="modal-backdrop" onClick={() => !sending && setPaying(null)}>
      <div className="attention-modal" onClick={(e) => e.stopPropagation()}>
        {!method ? <>
          <div className="attention-heading"><div className="attention-icon"><Icon name="wallet" /></div><div><span>PEDIDO #{paying.id.slice(-4)}</span><h2>¿Cómo pagas?</h2></div><button onClick={() => setPaying(null)}>×</button></div>
          <p className="attention-intro">Total a pagar: <strong>{fmt(orderTotal(paying))}</strong></p>
          <button className="client-pay" onClick={() => setMethod('cash')}><Icon name="cash" /><div><strong>Efectivo</strong><span>Paga directamente en caja</span></div><Icon name="arrow" /></button>
          <button className="client-pay" onClick={() => setMethod('yape')}><b className="yape-dot">Y</b><div><strong>Yape</strong><span>Registra el número de operación para verificar</span></div><Icon name="arrow" /></button>
        </> : <>
          <div className="attention-heading"><div className="attention-icon"><Icon name="check" /></div><div><span>CONFIRMAR PAGO</span><h2>{method === 'cash' ? 'Pago en efectivo' : 'Pago con Yape'}</h2></div><button onClick={() => setMethod(null)}>×</button></div>
          <p className="attention-intro">{method === 'cash' ? 'Confirma y acércate a caja para completar el pago. El cajero lo registrará al recibir tu dinero.' : 'Realiza el pago en Yape y registra el número de operación. Caja verificará el aviso; esta versión no almacena una imagen del comprobante.'}</p>
          {method === 'yape' && <label className="form-label">Número de operación Yape<input className="attention-input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Ej. 123456789" /></label>}
          <button className="attention-submit" disabled={sending || orderTotal(paying) <= 0 || (method === 'yape' && !reference.trim())} onClick={handleSubmit}>
            {sending ? 'Enviando…' : method === 'cash' ? 'Avisar a caja que pagaré en efectivo' : 'Enviar aviso de pago'}
          </button>
          {error && <div className="login-error" style={{ marginTop: 10 }}>{error}</div>}
        </>}
      </div>
    </div>}
  </div>
}

function DetailModal({ product, onAdd, onClose }: { product: MenuItem; onAdd: (p: MenuItem, note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState('')
  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-modal" onClick={(e) => e.stopPropagation()}>
      <button className="modal-close" onClick={onClose}>×</button>
      <img src={product.imageUrl || '/assets/chaufa.png'} alt={product.name} />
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
  const [tab, setTab] = useState<'menu' | 'orders' | 'pay' | 'review'>('menu')
  const [products, setProducts] = useState<MenuItem[]>([])
  const [menuCategories, setMenuCategories] = useState<Category[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedTable, setSelectedTable] = useState<string>('')
  const [tableToken, setTableToken] = useState<string>('')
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

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const tableId = params.get('tableId')
    const token = params.get('tableToken')
    if (tableId && token) {
      setSelectedTable(tableId)
      setTableToken(token)
    }
  }, [])

  useEffect(() => {
    const unsubP = subscribeAvailableProducts((items) => { setProducts(items); setLoading(false) }, setOrderError)
    const unsubC = subscribeCategories(setMenuCategories, setOrderError)
    const unsubT = subscribeTables((t) => setTables(t))
    const unsubO = subscribeClientOrders((o) => setOrders(o))
    return () => { unsubP(); unsubC(); unsubT(); unsubO() }
  }, [])

  const { user } = useAuth()
  const clientUid = user?.uid

  useEffect(() => {
    if (!clientUid) return
    return subscribeClientServiceRequests(clientUid, setMyRequests, setOrderError)
  }, [clientUid])

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0)
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0)
  // Los pedidos guardados no traen precios: se calculan desde la carta.
  const savedPriceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const orderTotal = (o: Order) => o.totalAmount > 0 ? o.totalAmount : o.items.reduce((s, i) => s + ((i.price || savedPriceMap.get(i.productId) || 0) * i.quantity), 0)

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
      await createOrder(selectedTable, tableToken, cart, orderNote.trim())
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
      await createServiceRequest(selectedTable, tableToken, attentionOption || 'Solicitud especial', attentionText.trim())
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
  const categoryLabel = (id: string) => menuCategories.find((category) => category.id === id)?.name ?? id
  const selectedTableNumber = tables.find((t) => t.id === selectedTable)?.number ?? '?'

  if (!selectedTable || !tableToken) {
    return <div className="client-bg"><div className="phone-app">
      <header className="client-header"><Logo /></header>
      <div className="client-page">
        <p className="eyebrow">ACCESO POR MESA</p>
        <h1>Escanea el QR de tu mesa</h1>
        <p className="page-intro">Para evitar pedidos en una mesa equivocada, el menú requiere el código QR colocado en la mesa. No selecciones otra mesa manualmente.</p>
        <div className="empty-requests"><div><Icon name="table" /></div><h3>Usa el QR del restaurante</h3><p>Abre la cámara de tu celular y escanea el código de esta mesa para empezar a pedir.</p></div>
      </div>
      <LogoutButton role={role} />
    </div></div>
  }

  return <div className="client-bg"><div className="phone-app">
    <header className="client-header"><Logo /><div className="client-table"><span>MESA</span><strong>{selectedTableNumber}</strong></div></header>
    <div className="welcome"><div><p>Buenas,</p><h1>¿Qué se te antoja hoy?</h1></div><button aria-label="Solicitar atención" onClick={() => { setAttention(true); setAttentionSent(false) }} className="icon-button attention-bell"><Icon name="bell" /><span>Atención</span></button></div>
    {orderError && <div style={{ padding: '0 19px 10px' }}><ErrorBanner message={orderError} onClose={() => setOrderError(null)} /></div>}
    {tab === 'menu' && <>
      <div className="client-search"><Icon name="search" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar en la carta…" /></div>
      <div className="food-tabs"><button className={activeCat === 'all' ? 'active' : ''} onClick={() => setActiveCat('all')}>Todo</button>{categories.map((c) => <button key={c} className={activeCat === c ? 'active' : ''} onClick={() => setActiveCat(c)}>{categoryLabel(c)}</button>)}</div>
      {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando menú…</p></div> :
      filteredProducts.length === 0 ? <div className="client-page"><p className="page-intro">No hay productos disponibles en este momento.</p></div> :
      <div className="client-products">{filteredProducts.map((d) => <article onClick={() => setDetail(d)} key={d.id}><img src={d.imageUrl || '/assets/chaufa.png'} alt={d.name} loading="lazy"/><h3>{d.name}</h3><p>{d.description}</p><div><strong>S/ {d.price.toFixed(2)}</strong><button onClick={(e) => { e.stopPropagation(); addToCart(d) }}><Icon name="plus" /></button></div></article>)}</div>}
    </>}
    {tab === 'orders' && <div className="client-page"><p className="eyebrow">MESA {selectedTableNumber}</p><h1>Mis pedidos</h1>
      {orders.length === 0 ? <div className="empty-requests"><div><Icon name="bag" /></div><h3>Aún no tienes pedidos</h3><p>Cuando envíes un pedido, podrás seguir su estado aquí.</p></div> :
      orders.map((o) => <div className="client-order-card" key={o.id} style={{ marginBottom: 10 }}><div><span>PEDIDO #{o.id.slice(-4)}</span><b>{ORDER_STATUS_INFO[o.status][0]}</b></div>
        <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0' }}>{o.items.map((item, i) => <li key={i} style={{ fontSize: 11, padding: '4px 0' }}><b>{item.quantity}×</b> {item.name}</li>)}</ul>
        <div className="order-total"><span>{o.items.reduce((s, i) => s + i.quantity, 0)} productos</span><strong>S/ {orderTotal(o).toFixed(2)}</strong></div>
      </div>)}
      {myRequests.filter((r) => r.status !== 'done').length > 0 && <>
        <h3 style={{ fontSize: 12, margin: '20px 0 8px' }}>Tus solicitudes de atención</h3>
        {myRequests.filter((r) => r.status !== 'done').map((r) => <div key={r.id} className="payment-history"><p><span><strong>{r.request}</strong><small>{r.status === 'pending' ? 'Pendiente de atención' : 'El mozo va en camino'}</small></span><Icon name={r.status === 'pending' ? 'clock' : 'check'} size={14} /></p></div>)}
      </>}
    </div>}
    {tab === 'pay' && <PayTab orders={orders} tables={tables} products={products} />}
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
    <nav className="client-nav"><button className={tab === 'menu' ? 'active' : ''} onClick={() => setTab('menu')}><Icon name="grid" /><span>Menú</span></button><button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}><Icon name="bag" /><span>Pedidos</span></button><button className={tab === 'pay' ? 'active' : ''} onClick={() => setTab('pay')}><Icon name="wallet" /><span>Pagos</span></button><button className={tab === 'review' ? 'active' : ''} onClick={() => setTab('review')}><Icon name="message" /><span>Opinión</span></button></nav>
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
  const { user, loading } = useAuth()

  if (firebaseInitError) return <ConfigErrorScreen message={firebaseInitError} />
  if (loading) return <LoadingScreen />
  if (!user || !user.role) return <LoginScreen />

  const role = user.role
  const panel = user.activePanel

  if (role === 'owner') {
    if (panel === 'kitchen') return <KitchenApp role={role} />
    if (panel === 'cashier') return <CashierApp role={role} />
    if (panel === 'waiter') return <WaiterApp role={role} />
    return <AdminApp role={role} />
  }

  if (role === 'kitchen') return <KitchenApp role={role} />
  if (role === 'cashier') return <CashierApp role={role} />
  if (role === 'waiter') return <WaiterApp role={role} />
  if (role === 'client') return <ClientApp role={role} />
  return <AdminApp role={role} />
}
