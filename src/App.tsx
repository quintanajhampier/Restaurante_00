import { useState, useEffect, useRef, useMemo } from 'react'
import { Icon } from './components/Icon'
import { LogoutButton } from './components/LogoutButton'
import { Logo, ErrorBanner, ORDER_STATUS_INFO } from './components/SharedUI'
import { useAuth } from './lib/auth'
import { firebaseInitError } from './lib/firebase'
import { LoginScreen } from './components/LoginScreen'
import { useFeed } from './lib/liveStore'
import { formatTableNumber } from './ClientApp'
import { Toast, useToast } from './components/Toast'
import { subscribeReportCycle, daysRemaining, CYCLE_WARN_DAYS, archiveCycleData, startNewCycle, type ReportCycle } from './lib/reportCycle'
import { subscribeCashCycle, cashDaysRemaining, CASH_CYCLE_WARN_DAYS, archivePaymentsBefore, startNewCashCycle, type CashCycle } from './lib/cashCycle'
import { generateCashPdf } from './lib/cashPdf'
import { subscribeReviewCycle, reviewDaysRemaining, REVIEW_CYCLE_WARN_DAYS, archiveReviewsBefore, startNewReviewCycle, type ReviewCycle } from './lib/reviewCycle'
import { downloadReviewsTxt, generateReviewsPdf } from './lib/reviewExports'
import { generateReportPdf } from './lib/reportPdf'
import { generateExpensePdf } from './lib/expensePdf'
import type { IconName, Role, MenuItem, Category, TableInfo, Order, ServiceRequest, Payment, Expense, Review, AttendanceRecord, Employee, ExpenseCategory, ReviewKind, TableCart } from './types'
import { MENU_CATEGORIES, REVIEW_KINDS } from './types'
import { ROLE_LABELS } from './types'
import {
  subscribeProducts, subscribeCategories,
  subscribeTables, subscribeOrders, subscribeServiceRequests,
  createProduct, updateProduct, deleteProduct, createCategory, deleteCategory,
  createTable, deleteTable, ensureTableToken,
  updateOrderStatus, updateServiceRequestStatus,
  subscribePayments, verifyPayment, registerCashPayment,
  subscribeExpenses, createExpense, deleteExpense,
  subscribeReviews, setReviewRead, deleteReview,
  subscribeEmployees, subscribeAttendance, updateEmployeeStatus,
  subscribeTableCarts, clearTableCart,
} from './lib/firestore'

const adminNav = [
  ['dashboard', 'Vista general', 'grid'], ['products', 'Productos', 'bag'],
  ['employees', 'Equipo y permisos', 'users'], ['reports', 'Ventas y reportes', 'chart'],
  ['reviews', 'Reseñas privadas', 'message'], ['tables', 'Mesas y QR', 'table'],
  ['expenses', 'Gastos e insumos', 'wallet'],
] as const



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

// Colector de suscripciones compartidas para no repetir código.
function useFeeds(keys: Parameters<typeof useFeed>[0][]) {
  const feeds = keys.map((k) => useFeed(k))
  const error = feeds.map((f) => f.error).find(Boolean) ?? null
  return { feeds, error }
}

function AdminDashboard() {
  // Todos los datos vienen de la fuente única (un onSnapshot por colección).
  const feeds = [
    useFeed('orders'),
    useFeed('payments'),
    useFeed('tables'),
    useFeed('serviceRequests'),
    useFeed('expenses'),
    useFeed('reviews'),
    useFeed('attendance'),
    useFeed('employees'),
    useFeed('products'),
  ]
  const [ordersF, paymentsF, tablesF, serviceReqsF, expensesF, reviewsF, attendanceF, employeesF, productsF] = feeds
  const loading = feeds.some((f) => f.loading)
  const listenerError = feeds.map((f) => f.error).find(Boolean) ?? null
  const orders = ordersF.data
  const payments = paymentsF.data
  const tables = tablesF.data
  const serviceReqs = serviceReqsF.data
  const expenses = expensesF.data
  const reviews = reviewsF.data
  const attendance = attendanceF.data
  const employees = employeesF.data
  const products = productsF.data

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

  // Solo actividad de HOY (desde las 00:00 locales), en tiempo real.
  const activity = orders.filter((o) => o.createdAt >= startOfToday()).map((o) => {
    const table = tables.find((t) => t.id === o.tableId)
    const mins = Math.max(1, Math.round((Date.now() - o.createdAt) / 60000))
    return [`#${o.id.slice(-4)}`, `Mesa ${table?.number ?? '?'}`, ORDER_STATUS_INFO[o.status][0], ORDER_STATUS_INFO[o.status][1], `${mins} min`]
  })

  const priceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const topProducts = useMemo(() => {
    const productById = new Map(products.map((p) => [p.id, p]))
    const sales = new Map<string, { name: string; units: number; total: number; image: string }>()
    for (const o of orders.filter((o) => ['delivered', 'paid'].includes(o.status))) {
      for (const item of o.items) {
        const entry = sales.get(item.productId) ?? { name: item.name, units: 0, total: 0, image: (productById.get(item.productId) ?? products.find((p) => p.name === item.name))?.imageUrl || '/assets/chaufa.png' }
        entry.units += item.quantity
        entry.total += (priceMap.get(item.productId) ?? 0) * item.quantity
        sales.set(item.productId, entry)
      }
    }
    return [...sales.values()].sort((a, b) => b.units - a.units).slice(0, 3)
  }, [orders, priceMap, products])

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
    <ErrorBanner message={listenerError} onClose={() => {}} />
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
        {activity.length === 0 ? <div className="empty-state"><p>Sin pedidos hoy todavía.</p></div> :
        <div style={{ maxHeight: 320, overflowY: 'auto' }}>
          {activity.map((a) => <div className="activity-row" key={a[0]}><div className={`status-dot ${a[3]}`}/><div><strong>{a[0]} · {a[1]}</strong><span>{a[2]}</span></div><time>{a[4]}</time></div>)}
        </div>}
      </article>
      <article className="panel top-products">
        <div className="panel-head"><div><p className="eyebrow">MENÚ</p><h2>Más vendidos</h2></div></div>
        {topProducts.length === 0 ? <div className="empty-state"><p>Aún no hay ventas registradas.</p></div> :
        topProducts.map((d, i) => <div className="product-rank" key={d.name}><b>0{i+1}</b><img src={d.image} alt={d.name}/><div><strong>{d.name}</strong><span>{d.units} unidades</span></div><em>{fmtMoney(d.total)}</em></div>)}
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
  const { data: products, loading, error } = useFeed('products')
  const { data: categories } = useFeed('categories')
  const [search, setSearch] = useState('')
  const [activeCat, setActiveCat] = useState('all')
  const [editing, setEditing] = useState<MenuItem | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null)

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
    <ErrorBanner message={error} onClose={() => {}} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando productos…</p></div> :
    <div className="table-card">
      <div className="data-row data-head"><span>PRODUCTO</span><span>CATEGORÍA</span><span>PRECIO</span><span>DISPONIBILIDAD</span><span></span><span></span></div>
      {filtered.length === 0 ? <div className="empty-state"><p>No hay productos para mostrar.</p></div> :
      filtered.map((p) => <div className="data-row" key={p.id}>
        <span className="product-cell"><img src={p.imageUrl || '/assets/chaufa.png'}/><span><strong>{p.name}</strong><small>{p.description}</small>{(p.isBestseller || p.isOnSale) && <span className="admin-product-badges">{p.isBestseller && <em className="badge-bestseller">Más pedido</em>}{p.isOnSale && <em className="badge-sale">En oferta</em>}</span>}</span></span>
        <span>{categories.find((c) => c.id === p.category)?.name || 'Sin categoría'}</span>
        <strong>S/ {p.price.toFixed(2)}</strong>
        <span><i className={`toggle ${p.isAvailable ? 'on' : ''}`} /> {p.isAvailable ? 'Disponible' : 'Agotado'}</span>
        <span></span>
        <div className="row-actions">
          <button className="icon-button" onClick={() => { setEditing(p); setShowForm(true) }}><Icon name="edit" size={14}/></button>
          <button className="icon-button" onClick={() => setDeleteTarget(p)}><Icon name="trash" size={14}/></button>
        </div>
      </div>)}
    </div>}
    {showForm && <ProductForm product={editing} categories={categories} onClose={() => setShowForm(false)} />}
    {deleteTarget && <DeleteProductModal product={deleteTarget} onClose={() => setDeleteTarget(null)} />}
  </div>
}

