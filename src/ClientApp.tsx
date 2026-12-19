import { useState, useEffect, useMemo, useRef } from 'react'
import { Icon } from './components/Icon'
import { LogoutButton } from './components/LogoutButton'
import { Logo, ErrorBanner, ORDER_STATUS_INFO } from './components/SharedUI'
import { useAuth } from './lib/auth'
import { firebaseInitError } from './lib/firebase'
import type { Role, MenuItem, Category, TableInfo, Order, ServiceRequest, OrderItem, ReviewKind } from './types'
import {
  subscribeAvailableProducts, subscribeTables, subscribeClientOrders, subscribeServiceRequests,
  createOrder, createServiceRequest, createReview, ensureTableToken,
} from './lib/firestore'
import {
  loadTableSession, saveTableSession, clearTableSession, readQrToken,
  loadCartDraft, saveCartDraft,
} from './lib/tableSession'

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
  const secs = Math.floor((elapsed % 1000 % 60000) / 1000)
  return <span className={`order-timer ${stopped ? 'done' : ''}`}>
    <Icon name="clock" size={12} />
    {stopped ? `Entregado en ${mins} min ${secs} s` : `Esperando: ${mins}:${String(secs).padStart(2, '0')}`}
  </span>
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

// Pantalla de acceso exclusiva del menú del cliente (ruta /mesa).
function ClientGate() {
  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="logo-mark">S</div>
          <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
        </div>
        <h1 className="login-title">Menú de Casa Misti</h1>
        <p className="login-subtitle">Escanea el QR de tu mesa o entra como cliente</p>
        <div className="panel-selector">
          <a className="panel-option" href="/mesa/entrar">
            <div className="panel-option-icon"><Icon name="users" size={22} /></div>
            <div className="panel-option-text">
              <strong>Cliente frecuente</strong>
              <span>Entrar con mi correo y ver mi historial de pedidos</span>
            </div>
            <Icon name="arrow" size={16} />
          </a>
          <a className="panel-option" href="/mesa/registro">
            <div className="panel-option-icon"><Icon name="plus" size={22} /></div>
            <div className="panel-option-text">
              <strong>Crear cuenta</strong>
              <span>Regístrate con tu correo para guardar tus pedidos</span>
            </div>
            <Icon name="arrow" size={16} />
          </a>
          <a className="panel-option" href="/mesa/rapido">
            <div className="panel-option-icon"><Icon name="phone" size={22} /></div>
            <div className="panel-option-text">
              <strong>Entrar sin correo</strong>
              <span>Para clientes casuales, sin dejar historial</span>
            </div>
            <Icon name="arrow" size={16} />
          </a>
        </div>
        <a className="login-reset-link" href="/">Soy del personal</a>
      </div>
    </div>
  )
}

// Pantalla de acceso por correo del cliente (rutas /mesa/entrar y /mesa/registro).
function ClientAuthScreen({ mode }: { mode: 'login' | 'register' }) {
  const { loginClientEmail, registerClient, error } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const displayError = localError || error

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError(null)
    if (!email.trim() || !password) {
      setLocalError('Completa tu correo y contraseña.')
      return
    }
    if (mode === 'register' && password.length < 6) {
      setLocalError('La contraseña debe tener al menos 6 caracteres.')
      return
    }
    setLoading(true)
    try {
      if (mode === 'register') await registerClient(email.trim(), password, name)
      else await loginClientEmail(email.trim(), password)
    } catch {
      // el error se establece en el contexto
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="logo-mark">S</div>
          <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
        </div>
        <a className="panel-back" href="/mesa"><Icon name="arrow" size={14} /> Volver</a>
        <h1 className="login-title">{mode === 'register' ? 'Crea tu cuenta' : 'Bienvenido de vuelta'}</h1>
        <p className="login-subtitle">{mode === 'register' ? 'Guarda tu historial de pedidos en Casa Misti' : 'Ingresa con tu correo de cliente'}</p>
        <form className="login-form" onSubmit={handleSubmit}>
          {mode === 'register' && (
            <label className="login-field">
              <span>Nombre (opcional)</span>
              <div className="login-input-wrap">
                <Icon name="users" size={16} />
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Lucía Torres" disabled={loading} />
              </div>
            </label>
          )}
          <label className="login-field">
            <span>Correo</span>
            <div className="login-input-wrap">
              <Icon name="users" size={16} />
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tucorreo@gmail.com" autoComplete="email" disabled={loading} />
            </div>
          </label>
          <label className="login-field">
            <span>Contraseña</span>
            <div className="login-input-wrap">
              <Icon name="lock" size={16} />
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={mode === 'register' ? 'Mínimo 6 caracteres' : '••••••••'} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} disabled={loading} />
            </div>
          </label>
          {displayError && <div className="login-error">{displayError}</div>}
          <button type="submit" className="login-submit" disabled={loading}>
            {loading ? (mode === 'register' ? 'Creando cuenta…' : 'Verificando…') : (mode === 'register' ? 'Crear cuenta y entrar' : 'Entrar al menú')}
            {!loading && <Icon name="arrow" size={16} />}
          </button>
          <a className="login-reset-link" href="/mesa">Usar otro método de acceso</a>
        </form>
      </div>
    </div>
  )
}

// Ruta independiente del cliente: /mesa, /menu, /mesa/entrar,
// /mesa/registro y /mesa/rapido. Mantiene la sincronización en
// tiempo real con la carta, las mesas y los pedidos. Si ya hay una
// sesión de cliente activa, entra directo a su menú.
export function ClientRoutes() {
  const { user, loading } = useAuth()
  const path = window.location.pathname

  if (firebaseInitError) return <ClientGate />
  if (loading) return <ClientLoadingScreen />

  const isClientSession = user?.role === 'client'
  if (isClientSession && user) return <ClientApp role="client" />

  if (path === '/mesa/entrar') return <ClientAuthScreen mode="login" />
  if (path === '/mesa/registro') return <ClientAuthScreen mode="register" />
  if (path === '/mesa/rapido') return <QuickClient />
  return <ClientGate />
}