function DeleteProductModal({ product, onClose }: { product: MenuItem; onClose: () => void }) {
  const [deleting, setDeleting] = useState(false)
  const handleDelete = async () => {
    setDeleting(true)
    try {
      await deleteProduct(product.id)
      onClose()
    } finally {
      setDeleting(false)
    }
  }
  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" style={{ maxWidth: 380 }} onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Eliminar producto</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        <p style={{ fontSize: 12, lineHeight: 1.5, margin: 0 }}>¿Deseas eliminar este producto?<br/>
          <strong>{product.name}</strong>
        </p>
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" style={{ background: '#c0392b' }} disabled={deleting} onClick={handleDelete}>{deleting ? 'Eliminando…' : 'Eliminar'}</button>
      </div>
    </div>
  </div>
}

function ProductForm({ product, categories, onClose }: { product: MenuItem | null; categories: Category[]; onClose: () => void }) {
  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [price, setPrice] = useState(product?.price ?? 0)
  // Categorías fijas del menú (siempre presentes) + las que el admin
  // haya creado. Nunca queda vacía: el producto siempre guarda en una.
  const allCategories: Category[] = [
    ...MENU_CATEGORIES.map((c, i) => ({ id: c.id, name: c.name, order: i })),
    ...categories.filter((c) => !MENU_CATEGORIES.some((m) => m.id === c.id)),
  ]
  const [category, setCategory] = useState(product?.category ?? (allCategories[0]?.id ?? ''))
  const [isAvailable, setIsAvailable] = useState(product?.isAvailable ?? true)
  const [isBestseller, setIsBestseller] = useState(product?.isBestseller ?? false)
  const [isOnSale, setIsOnSale] = useState(product?.isOnSale ?? false)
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
      const data = { name: name.trim(), description: description.trim(), price, category, imageUrl, imagePublicId, isAvailable, isBestseller, isOnSale }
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
          <label className="form-field"><span>Categoría *</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {allCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              {allCategories.length === 0 && <option value="">Sin categorías</option>}
            </select>
          </label>
        </div>
        <label className="form-field"><span>Destacados (opcional)</span>
          <div className="promo-toggles">
            <button type="button" className="toggle-button" onClick={() => setIsBestseller(!isBestseller)}>
              <i className={`toggle ${isBestseller ? 'on' : ''}`} /> Más pedido
            </button>
            <button type="button" className="toggle-button" onClick={() => setIsOnSale(!isOnSale)}>
              <i className={`toggle ${isOnSale ? 'on' : ''}`} /> En oferta
            </button>
          </div>
        </label>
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
  const { data: tables, loading } = useFeed('tables')
  const { data: orders } = useFeed('orders')
  const [showForm, setShowForm] = useState(false)
  const [newNumber, setNewNumber] = useState('')
  const [newSeats, setNewSeats] = useState(4)
  const [qrTable, setQrTable] = useState<TableInfo | null>(null)
  const { message: toastMsg, showToast } = useToast()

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

  // Mesas creadas antes de los enlaces QR no tienen token: se genera
  // uno en cuanto se abre esta vista.
  useEffect(() => {
    for (const t of tables) {
      if (!t.token) void ensureTableToken(t.id, t.token)
    }
  }, [tables])

  // Enlace de mesa: prioriza la URL pública configurada (VITE_PUBLIC_APP_URL)
  // y cae al dominio de Vercel si no está. Incluye el parámetro de mesa
  // (?mesa=<token>) para que el QR abra la carta de esa mesa.
  const tableLink = (t: TableInfo): string => {
    const baseUrl = import.meta.env.VITE_PUBLIC_APP_URL?.replace(/\/+$/, '') || 'https://restaurante-00-bdni.vercel.app'
    return `${baseUrl}/mesa?mesa=${t.token}`
  }

  const copyLink = async (t: TableInfo) => {
    try {
      await navigator.clipboard.writeText(tableLink(t))
      showToast(`Enlace de la mesa ${formatTableNumber(t.number)} copiado.`)
    } catch {
      showToast(tableLink(t))
    }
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
      <strong>{formatTableNumber(t.number)}</strong>
      <span className={`status-badge ${effectiveStatus(t)}`}><i/>{statusLabels[effectiveStatus(t)]}</span>
      <div className="table-meta"><span>Asientos <b>{t.seats}</b></span></div>
      <div className="table-qr-actions" style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <button className="secondary" style={{ flex: 1, padding: '6px 8px', fontSize: 10, borderRadius: 7, border: '1px solid #dbdad1', background: '#fff' }} onClick={() => setQrTable(t)}>
          <Icon name="grid" size={12}/> Ver QR
        </button>
        <button className="secondary" style={{ flex: 1, padding: '6px 8px', fontSize: 10, borderRadius: 7, border: '1px solid #dbdad1', background: '#fff' }} onClick={() => void copyLink(t)}>
          <Icon name="arrow" size={12}/> Copiar enlace
        </button>
      </div>
    </article>)}</div>}
    {qrTable && <QrModal table={qrTable} link={tableLink(qrTable)} onClose={() => setQrTable(null)} />}
    <Toast message={toastMsg} />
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

// Modal de QR: muestra el código real para imprimir y el enlace
// directo de la mesa (ej. https://…/mesa?mesa=<token>).
function QrModal({ table, link, onClose }: { table: TableInfo; link: string; onClose: () => void }) {
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { message: toastMsg, showToast } = useToast()

  useEffect(() => {
    let active = true
    import('qrcode').then(({ toDataURL }) => toDataURL(link, { width: 320, margin: 2 }))
      .then((url) => { if (active) setQrDataUrl(url) })
      .catch(() => { if (active) setError('No se pudo generar el código QR.') })
    return () => { active = false }
  }, [link])

  const downloadQr = () => {
    if (!qrDataUrl) return
    const a = document.createElement('a')
    a.href = qrDataUrl
    a.download = `qr-mesa-${table.number}.png`
    a.click()
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" style={{ maxWidth: 360 }} onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Mesa {formatTableNumber(table.number)}</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body" style={{ alignItems: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {error ? <div className="login-error">{error}</div> :
          qrDataUrl ? <img src={qrDataUrl} alt={`QR de la mesa ${table.number}`} style={{ width: 220, height: 220, borderRadius: 12, border: '1px solid #e5e4dc' }}/> :
          <div className="login-loading"><div className="login-spinner"/><p>Generando QR…</p></div>}
        <p style={{ fontSize: 11, color: '#666', textAlign: 'center', wordBreak: 'break-all' }}>{link}</p>
        <p style={{ fontSize: 10, color: '#888', textAlign: 'center', margin: 0 }}>Quien escanee este código entra directo a la carta de la mesa {table.number}, sin inicio de sesión adicional.</p>
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => showToast('Enlace copiado.'))}>Copiar enlace</button>
        <button className="primary" onClick={downloadQr} disabled={!qrDataUrl}>Descargar QR</button>
      </div>
    </div>
    <Toast message={toastMsg} />
  </div>
}

// ==================================================================
// MÓDULOS ADMINISTRATIVOS REALES
// ==================================================================

const RANGE_LABELS: Record<'day' | 'week' | 'month', string> = {
  day: 'Hoy', week: 'Esta semana', month: 'Este mes',
}

function ExpensesView() {
  const { data: expenses, loading, error } = useFeed('expenses')
  const [showForm, setShowForm] = useState(false)
  const [range, setRange] = useState<'day' | 'week' | 'month'>('month')
  const [viewing, setViewing] = useState<Expense | null>(null)
  const [deleting, setDeleting] = useState<Expense | null>(null)

  const from = range === 'day' ? startOfToday() : range === 'week' ? startOfWeek() : startOfMonth()
  const inRange = expenses.filter((e) => e.createdAt >= from)
  const total = inRange.reduce((s, e) => s + e.total, 0)

  const downloadPdf = () => {
    generateExpensePdf({
      rangeLabel: RANGE_LABELS[range],
      totalLabel: 'Gastos del período',
      total: fmtMoney(total),
      expenses: [...inRange].sort((a, b) => b.createdAt - a.createdAt).map((e) => ({
        date: e.date,
        item: e.ingredient || e.description || '—',
        supplier: e.supplier || '—',
        quantity: e.quantity || '—',
        total: fmtMoney(e.total),
      })),
    })
  }

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        {(['day', 'week', 'month'] as const).map((r) => <button key={r} className={`filter-button ${range === r ? 'active' : ''}`} style={range === r ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setRange(r)}>
          {RANGE_LABELS[r]}
        </button>)}
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="secondary" onClick={downloadPdf}><Icon name="download"/> Descargar PDF</button>
        <button className="primary" onClick={() => setShowForm(true)}><Icon name="plus"/> Nuevo registro</button>
      </div>
    </div>
    <div className="report-strip" style={{ marginBottom: 14 }}>
      <div><span>{`GASTOS · ${RANGE_LABELS[range].toUpperCase()}`}</span><strong style={{ color: '#b44f35' }}>{fmtMoney(total)}</strong></div>
      <div><span>REGISTROS</span><strong>{inRange.length}</strong></div>
    </div>
    <ErrorBanner message={error} onClose={() => {}} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando gastos…</p></div> :
    <div className="table-card">
      <div className="data-row data-head" style={{ gridTemplateColumns: '1fr 1.4fr 1fr .8fr .8fr 80px' }}><span>FECHA</span><span>INGREDIENTE / INSUMO</span><span>PROVEEDOR</span><span>CANTIDAD</span><span>TOTAL</span><span></span></div>
      {inRange.length === 0 ? <div className="empty-state"><p>No hay gastos en este período. Usa "Nuevo registro" para agregar el primero.</p></div> :
      inRange.map((e) => <div className="data-row" key={e.id} style={{ gridTemplateColumns: '1fr 1.4fr 1fr .8fr .8fr 80px' }}>
        <span>{e.date}</span>
        <span className="product-cell"><span><strong className="cell-truncate">{e.ingredient}</strong><small className="cell-truncate">{e.description}</small></span></span>
        <span className="cell-truncate">{e.supplier}</span>
        <span>{e.quantity}</span>
        <strong>{fmtMoney(e.total)}</strong>
        <div className="row-actions">
          <button className="icon-button" title="Ver" onClick={() => setViewing(e)}><Icon name="search" size={14}/></button>
          <button className="icon-button" title="Eliminar" onClick={() => setDeleting(e)}><Icon name="trash" size={14}/></button>
        </div>
      </div>)}
    </div>}
    {showForm && <ExpenseForm onClose={() => setShowForm(false)} />}
    {viewing && <ExpenseDetailModal expense={viewing} onClose={() => setViewing(null)} />}
    {deleting && <ConfirmDeleteModal expense={deleting} onClose={() => setDeleting(null)} />}
  </div>
}

function ExpenseDetailModal({ expense, onClose }: { expense: Expense; onClose: () => void }) {
  const rows: [string, string][] = [
    ['Fecha de compra', expense.date],
    ['Categoría', expense.category],
    ['Ingrediente / insumo', expense.ingredient || '—'],
    ['Descripción', expense.description || '—'],
    ['Proveedor', expense.supplier || '—'],
    ['Cantidad', expense.quantity || '—'],
    ['Costo unitario', expense.unitCost ? fmtMoney(expense.unitCost) : '—'],
  ]
  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Detalle del gasto</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        {rows.map(([label, value]) => <div key={label} className="expense-detail-row">
          <span>{label}</span><strong>{value}</strong>
        </div>)}
        <div className="expense-detail-row"><span>Total</span><strong style={{ color: '#b44f35' }}>{fmtMoney(expense.total)}</strong></div>
        {expense.photoUrl && <>
          <label className="form-field"><span>Foto de la lista de compras / boleta</span>
            <img src={expense.photoUrl} alt="Boleta del gasto" style={{ width: '100%', borderRadius: 12, border: '1px solid #e0dfd7' }}/>
          </label>
        </>}
      </div>
      <div className="form-modal-foot">
        <button className="primary" onClick={onClose}>Cerrar</button>
      </div>
    </div>
  </div>
}

function ConfirmDeleteModal({ expense, onClose }: { expense: Expense; onClose: () => void }) {
  const [deleting, setDeleting] = useState(false)
  const handleDelete = async () => {
    setDeleting(true)
    try {
      await deleteExpense(expense.id)
      onClose()
    } finally {
      setDeleting(false)
    }
  }
  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" style={{ maxWidth: 380 }} onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Eliminar gasto</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        <p style={{ fontSize: 12, lineHeight: 1.5, margin: 0 }}>¿Estás seguro de eliminar este gasto?<br/>
          <strong>{expense.ingredient || expense.description || 'Registro'} · {fmtMoney(expense.total)}</strong>
        </p>
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" style={{ background: '#b44f35' }} disabled={deleting} onClick={handleDelete}>{deleting ? 'Eliminando…' : 'Eliminar'}</button>
      </div>
    </div>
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
  const [totalEdited, setTotalEdited] = useState(false)
  const [category, setCategory] = useState<ExpenseCategory>('ingredientes')
  const [photoUrl, setPhotoUrl] = useState('')
  const [photoPublicId, setPhotoPublicId] = useState('')
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Extracts the numeric value from free-text input: "25 kg" -> 25,
  // "S/ 12.50" -> 12.5, "5 UND" -> 5.
  const parseQuantityNumber = (raw: string): number => {
    const match = raw.replace(',', '.').match(/\d+(?:\.\d+)?/)
    return match ? parseFloat(match[0]) : 0
  }

  const quantityNumber = parseQuantityNumber(quantity)
  const autoTotal = quantityNumber * (unitCost || 0)

  // Total recalculado en vivo; solo se congela si el usuario lo edita
  // a mano (una nueva cantidad o costo lo vuelve a recalcular).
  useEffect(() => {
    if (!totalEdited) setTotal(autoTotal)
  }, [autoTotal, totalEdited])

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const { uploadExpenseImage } = await import('./lib/storage')
      const result = await uploadExpenseImage(file)
      setPhotoUrl(result.url)
      setPhotoPublicId(result.publicId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al subir la foto.')
    } finally {
      setUploading(false)
    }
  }

  const handleSave = async () => {
    setError(null)
    // Con foto adjunta, el gasto se guarda como boleta: los demás
    // campos son opcionales. Sin foto, el ingrediente y el total
    // siguen siendo obligatorios.
    if (!photoUrl) {
      if (!ingredient.trim()) { setError('El ingrediente o insumo es obligatorio (o adjunta la foto de la boleta).'); return }
      if (total <= 0) { setError('El total debe ser mayor a cero.'); return }
    }
    setSaving(true)
    try {
      await createExpense({ date, description: description.trim(), supplier: supplier.trim(), ingredient: ingredient.trim(), quantity: quantity.trim(), unitCost, total, category, photoUrl, photoPublicId })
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
        <label className="form-field"><span>Ingrediente o insumo {photoUrl && <em style={{ fontStyle: 'normal', fontWeight: 400, color: '#999' }}>(opcional con foto)</em>}</span><input value={ingredient} onChange={(e) => setIngredient(e.target.value)} placeholder="Ej. Arroz superior"/></label>
        <label className="form-field"><span>Descripción (opcional)</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Detalle de la compra…"/></label>
        <div className="form-row">
          <label className="form-field"><span>Proveedor</span><input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Ej. Mercado Central"/></label>
          <label className="form-field"><span>Cantidad</span><input value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Ej. 25 kg"/></label>
        </div>
        <div className="form-row">
          <label className="form-field"><span>Costo unitario (S/)</span><input type="number" step="0.01" min="0" value={unitCost} onChange={(e) => setUnitCost(parseFloat(e.target.value) || 0)}/></label>
          <label className="form-field"><span>Total (S/) — calculado automáticamente</span>
            <input type="number" step="0.01" min="0" value={total} onChange={(e) => { setTotalEdited(true); setTotal(parseFloat(e.target.value) || 0) }}/>
          </label>
        </div>
        {quantityNumber > 0 && unitCost > 0 && !totalEdited && <p style={{ fontSize: 10, color: '#5f8b53', margin: 0 }}>{quantityNumber} × {fmtMoney(unitCost)} = {fmtMoney(autoTotal)}</p>}
        <label className="form-field"><span>Foto de la lista de compras / boleta (opcional)</span>
          <div className="image-upload-area">
            {photoUrl && <img src={photoUrl} className="image-preview" />}
            <input ref={fileRef} type="file" accept="image/jpeg,image/jpg,image/png,image/webp" onChange={handlePhotoUpload} style={{ display: 'none' }} />
            <button type="button" className="secondary" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? 'Subiendo…' : photoUrl ? 'Cambiar foto' : 'Subir o tomar foto (JPG, PNG, WebP · máx. 5 MB)'}
            </button>
          </div>
        </label>
        {photoUrl && <p style={{ fontSize: 10, color: '#5f8b53', margin: 0 }}>Foto adjunta: puedes guardar solo con la boleta; los demás campos quedan opcionales.</p>}
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving || uploading}>{saving ? 'Guardando…' : 'Guardar gasto'}</button>
      </div>
    </div>
  </div>
}