function ClientLoadingScreen() {
  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="logo-mark">S</div>
          <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
        </div>
        <div className="login-loading"><div className="login-spinner" /><p>Conectando al menú…</p></div>
      </div>
    </div>
  )
}

function QuickClient() {
  const { loginClient, error } = useAuth()
  const [loading, setLoading] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const displayError = localError || error

  const handleQuickLogin = async () => {
    setLocalError(null)
    setLoading(true)
    try {
      await loginClient()
    } catch {
      // el error se establece en el contexto
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void handleQuickLogin() }, [])

  if (displayError) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="login-brand">
            <div className="logo-mark">S</div>
            <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
          </div>
          <h1 className="login-title">No pudimos abrir tu menú</h1>
          <p className="login-subtitle">Inténtalo de nuevo en unos segundos</p>
          <div className="login-error">{displayError}</div>
          <button className="login-submit" onClick={handleQuickLogin} disabled={loading}>Reintentar</button>
          <a className="login-reset-link" href="/mesa">Volver</a>
        </div>
      </div>
    )
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="logo-mark">S</div>
          <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
        </div>
        <div className="login-loading"><div className="login-spinner" /><p>Conectando al menú QR…</p></div>
      <a className="login-reset-link" href="/mesa">Volver</a>
      </div>
    </div>
  )
}

export function ClientApp({ role }: { role: Role }) {
  const [tab, setTab] = useState<'menu' | 'orders' | 'review'>('menu')
  const [products, setProducts] = useState<MenuItem[]>([])
  const [tables, setTables] = useState<TableInfo[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedTable, setSelectedTable] = useState<string>('')
  const [cart, setCart] = useState<OrderItem[]>(() => loadCartDraft())
  const sessionRestored = useRef(false)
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
    const unsubP = subscribeAvailableProducts((items) => { setProducts(items); setLoading(false) }, setOrderError)
    const unsubT = subscribeTables((t) => setTables(t))
    const unsubO = subscribeClientOrders((o) => setOrders(o))
    return () => { unsubP(); unsubT(); unsubO() }
  }, [])

  const { user } = useAuth()
  const clientUid = user?.uid

  useEffect(() => {
    if (!clientUid) return
    return subscribeServiceRequests((reqs) => {
      setMyRequests(reqs.filter((r) => r.clientId === clientUid))
    })
  }, [clientUid])

  // Guardar el borrador del carrito en cada cambio para no perderlo
  // si se cierra la app o se cae internet antes de enviar.
  useEffect(() => {
    saveCartDraft(cart)
  }, [cart])

  // Un pedido activo de esta mesa se pagó: Caja cerró la cuenta, así
  // que limpiamos la sesión guardada y el borrador para el siguiente
  // comensal.
  useEffect(() => {
    if (!selectedTable) return
    const paidOrCancelled = orders.some(
      (o) => o.tableId === selectedTable && ['paid', 'cancelled'].includes(o.status),
    )
    const stillActive = orders.some(
      (o) => o.tableId === selectedTable && !['paid', 'cancelled'].includes(o.status),
    )
    if (paidOrCancelled && !stillActive) {
      clearTableSession()
      setCart([])
      setSelectedTable('')
    }
  }, [orders, selectedTable])

  // Restaurar la mesa: primero el enlace QR (?mesa=<token>), luego la
  // sesión guardada en este navegador.
  useEffect(() => {
    if (sessionRestored.current || tables.length === 0) return
    sessionRestored.current = true

    const qrToken = readQrToken()
    if (qrToken) {
      const match = tables.find((t) => t.token === qrToken)
      if (match) {
        setSelectedTable(match.id)
        saveTableSession(match.id, match.number)
        return
      }
      // Token desconocido: seguimos el flujo normal en lugar de bloquear.
    }

    const saved = loadTableSession()
    if (saved && tables.some((t) => t.id === saved.tableId)) {
      setSelectedTable(saved.tableId)
    }
  }, [tables])

  const selectTable = (table: TableInfo) => {
    setSelectedTable(table.id)
    saveTableSession(table.id, table.number)
  }

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0)
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0)
  // Los pedidos guardados no traen precios: se calculan desde la carta.
  const savedPriceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const orderTotal = (o: Order) => o.items.reduce((s, i) => s + (savedPriceMap.get(i.productId) ?? 0) * i.quantity, 0)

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
      await createOrder(selectedTable, cart, orderNote.trim())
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
        <div className="table-selector">
          {tables.map((t) => <button key={t.id} className="table-select-btn" onClick={() => selectTable(t)}>
            <strong>{t.number}</strong><span>{t.seats} asientos</span>
          </button>)}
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
      orders.map((o) => <div className="client-order-card" key={o.id} style={{ marginBottom: 10 }}><div><span>PEDIDO #{o.id.slice(-4)}</span><b>{ORDER_STATUS_INFO[o.status]?.[0] ?? o.status}</b></div>
        <OrderTimer order={o} />
        <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0' }}>{o.items.map((item, i) => <li key={i} style={{ fontSize: 11, padding: '4px 0' }}><b>{item.quantity}×</b> {item.name}</li>)}</ul>
        <div className="order-total"><span>{o.items.reduce((s, i) => s + i.quantity, 0)} productos</span><strong>S/ {orderTotal(o).toFixed(2)}</strong></div>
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