function EmployeesView() {
  const [employees, setEmployees] = useState<Employee[]>([])
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const { user } = useAuth()

  useEffect(() => {
    const unsubE = subscribeEmployees((items) => { setEmployees(items); setLoading(false) }, (msg) => { setError(msg); setLoading(false) })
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
  </div>
}

const RANGE_PERIODS: Record<'day' | 'week' | 'month', string> = {
  day: 'Reporte de hoy',
  week: 'Reporte de esta semana',
  month: 'Reporte del mes actual',
}

function ReportsView() {
  const [payments, setPayments] = useState<Payment[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [products, setProducts] = useState<MenuItem[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [range, setRange] = useState<'day' | 'week' | 'month'>('day')
  const [cycle, setCycle] = useState<ReportCycle | null>(null)
  const [archiving, setArchiving] = useState(false)

  useEffect(() => {
    const unsubP = subscribePayments((items) => { setPayments(items); setLoading(false) }, (msg) => { setError(msg); setLoading(false) })
    const unsubO = subscribeOrders(setOrders, setError)
    const unsubE = subscribeExpenses(setExpenses, setError)
    const unsubPr = subscribeProducts(setProducts, setError)
    const unsubT = subscribeTables(setTables, setError)
    const unsubC = subscribeReportCycle(setCycle)
    return () => { unsubP(); unsubO(); unsubE(); unsubPr(); unsubT(); unsubC() }
  }, [])

  // Todas las colecciones se cargan completas (sin límite ni truncado):
  // el filtro de período se aplica en memoria, así "Este mes" muestra
  // TODAS las ventas pagadas desde el día 1 hasta hoy.
  const from = range === 'day' ? startOfToday() : range === 'week' ? startOfWeek() : startOfMonth()
  const inRange = payments.filter((p) => p.status === 'paid' && p.createdAt >= from)
  const sales = inRange.reduce((s, p) => s + p.amount, 0)
  const ordersInRange = orders.filter((o) => o.createdAt >= from)
  const paidOrders = ordersInRange.filter((o) => o.status === 'paid').length
  const expensesInRange = expenses.filter((e) => e.createdAt >= from).reduce((s, e) => s + e.total, 0)
  const netProfit = sales - expensesInRange

  const priceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const topProducts = useMemo(() => {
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

  // Detalle de ventas del período: cada pago cobrado, con mesa,
  // cantidad de productos y total, del más reciente al más antiguo.
  const salesDetail = useMemo(() => {
    const orderById = new Map(orders.map((o) => [o.id, o]))
    return inRange.map((p) => {
      const o = orderById.get(p.orderId)
      const table = o?.tableId ? tables.find((t) => t.id === o.tableId) : undefined
      const qty = o?.items.reduce((s, i) => s + i.quantity, 0) ?? 0
      return {
        id: p.id,
        createdAt: p.createdAt,
        date: new Date(p.createdAt).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        table: table ? `Mesa ${table.number}` : '—',
        quantity: qty,
        total: p.amount,
      }
    }).sort((a, b) => b.createdAt - a.createdAt)
  }, [inRange, orders, tables])

  const totalsForPdf = [
    { label: 'Ventas cobradas', value: fmtMoney(sales) },
    { label: 'Pagos verificados', value: String(inRange.length) },
    { label: 'Pedidos', value: `${paidOrders} pagados` },
    { label: 'Gastos del período', value: fmtMoney(expensesInRange) },
    { label: 'Utilidad neta', value: fmtMoney(netProfit) },
  ]

  const downloadPdf = () => {
    generateReportPdf({
      rangeLabel: RANGE_LABELS[range],
      periodLabel: RANGE_PERIODS[range],
      totals: totalsForPdf,
      topProducts: topProducts.map((d) => ({ name: d.name, units: d.units, total: fmtMoney(d.total) })),
      sales: salesDetail.map((s) => ({ date: s.date, table: s.table, quantity: s.quantity, total: fmtMoney(s.total) })),
    })
  }

  // Ciclo de 50 días: contador e inicio automático del ciclo nuevo
  // con archivado de lo anterior cuando se cumplen los 50 días.
  const remaining = daysRemaining(cycle)
  const cycleExpired = cycle !== null && remaining === 0
  useEffect(() => {
    if (!cycleExpired || archiving) return
    let cancelled = false
    setArchiving(true)
    const cycleStart = cycle!.startedAt
    void (async () => {
      try {
        await archiveCycleData(cycleStart)
      } catch (err) {
        console.error('[report_cycles] archivo del ciclo anterior falló:', err)
      } finally {
        if (!cancelled) await startNewCycle().catch(() => {})
        if (!cancelled) setArchiving(false)
      }
    })()
    return () => { cancelled = true }
  }, [cycleExpired, archiving, cycle])

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        {(['day', 'week', 'month'] as const).map((r) => <button key={r} className={`filter-button ${range === r ? 'active' : ''}`} style={range === r ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setRange(r)}>
          {RANGE_LABELS[r]}
        </button>)}
      </div>
      <button className="primary" onClick={downloadPdf}><Icon name="download"/> Descargar PDF</button>
    </div>
    {remaining <= CYCLE_WARN_DAYS && <div className="cycle-banner">
      <div>
        <strong>Aviso:</strong> Los reportes de venta se eliminarán automáticamente en {remaining} días. Descarga tu reporte en PDF antes del reinicio.
      </div>
      <button className="cycle-banner-button" onClick={downloadPdf}><Icon name="download" size={14}/> Descargar PDF</button>
    </div>}
    <div className="cycle-indicator">
      <Icon name="clock" size={12}/> Ciclo de reportes: {remaining} días para el reinicio automático
    </div>
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando reportes…</p></div> :
    <>
    {archiving && <div className="cycle-indicator" style={{ color: '#b44f35' }}>Reiniciando ciclo de reportes…</div>}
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
    <div className="panel" style={{ padding: 19 }}>
      <div className="panel-head"><div><p className="eyebrow">PERÍODO</p><h2>Detalle de ventas del período</h2></div><span className="live"><i/> {salesDetail.length} {salesDetail.length === 1 ? 'venta' : 'ventas'}</span></div>
      {salesDetail.length === 0 ? <div className="empty-state"><p>No hay ventas pagadas en este período.</p></div> :
      <div className="table-card">
        <div className="data-row data-head" style={{ gridTemplateColumns: '1.4fr 1fr 1fr .9fr' }}><span>FECHA Y HORA</span><span>MESA</span><span>CANTIDAD DE PRODUCTOS</span><span>TOTAL</span></div>
        {salesDetail.map((s) => <div className="data-row" key={s.id} style={{ gridTemplateColumns: '1.4fr 1fr 1fr .9fr' }}>
          <span>{s.date}</span>
          <span>{s.table}</span>
          <span>{s.quantity}</span>
          <strong>{fmtMoney(s.total)}</strong>
        </div>)}
      </div>}
    </div>
    </>}
  </div>
}

function ReviewDetailModal({ review, onClose, onToggleRead }: {
  review: Review
  onClose: () => void
  onToggleRead: (id: string, isRead: boolean) => void
}) {
  const kindLabel = new Map<string, string>(REVIEW_KINDS.map((k) => [k.id, k.name]))
  return <div className="review-modal-backdrop" onClick={onClose}>
    <div className="review-modal" onClick={(e) => e.stopPropagation()}>
      <div className="review-modal-head">
        <div>
          <p className="eyebrow">RESEÑA PRIVADA</p>
          <h2>{kindLabel.get(review.kind) ?? review.kind}</h2>
        </div>
        <button className="icon-button" onClick={onClose}><Icon name="close" size={14} /></button>
      </div>
      <div className="review-modal-meta">
        <div><span>MESA</span><strong>{review.tableNumber || '—'}</strong></div>
        <div><span>PUNTUACIÓN</span><strong className="review-stars">{'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}</strong></div>
        <div><span>FECHA</span><strong>{new Date(review.createdAt).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</strong></div>
        <div><span>ESTADO INTERNO</span><strong>{review.status === 'resuelto' ? 'Resuelto' : review.status === 'en_revision' ? 'En revisión' : 'Pendiente'}</strong></div>
      </div>
      <p className="review-modal-message">"{review.message}"</p>
      <div className="review-modal-actions">
        <button className="primary" onClick={() => { onToggleRead(review.id, !review.isRead); onClose() }}>
          {review.isRead ? 'Marcar como no leído' : 'Marcar como leído'}
        </button>
        <button className="ghost" onClick={onClose}>Cerrar</button>
      </div>
    </div>
  </div>
}

function ReviewsView() {
  const [reviews, setReviews] = useState<Review[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | ReviewKind>('all')
  const [viewing, setViewing] = useState<Review | null>(null)
  const [deleting, setDeleting] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [cycle, setCycle] = useState<ReviewCycle | null>(null)
  const [archiving, setArchiving] = useState(false)

  useEffect(() => subscribeReviews((items) => { setReviews(items); setLoading(false) }, (msg) => { setError(msg); setLoading(false) }), [])
  useEffect(() => subscribeReviewCycle(setCycle, setError), [])

  const kindLabel = new Map<string, string>(REVIEW_KINDS.map((k) => [k.id, k.name]))
  const filtered = filter === 'all' ? reviews : reviews.filter((r) => r.kind === filter)
  const unreadCount = filtered.filter((r) => !r.isRead).length

  // Agrupar por fecha (más recientes arriba ya viene del orden del listener)
  const grouped = useMemo(() => {
    const groups = new Map<string, Review[]>()
    for (const r of filtered) {
      const key = new Date(r.createdAt).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric' })
      const list = groups.get(key) ?? []
      list.push(r)
      groups.set(key, list)
    }
    return [...groups.entries()]
  }, [filtered])

  const handleToggleRead = async (id: string, isRead: boolean) => {
    setReviews((prev) => prev.map((r) => r.id === id ? { ...r, isRead } : r))
    try {
      await setReviewRead(id, isRead)
    } catch (err) {
      console.error('[reviews] marcar leído falló:', err)
      setReviews((prev) => prev.map((r) => r.id === id ? { ...r, isRead: !isRead } : r))
      setError('No se pudo actualizar el estado de lectura de la reseña.')
    }
  }

  const handleDelete = async () => {
    if (!deleting) return
    setBusy(true)
    try {
      await deleteReview(deleting.id)
      setReviews((prev) => prev.filter((r) => r.id !== deleting.id))
      setDeleting(null)
    } catch (err) {
      console.error('[reviews] eliminar falló:', err)
      setError('No se pudo eliminar la reseña. Revisa tu conexión e inténtalo de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  // Ciclo de 30 días: al cumplirse, archiva las reseñas del ciclo
  // anterior e inicia el nuevo ciclo.
  const remaining = reviewDaysRemaining(cycle)
  const cycleExpired = cycle !== null && remaining === 0
  useEffect(() => {
    if (!cycleExpired || archiving) return
    let cancelled = false
    setArchiving(true)
    const cycleStart = cycle!.startedAt
    void (async () => {
      try {
        await archiveReviewsBefore(cycleStart)
      } catch (err) {
        console.error('[review_cycles] archivo del ciclo anterior falló:', err)
      } finally {
        if (!cancelled) await startNewReviewCycle().catch(() => {})
        if (!cancelled) setArchiving(false)
      }
    })()
    return () => { cancelled = true }
  }, [cycleExpired, archiving, cycle])

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <button className={`filter-button ${filter === 'all' ? 'active' : ''}`} style={filter === 'all' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('all')}>Todas <b>{reviews.length}</b></button>
        {REVIEW_KINDS.map((k) => <button key={k.id} className={`filter-button ${filter === k.id ? 'active' : ''}`} style={filter === k.id ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter(k.id)}>{k.name} <b>{reviews.filter((r) => r.kind === k.id).length}</b></button>)}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="primary" onClick={() => downloadReviewsTxt(filtered)}><Icon name="download" size={14} /> Descargar comentarios</button>
        <button className="primary" onClick={() => generateReviewsPdf(filtered)}><Icon name="download" size={14} /> Descargar PDF</button>
      </div>
    </div>
    {remaining <= REVIEW_CYCLE_WARN_DAYS && <div className="cycle-banner">
      <div>
        <strong>Aviso:</strong> Las reseñas de este ciclo se eliminarán automáticamente en {remaining} día{remaining === 1 ? '' : 's'}. Descarga los comentarios antes del reinicio.
      </div>
      <button className="cycle-banner-button" onClick={() => downloadReviewsTxt(reviews)}><Icon name="download" size={14} /> Descargar antes de borrar</button>
    </div>}
    <div className="cycle-indicator">
      <Icon name="clock" size={12} /> Ciclo de reseñas: {remaining} día{remaining === 1 ? '' : 's'} para el borrado automático · {unreadCount} sin leer
    </div>
    <ErrorBanner message={error} onClose={() => setError(null)} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando reseñas…</p></div> :
    filtered.length === 0 ? <div className="empty-state"><p>No hay reseñas {filter === 'all' ? '' : 'de este tipo'}. Las que envíen los clientes aparecerán aquí en tiempo real.</p></div> :
    <div className="table-card">
      <div className="data-row data-head" style={{ gridTemplateColumns: '1.2fr .6fr 2.2fr .7fr .5fr' }}><span>TIPO</span><span>MESA</span><span>MENSAJE</span><span>ESTADO</span><span></span></div>
      {grouped.map(([dateKey, items]) => <div key={dateKey}>
        <div className="review-date-head">{dateKey}</div>
        {items.map((r) => <div className="data-row" key={r.id} style={{ gridTemplateColumns: '1.2fr .6fr 2.2fr .7fr .5fr', opacity: r.isRead ? 1 : 1 }}>
          <span className="product-cell"><span><strong>{kindLabel.get(r.kind) ?? r.kind}</strong><small className="review-stars">{'★'.repeat(r.rating)}</small></span></span>
          <span style={{ fontSize: 14, lineHeight: 1.5 }}>{r.tableNumber || '—'}</span>
          <span style={{ fontSize: 14, lineHeight: 1.5, whiteSpace: 'normal' }}>"{r.message}"</span>
          <span>
            {!r.isRead
              ? <span className="status-badge new" style={{ cursor: 'pointer' }} onClick={() => handleToggleRead(r.id, true)}><i />No leído</span>
              : <span className="status-badge delivered" style={{ cursor: 'pointer' }} onClick={() => handleToggleRead(r.id, false)}>Leído</span>}
          </span>
          <div className="row-actions">
            <button className="icon-button" title="Ver" onClick={() => setViewing(r)}><Icon name="search" size={14} /></button>
            <button className="icon-button" title="Eliminar" onClick={() => setDeleting(r)}><Icon name="trash" size={14} /></button>
          </div>
        </div>)}
      </div>)}
    </div>}
    {viewing && <ReviewDetailModal review={viewing} onClose={() => setViewing(null)} onToggleRead={handleToggleRead} />}
    {deleting && <div className="review-modal-backdrop" onClick={() => !busy && setDeleting(null)}>
      <div className="review-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="review-modal-head">
          <div><p className="eyebrow">CONFIRMACIÓN</p><h2>¿Estás seguro de eliminar esta reseña?</h2></div>
        </div>
        <p className="review-modal-message">Esta acción no se puede deshacer. La reseña de la mesa {deleting.tableNumber || '—'} se borrará permanentemente.</p>
        <div className="review-modal-actions">
          <button className="ghost" onClick={() => setDeleting(null)}>Cancelar</button>
          <button className="primary danger" disabled={busy} onClick={handleDelete}>{busy ? 'Eliminando…' : 'Eliminar'}</button>
        </div>
      </div>
    </div>}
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
      <div className="sidebar-bottom"><div className="help-card"><strong>Centro de ayuda</strong><span>¿Necesitas asistencia?</span><button>Contactar soporte</button></div></div>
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
  // Carritos sin enviar guardados por mesa (mesas/mesa_{numero}):
  // cocina puede finalizar y limpiar la mesa directamente.
  const [carts, setCarts] = useState<TableCart[]>([])
  const [clearing, setClearing] = useState<string | null>(null)

  useEffect(() => {
    const unsubO = subscribeOrders((items) => { setOrders(items); setLoading(false) }, setError)
    const unsubT = subscribeTables(setTables, setError)
    const unsubC = subscribeTableCarts(setCarts, setError)
    return () => { unsubO(); unsubT(); unsubC() }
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

  const handleClearTable = async (tableNumber: string) => {
    setClearing(tableNumber)
    setActionError(null)
    try {
      await clearTableCart(tableNumber)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error al limpiar la mesa.')
    } finally {
      setClearing(null)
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
      </section>)}
      </div>}
      <section className="cash-section" style={{ marginTop: 15 }}>
        <div className="section-title"><div><p className="eyebrow">CARRITOS SIN ENVIAR</p><h1>Clientes con pedido a medio elegir</h1></div><span className="live"><i /> {carts.filter((c) => c.items.length > 0).length} mesas</span></div>
        {carts.filter((c) => c.items.length > 0).length === 0 ? <div className="empty-state"><p>No hay carritos guardados por mesa.</p></div> :
        carts.filter((c) => c.items.length > 0).map((c) => <article className="cash-card" key={c.id}>
          <div className="cash-card-num">{c.tableNumber}</div>
          <div className="cash-card-info">
            <strong>Mesa {c.tableNumber} · carrito sin enviar</strong>
            <small>{c.items.reduce((s, i) => s + i.quantity, 0)} productos sin confirmar</small>
            <ul className="cash-order-items">{c.items.map((item, i) => <li key={i}><b>{item.quantity}×</b> {item.name}</li>)}</ul>
          </div>
          <div className="cash-card-right">
            <button className="cash-table-pay" disabled={clearing === c.tableNumber} onClick={() => handleClearTable(c.tableNumber)}>
              {clearing === c.tableNumber ? 'Limpiando…' : 'Finalizar y limpiar mesa'}
            </button>
          </div>
        </article>)}
      </section>
    </main><LogoutButton role={role} />
  </div>
}

// Cuenta consolidada de una mesa: todos los pedidos pendientes de
// pago de la misma mesa (mismo turno), agrupados en una sola tarjeta.
interface TableAccount {
  tableId: string
  tableNumber: string
  orders: Order[]
  total: number
  firstAt: number
  lastAt: number
  items: { key: string; name: string; note?: string; quantity: number; lineTotal: number }[]
}

function CashierApp({ role }: { role: Role }) {
  // Fuente única en vivo: mismos listeners compartidos que Vista general
  // y Mesas y QR, sin duplicar conexiones.
  const ordersFeed = useFeed('orders')
  const tablesFeed = useFeed('tables')
  const paymentsFeed = useFeed('payments')
  const productsFeed = useFeed('products')
  const orders = ordersFeed.data
  const tables = tablesFeed.data
  const payments = paymentsFeed.data
  const products = productsFeed.data
  const loading = ordersFeed.loading || tablesFeed.loading || paymentsFeed.loading
  const [actingId, setActingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [paying, setPaying] = useState<TableAccount | null>(null)
  const [payMethod, setPayMethod] = useState<'cash' | 'yape' | 'other' | null>(null)
  const [payRef, setPayRef] = useState('')
  const [split, setSplit] = useState(false)
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  const [cashCycle, setCashCycle] = useState<CashCycle | null>(null)
  const [archivingCash, setArchivingCash] = useState(false)
  const listenerError = ordersFeed.error ?? tablesFeed.error ?? paymentsFeed.error ?? productsFeed.error

  // Los pedidos del cliente llegan sin precios (el cliente no envía
  // precios). El importe real se calcula desde /products.
  const priceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const orderTotal = (o: Order) => o.items.reduce((s, i) => s + (priceMap.get(i.productId) ?? 0) * i.quantity, 0)
  const dueOrders = orders.filter((o) => ['delivered', 'pending_payment'].includes(o.status) && !payments.some((p) => p.orderId === o.id && p.status === 'paid'))
  const today = startOfToday()
  const todayPaid = payments.filter((p) => p.status === 'paid' && p.createdAt >= today)
  const cashToday = todayPaid.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0)
  const yapeToday = todayPaid.filter((p) => p.method === 'yape').reduce((s, p) => s + p.amount, 0)

  // UNA tarjeta por mesa: agrupa todos los pedidos por cobrar de la
  // misma mesa (mismo turno de caja) en una sola cuenta.
  const tableAccounts = useMemo<TableAccount[]>(() => {
    const byTable = new Map<string, Order[]>()
    for (const o of dueOrders) {
      const key = o.tableId || `sin-mesa-${o.id}`
      const list = byTable.get(key) ?? []
      list.push(o)
      byTable.set(key, list)
    }
    return [...byTable.entries()].map(([tableId, list]) => {
      const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt)
      const items = new Map<string, TableAccount['items'][number]>()
      for (const o of sorted) {
        for (const it of o.items) {
          const key = `${it.productId}|${it.note ?? ''}`
          const entry = items.get(key) ?? { key, name: it.name, note: it.note, quantity: 0, lineTotal: 0 }
          entry.quantity += it.quantity
          entry.lineTotal += (priceMap.get(it.productId) ?? 0) * it.quantity
          items.set(key, entry)
        }
      }
      return {
        tableId,
        tableNumber: tables.find((t) => t.id === tableId)?.number ?? sorted[0]?.tableId.slice(0, 4) ?? '?',
        orders: sorted,
        total: sorted.reduce((s, o) => s + orderTotal(o), 0),
        firstAt: sorted[0]?.createdAt ?? 0,
        lastAt: sorted[sorted.length - 1]?.createdAt ?? 0,
        items: [...items.values()],
      }
    })
  }, [dueOrders, tables, priceMap])

  const handleVerify = async (paymentId: string, status: 'paid' | 'rejected') => {
    setActingId(paymentId)
    setError(null)
    try {
      await verifyPayment(paymentId, status)
      // Al aprobar, la mesa queda libre: el pedido pasa a pagado y
      // Mesas y QR lo refleja al instante (misma fuente de datos).
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al actualizar el pago.')
    } finally {
      setActingId(null)
    }
  }

  const handleCash = async (account: TableAccount, orderIds: string[], method: 'cash' | 'yape' | 'other', reference: string) => {
    setActingId(orderIds[0] ?? account.tableId)
    setError(null)
    try {
      // Cobro atómico: TODOS los pedidos incluidos se marcan pagados
      // en una sola transacción (o ninguno). El turno de caja se
      // deriva de la fecha para el arqueo.
      const shiftDay = new Date().toLocaleDateString('en-CA')
      await registerCashPayment(orderIds, method, reference.trim(), `caja01_${shiftDay}`)
      setPaying(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al registrar el pago.')
    } finally {
      setActingId(null)
    }
  }

  const pendingYape = payments.filter((p) => p.status === 'pending_verification' && p.method === 'yape')
  const history = payments.filter((p) => p.status !== 'pending_verification').slice(0, 12)
  const otherToday = todayPaid.filter((p) => p.method === 'other').reduce((s, p) => s + p.amount, 0)

  // Ciclo de cobros de 40 días: contador, reinicio automático con
  // archivado de pagos anteriores y descarga PDF para el dueño.
  const cashRemaining = cashDaysRemaining(cashCycle)
  const cashCycleExpired = cashCycle !== null && cashRemaining === 0
  useEffect(() => {
    if (!cashCycleExpired || archivingCash) return
    let cancelled = false
    setArchivingCash(true)
    const cycleStart = cashCycle!.startedAt
    void (async () => {
      try {
        await archivePaymentsBefore(cycleStart)
      } catch (err) {
        console.error('[cash_cycles] archivo del ciclo anterior falló:', err)
      } finally {
        if (!cancelled) await startNewCashCycle().catch(() => {})
        if (!cancelled) setArchivingCash(false)
      }
    })()
    return () => { cancelled = true }
  }, [cashCycleExpired, archivingCash, cashCycle])

  const orderById = new Map(orders.map((o) => [o.id, o]))
  const cyclePaid = payments.filter((p) => p.status === 'paid' && (!cashCycle || p.createdAt >= cashCycle.startedAt))
  const downloadCashPdf = () => {
    generateCashPdf({
      rangeLabel: cashCycle ? `Cobros de los últimos ${40 - cashRemaining} días (ciclo vigente)` : 'Cobros del ciclo vigente',
      totals: [
        { label: 'Efectivo', value: fmtMoney(cyclePaid.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0)) },
        { label: 'Yape', value: fmtMoney(cyclePaid.filter((p) => p.method === 'yape').reduce((s, p) => s + p.amount, 0)) },
        { label: 'Otros', value: fmtMoney(cyclePaid.filter((p) => p.method === 'other').reduce((s, p) => s + p.amount, 0)) },
        { label: 'Total cobrado', value: fmtMoney(cyclePaid.reduce((s, p) => s + p.amount, 0)) },
      ],
      rows: [...cyclePaid].sort((a, b) => b.createdAt - a.createdAt).map((p) => {
        const o = orderById.get(p.orderId)
        const table = o?.tableId ? tables.find((t) => t.id === o.tableId) : undefined
        return {
          date: new Date(p.createdAt).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
          table: table ? `Mesa ${table.number}` : '—',
          method: p.method === 'cash' ? 'Efectivo' : p.method === 'yape' ? 'Yape' : 'Otro',
          reference: p.reference || '—',
          status: p.status === 'paid' ? 'Pagado' : 'Rechazado',
          total: fmtMoney(p.amount),
        }
      }),
    })
  }

  return <div className="ops-shell cashier-shell">
    <header className="ops-header"><Logo /><div className="ops-title"><Icon name="cash" /><div><strong>Panel de caja</strong><span>Turno de caja 01</span></div></div><div className="ops-right"><div className="live"><i /> En vivo</div><button className="icon-button"><Icon name="bell" />{pendingYape.length > 0 && <b>{pendingYape.length}</b>}</button></div></header>
    <main className="cashier-main">
      <ErrorBanner message={listenerError} onClose={() => {}} />
      <section className="cash-cycle-box">
        <div className="cash-cycle-info">
          <Icon name="clock" size={14} />
          <span>Ciclo de cobros: los registros se eliminan automáticamente cada 40 días. Quedan <strong>{cashRemaining} días</strong>.</span>
        </div>
        <button className="cash-cycle-download" onClick={downloadCashPdf}><Icon name="download" size={14} /> Descargar cobros en PDF</button>
      </section>
      {cashRemaining <= CASH_CYCLE_WARN_DAYS && <div className="cycle-banner">
        <div>
          <strong>Aviso:</strong> Los cobros de este ciclo se eliminarán automáticamente en {cashRemaining} día{cashRemaining === 1 ? '' : 's'}. Descarga el PDF antes del reinicio.
        </div>
        <button className="cycle-banner-button" onClick={downloadCashPdf}><Icon name="download" size={14}/> Descargar PDF</button>
      </div>}
      {archivingCash && <div className="cycle-indicator" style={{ color: '#b44f35' }}>Reiniciando ciclo de cobros…</div>}
      <section className="cash-summary" aria-label="Arqueo del turno">
        <article className="cash-stat cash-stat-cash"><span>Efectivo</span><strong>{fmtMoney(cashToday)}</strong></article>
        <article className="cash-stat cash-stat-yape"><span>Yape</span><strong>{fmtMoney(yapeToday)}</strong></article>
        <article className="cash-stat cash-stat-other"><span>Otros</span><strong>{fmtMoney(otherToday)}</strong></article>
        <article className="cash-stat grand"><span>Total cobrado hoy</span><strong>{fmtMoney(cashToday + yapeToday + otherToday)}</strong></article>
      </section>
      <p className="cash-note">Los totales se actualizan solos con cada cobro registrado.</p>

      <section className="cash-section">
        <div className="section-title"><div><p className="eyebrow">CUENTAS ABIERTAS</p><h1>Mesas por cobrar</h1></div><span className="live"><i /> {tableAccounts.length} {tableAccounts.length === 1 ? 'mesa abierta' : 'mesas abiertas'}</span></div>
        {loading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando cuentas…</p></div> :
        tableAccounts.length === 0 ? <div className="empty-requests"><div><Icon name="check" /></div><h3>Todas las cuentas están al día</h3><p>Las mesas con pedidos pendientes de pago aparecerán aquí en tiempo real.</p></div> :
        tableAccounts.map((acc) => <article className="cash-card" key={acc.tableId}>
          <div className="cash-card-num">{acc.tableNumber}</div>
          <div className="cash-card-info">
            <strong>Mesa {acc.tableNumber} · {acc.orders.length} {acc.orders.length === 1 ? 'pedido' : 'pedidos'}</strong>
            <small>{new Date(acc.firstAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} – {new Date(acc.lastAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · {acc.items.reduce((s, i) => s + i.quantity, 0)} productos</small>
            <ul className="cash-order-items">{acc.items.map((item) => <li key={item.key}><b>{item.quantity}×</b> {item.name}{item.note ? ` — ${item.note}` : ''}</li>)}</ul>
          </div>
          <div className="cash-card-right">
            <span className="cash-card-amount">{acc.total > 0 ? fmtMoney(acc.total) : 'Al cobrar'}</span>
            <button className="cash-table-pay" disabled={actingId !== null} onClick={() => { setPaying(acc); setPayMethod(null); setPayRef(''); setSplit(false); setSelectedOrderId(null) }}>
              Cobrar mesa
            </button>
          </div>
        </article>)}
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
      const chargeIds = split && selectedOrderId ? [selectedOrderId] : paying.orders.map((o) => o.id)
      const chargeTotal = split && selectedOrderId
        ? orderTotal(paying.orders.find((o) => o.id === selectedOrderId) ?? paying.orders[0])
        : paying.total
      return <div className="cash-modal-backdrop" onClick={() => { if (actingId === null) setPaying(null) }}>
        <div className="cash-modal" onClick={(e) => e.stopPropagation()}>
          {!payMethod ? <>
            <div className="attention-heading"><div className="attention-icon"><Icon name="cash" /></div><div><span>MESA {paying.tableNumber}</span><h2>¿Con qué pagaron?</h2></div><button onClick={() => setPaying(null)}>×</button></div>
            <p className="attention-intro">{paying.orders.length} {paying.orders.length === 1 ? 'pedido' : 'pedidos'} en la cuenta · Total a cobrar: <strong>{fmtMoney(chargeTotal)}</strong></p>
            {split && <div className="cash-split-list">
              {paying.orders.map((o) => <label className="cash-split-row" key={o.id}>
                <input type="radio" name="split-order" checked={selectedOrderId === o.id} onChange={() => setSelectedOrderId(o.id)} />
                <span>#{o.id.slice(-4).toUpperCase()} · {new Date(o.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</span>
                <strong>{fmtMoney(orderTotal(o))}</strong>
              </label>)}
              <button className="cash-split-all" onClick={() => setSelectedOrderId(null)}>Volver a cobrar la cuenta completa</button>
            </div>}
            <button className="client-pay" onClick={() => setPayMethod('cash')}><Icon name="cash" /><div><strong>Efectivo</strong><span>Recibes el dinero directamente en caja</span></div><Icon name="arrow" /></button>
            <button className="client-pay" onClick={() => setPayMethod('yape')}><b className="yape-dot">Y</b><div><strong>Yape</strong><span>Ya te enviaron el comprobante o lo pagará ahora</span></div><Icon name="arrow" /></button>
            <button className="client-pay" onClick={() => setPayMethod('other')}><Icon name="wallet" /><div><strong>Otros</strong><span>Plin, tarjeta u otro método</span></div><Icon name="arrow" /></button>
            <button className="cash-split-toggle" onClick={() => { setSplit(!split); setSelectedOrderId(null) }}>
              {split ? 'Ocultar pedidos individuales' : 'Cobrar por pedido / dividir'}
            </button>
          </> : <>
            <div className="attention-heading"><div className="attention-icon"><Icon name="check" /></div><div><span>CONFIRMAR COBRO</span><h2>{payMethod === 'cash' ? 'Pago en efectivo' : payMethod === 'yape' ? 'Pago con Yape' : 'Otro método'}</h2></div><button onClick={() => setPayMethod(null)}>×</button></div>
            <p className="attention-intro">Se registrará un cobro de <strong>{fmtMoney(chargeTotal)}</strong> como pagado ({chargeIds.length} {chargeIds.length === 1 ? 'pedido' : 'pedidos'}).</p>
            {payMethod !== 'cash' && <label className="form-label">{payMethod === 'yape' ? 'Número de operación Yape (opcional)' : 'Referencia (opcional)'}<input className="attention-input" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder={payMethod === 'yape' ? 'Ej. 123456789' : 'Ej. Plin, tarjeta…'} /></label>}
            <button className="attention-submit" disabled={actingId !== null} onClick={() => handleCash(paying, chargeIds, payMethod, payRef)}>
              {actingId !== null ? 'Registrando…' : 'Confirmar cobro'}
            </button>
          </>}
        </div>
      </div>
    })()}
    <LogoutButton role={role} />
  </div>
}

function WaiterApp({ role }: { role: Role }) {
  // Fuente única en vivo compartida con los demás paneles.
  const requestsFeed = useFeed('serviceRequests')
  const ordersFeed = useFeed('orders')
  const tablesFeed = useFeed('tables')
  const requests = requestsFeed.data
  const orders = ordersFeed.data
  const tables = tablesFeed.data
  const loading = requestsFeed.loading
  const [actionError, setActionError] = useState<string | null>(null)
  const error = requestsFeed.error ?? ordersFeed.error ?? tablesFeed.error

  const active = requests.filter((r) => r.status !== 'done')
  const completed = requests.filter((r) => r.status === 'done')
  const readyOrders = orders.filter((o) => o.status === 'ready')
  const activeOrders = orders.filter((o) => !['paid', 'cancelled', 'delivered'].includes(o.status))

  // Un bloque por mesa y ronda: los pedidos listos de la misma cuenta
  // se consolidan en una sola tarjeta, salvo que estén separados más
  // de 20 minutos (ronda nueva tras un cierre).
  const readyGroups = useMemo(() => {
    const byTable = new Map<string, Order[]>()
    for (const o of readyOrders) {
      const key = o.tableId || `sin-mesa-${o.id}`
      const list = byTable.get(key) ?? []
      list.push(o)
      byTable.set(key, list)
    }
    const groups: { tableId: string; orders: Order[] }[] = []
    for (const [tableId, list] of byTable) {
      const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt)
      let round: Order[] = []
      for (const o of sorted) {
        if (round.length === 0 || o.createdAt - round[round.length - 1].createdAt <= 20 * 60000) {
          round.push(o)
        } else {
          groups.push({ tableId, orders: round })
          round = [o]
        }
      }
      if (round.length > 0) groups.push({ tableId, orders: round })
    }
    return groups
  }, [readyOrders])

  const handleDeliverGroup = async (group: { orders: Order[] }) => {
    setActionError(null)
    try {
      for (const o of group.orders) await updateOrderStatus(o.id, 'delivered')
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

  // Atendidas recientemente: SOLO solicitudes marcadas 'done' hoy
  // (día actual en America/Lima, de 00:00 a ahora). Fuera de ese rango
  // no se muestran aunque sigan en la base de datos.
  const [nowLima, setNowLima] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowLima(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  const limaDayStart = useMemo(() => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(nowLima))
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '01'
    return new Date(`${get('year')}-${get('month')}-${get('day')}T00:00:00-05:00`).getTime()
  }, [nowLima])
  const attendedToday = completed.filter((r) => r.createdAt >= limaDayStart && r.createdAt <= nowLima && nowLima - r.createdAt < 24 * 3600000)

  return <div className="ops-shell waiter-shell">
    <header className="ops-header"><Logo /><div className="ops-title"><Icon name="bell" /><div><strong>Atención de mesas</strong><span>Panel exclusivo para mozos · Salón principal</span></div></div><div className="ops-right"><div className="live"><i /> Solicitudes en vivo</div><button className="icon-button"><Icon name="bell" />{active.length + readyOrders.length > 0 && <b>{active.length + readyOrders.length}</b>}</button></div></header>
    <main className="waiter-main">
      <ErrorBanner message={error || actionError} onClose={() => setActionError(null)} />
      <section className="waiter-heading"><div><p className="eyebrow">SERVICIO EN SALÓN</p><h1>Peticiones de clientes</h1><p>Recibe y atiende las solicitudes enviadas desde cada mesa.</p></div>
      </section>
      {readyGroups.length > 0 && <section className="request-feed" style={{ marginBottom: 15 }}>
        <div className="feed-head"><div><i style={{ background: '#61905c' }} /><h2>Listos para entregar</h2><b>{readyOrders.length}</b></div><span>Cocina terminó estos pedidos</span></div>
        {readyGroups.map((group) => {
          const table = tables.find((t) => t.id === group.tableId)
          return <article className="service-request" key={`${group.tableId}-${group.orders[0].id}`} style={{ background: '#f2f8f0' }}>
            <div className="request-table" style={{ background: '#587c53' }}><span>MESA</span><strong>{table?.number ?? '?'}</strong></div>
            <div className="request-detail">
              {group.orders.map((o) => <div key={o.id} style={{ marginBottom: 8 }}>
                <div><span className="request-state" style={{ background: '#e1efe2', color: '#4d8252' }}><i />Pedido listo</span><time><Icon name="clock" size={13} />{new Date(o.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</time></div>
                <h3>#{o.id.slice(-4)} · Mesa {table?.number ?? '?'}</h3>
                <ul className="request-items">{o.items.map((item, i) => <li key={i}><b>{item.quantity}×</b> {item.name}{item.note ? ` — ${item.note}` : ''}</li>)}</ul>
                {o.notes && <p>"{o.notes}"</p>}
              </div>)}
            </div>
            <div className="request-actions"><button className="complete-request" onClick={() => handleDeliverGroup(group)}><Icon name="check" /> Marcar entregado{group.orders.length > 1 ? ` (${group.orders.length})` : ''}</button></div>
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
        <div className="recent-card"><div><h2>Atendidas recientemente</h2><Icon name="check" /></div><div className="recent-list">{attendedToday.length === 0 ? <p className="recent-empty">Sin atenciones registradas hoy.</p> : attendedToday.map((item) => <p key={item.id}><span><strong>Mesa {item.tableNumber} · {item.request}</strong><small>{new Date(item.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</small></span><i><Icon name="check" size={12} /></i></p>)}</div></div>
        <div className="service-tip"><Icon name="bell" /><div><strong>Pedidos activos</strong><p>{activeOrders.length} pedidos en curso. Los listos de cocina aparecen arriba para entregar de inmediato.</p></div></div>
      </aside>
      </div>
    </main><LogoutButton role={role} />
  </div>
}

function ConfigErrorScreen({ message }: { message: string }) {
  return <div className="login-screen"><div className="login-card"><div className="login-brand"><div className="logo-mark">S</div><div><strong>Salvia</strong><span>RESTAURANT OS</span></div></div>
    <div className="login-error" style={{ textAlign: 'center', padding: '20px' }}><strong style={{ display: 'block', fontSize: '13px', marginBottom: '8px' }}>Error de configuración</strong><p style={{ fontSize: '11px', lineHeight: '1.5', margin: 0 }}>{message}</p></div>
  </div></div>
}

function LoadingScreen({ stalled }: { stalled?: boolean }) {
  return <div className="login-screen"><div className="login-card"><div className="login-brand"><div className="logo-mark">S</div><div><strong>Salvia</strong><span>RESTAURANT OS</span></div></div>
    {stalled
      ? <div className="login-error" style={{ textAlign: 'center' }}>
          <strong style={{ display: 'block', fontSize: 13, marginBottom: 6 }}>No se pudo conectar</strong>
          <p style={{ fontSize: 11, lineHeight: 1.5, margin: '0 0 12px' }}>La conexión está tardando demasiado. Verifica tu internet e inténtalo de nuevo.</p>
          <button className="primary" style={{ width: '100%' }} onClick={() => window.location.reload()}>Reintentar</button>
        </div>
      : <div className="login-loading"><div className="login-spinner" /><p>Conectando al sistema…</p></div>}
  </div></div>
}

export default function App() {
  const { user, loading } = useAuth()
  // Si la conexión inicial tarda más de 12 segundos, mostramos un aviso
  // con reintento en lugar de dejar la pantalla cargando indefinidamente.
  const [stalled, setStalled] = useState(false)
  useEffect(() => {
    if (!loading) { setStalled(false); return }
    const t = setTimeout(() => setStalled(true), 12000)
    return () => clearTimeout(t)
  }, [loading])

  if (firebaseInitError) return <ConfigErrorScreen message={firebaseInitError} />
  if (loading) return <LoadingScreen stalled={stalled} />
  if (!user || !user.role) return <LoginScreen />

  const role = user.role

  // Los paneles de operación son SOLO para el personal con sesión de
  // correo. Un cliente (sesión anónima de mesa QR o cuenta sin rol)
  // que abre la URL principal no llega aquí: pasa obligatoriamente
  // por el inicio de sesión. Sin esto, sus listeners de pedidos,
  // pagos, gastos, etc. fallarían con "Permisos insuficientes".
  if (role === 'client') return <LoginScreen />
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
  return <AdminApp role={role} />
}
