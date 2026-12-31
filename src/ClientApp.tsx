import { useState, useEffect, useMemo, useRef } from 'react'
import { Icon } from './components/Icon'
import { LogoutButton } from './components/LogoutButton'
import { Logo, ErrorBanner, ORDER_STATUS_INFO } from './components/SharedUI'
import { useAuth } from './lib/auth'
import { firebaseInitError } from './lib/firebase'
import type { Role, MenuItem, Category, Order, ServiceRequest, OrderItem, ReviewKind } from './types'
import { MENU_CATEGORIES, REVIEW_KINDS, REVIEW_GUIDES } from './types'
import {
  subscribeClientOrders, subscribeClientServiceRequests, subscribeAvailableProducts,
  createOrder, createServiceRequest, createReview,
  subscribeTableCart, saveTableCart, clearTableCart,
} from './lib/firestore'
import { useFeed } from './lib/liveStore'
import { Toast, useToast } from './components/Toast'
import {
  loadTableSession, saveTableSession, clearClientTableData, readQrToken,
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
  const secs = Math.floor((elapsed % 60000) / 1000)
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

// Aviso cuando el menú no pudo abrirse (sin conexión o Firebase caído).
function ClientBootError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="logo-mark">S</div>
          <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
        </div>
        <h1 className="login-title">No pudimos abrir tu menú</h1>
        <p className="login-subtitle">Inténtalo de nuevo en unos segundos</p>
        <div className="login-error">{message}</div>
        <button className="login-submit" onClick={onRetry}>Reintentar</button>
      </div>
    </div>
  )
}

// El personal que abre el enlace de mesa ve un aviso claro en lugar
// del menú: su sesión es de trabajo, no de comensal.
function StaffOnClientRoute({ role }: { role: Role }) {
  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="logo-mark">S</div>
          <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
        </div>
        <h1 className="login-title">Sesión del personal detectada</h1>
        <p className="login-subtitle">El menú de mesa es solo para clientes. Cierra tu sesión para probarlo.</p>
        <div style={{ display: 'flex', justifyContent: 'center' }}><LogoutButton role={role} /></div>
      </div>
    </div>
  )
}

// Ruta independiente del cliente: /mesa y /menu. Entra DIRECTO al
// menú, sin pantallas de acceso: escanear el QR abre la carta de la
// mesa. La sesión anónima queda guardada en el navegador por Firebase,
// así que si el celular se apaga o recarga, vuelve a su mesa y sus
// pedidos sin volver a entrar. La sesión se limpia sola cuando caja
// confirma el pago (ver efecto en ClientApp).
export function ClientRoutes() {
  const { user, loading, loginClient, error } = useAuth()
  const [attempted, setAttempted] = useState(false)

  // Un cierre de sesión (o un intento fallido) vuelve a habilitar el
  // intento automático, sin bucles: cada intento marca `attempted`.
  useEffect(() => {
    if (!loading && !user && !error) setAttempted(false)
  }, [loading, user, error])

  useEffect(() => {
    if (loading || user || error || attempted) return
    setAttempted(true)
    void loginClient().catch(() => {})
  }, [loading, user, error, attempted, loginClient])

  if (firebaseInitError) return <ClientBootError message={firebaseInitError} onRetry={() => window.location.reload()} />
  if (loading || (!user && !error)) return <ClientLoadingScreen />
  if (!user) return <ClientBootError message={error ?? 'Sin conexión con el restaurante.'} onRetry={() => { void loginClient().catch(() => {}) }} />
  if (user.role !== 'client') return <StaffOnClientRoute role={user.role ?? 'client'} />
  return <ClientApp role="client" />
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

// Muestra el número de mesa siempre con dos dígitos (MESA 01).
export function formatTableNumber(n: string): string {
  return /^\d+$/.test(n) ? n.padStart(2, '0') : n
}

export function ClientApp({ role }: { role: Role }) {
  const [tab, setTab] = useState<'menu' | 'orders' | 'review'>('menu')
  // Carta y mesas vienen de la fuente única en vivo (un onSnapshot por
  // colección): maneja error y vacío sin dejar el menú en "Cargando…".
  const [productsFeed, setProductsFeed] = useState<{ data: MenuItem[]; error: string | null; loading: boolean }>({ data: [], error: null, loading: true })
  useEffect(() => subscribeAvailableProducts(
    (data) => setProductsFeed({ data, error: null, loading: false }),
    (error) => setProductsFeed((prev) => ({ ...prev, error, loading: false })),
  ), [])
  const tablesFeed = useFeed('tables')
  const products = productsFeed.data
  const tables = tablesFeed.data
  const [orders, setOrders] = useState<Order[]>([])
  const [selectedTable, setSelectedTable] = useState<string>('')
  // True si el enlace traía token de QR pero no corresponde a ninguna
  // mesa: bloqueamos el acceso en vez de mostrar el selector de mesas.
  const [invalidQr, setInvalidQr] = useState(false)
  const [cart, setCart] = useState<OrderItem[]>([])
  const sessionRestored = useRef(false)
  const [detail, setDetail] = useState<MenuItem | null>(null)
  const [sent, setSent] = useState(false)
  const [attention, setAttention] = useState(false)
  const [attentionSent, setAttentionSent] = useState(false)
  const [attentionOption, setAttentionOption] = useState('')
  const [attentionText, setAttentionText] = useState('')
  const [search, setSearch] = useState('')
  // Sin pestaña "Todo": la carta entra directo en la primera categoría
  // activa (Platos de fondo) y el comensal navega entre categorías.
  const [activeCat, setActiveCat] = useState<string>(MENU_CATEGORIES[0].id)
  const [orderNote, setOrderNote] = useState('')
  const [sendingOrder, setSendingOrder] = useState(false)
  // Confirmación en 2 pasos: "Confirmar y enviar pedido" abre un
  // cuadrito; solo al tocar "Confirmar" se habilita "Enviar pedido".
  const [confirmingOrder, setConfirmingOrder] = useState(false)
  const [orderError, setOrderError] = useState<string | null>(null)
  const { message: toastMsg, showToast } = useToast()
  // Reseña
  const [rating, setRating] = useState(0)
  const [reviewKind, setReviewKind] = useState<ReviewKind>(REVIEW_KINDS[0].id)
  const [reviewText, setReviewText] = useState('')
  const [reviewSent, setReviewSent] = useState(false)
  const [sendingReview, setSendingReview] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  // Sincronizar estado de solicitudes con la mesa seleccionada
  const [myRequests, setMyRequests] = useState<ServiceRequest[]>([])

  useEffect(() => {
    const unsubO = subscribeClientOrders((o) => setOrders(o))
    return () => { unsubO() }
  }, [])

  const { user } = useAuth()
  const clientUid = user?.uid

  useEffect(() => {
    if (!clientUid) return
    return subscribeClientServiceRequests((reqs) => {
      setMyRequests(reqs)
    })
  }, [clientUid])

  // Carrito sincronizado con Firestore por mesa (mesas/mesa_{numero}):
  // cada agregar/quitar se guarda en la nube y al escanear el QR se
  // recupera con onSnapshot, así el comensal no pierde su pedido
  // aunque se salga, cambie de pestaña o se apague el celular.
  const selectedTableNumber = tables.find((t) => t.id === selectedTable)?.number ?? ''
  const tableNumberReady = selectedTable !== '' && tables.length > 0
  // No guardamos nada hasta que llegue la primera recuperación: evita
  // que el carrito vacío inicial borre lo que el comensal ya tenía.
  const cartLoaded = useRef(false)
  const lastSyncedCart = useRef('')

  useEffect(() => {
    if (!tableNumberReady || !selectedTableNumber) return
    // Cambio de mesa: descarta el carrito de la mesa anterior ANTES de
    // suscribirte, para no escribirlo por error en la mesa nueva.
    cartLoaded.current = false
    lastSyncedCart.current = ''
    setCart([])
    // Recuperación: al abrir la mesa, Firestore manda lo guardado.
    return subscribeTableCart(
      selectedTableNumber,
      (items) => {
        cartLoaded.current = true
        lastSyncedCart.current = JSON.stringify(items)
        setCart(items)
      },
      (err) => showToast(err),
    )
  }, [selectedTableNumber, tableNumberReady, showToast])

  // Guardar en Firestore cada cambio local del carrito (mientras la
  // mesa está activa). Se omite si el cambio vino de la propia nube.
  useEffect(() => {
    if (!tableNumberReady || !selectedTableNumber) return
    if (!cartLoaded.current) return
    const serialized = JSON.stringify(cart)
    if (serialized === lastSyncedCart.current) return
    lastSyncedCart.current = serialized
    void saveTableCart(selectedTableNumber, cart).catch((err) => {
      console.error('[mesas:cart] save failed:', err)
    })
  }, [cart, selectedTableNumber, tableNumberReady])

  // Cierre de cuenta: cuando un pedido ACTIVO de esta mesa pasa a
  // pagado/cancelado en vivo (Caja cobró), se limpian el carrito (local
  // y en la nube), la sesión guardada y el estado de la pantalla. Se
  // detecta por transición de estado, no por presencia de pedidos
  // pagados: así los cobros históricos de la mesa no expulsan al
  // comensal que vuelve a entrar con el QR de la misma mesa.
  const seenOrderStatus = useRef(new Map<string, string>())
  useEffect(() => {
    if (!selectedTable) {
      // Sin mesa activa solo se registran estados, sin limpiar nada.
      for (const o of orders) seenOrderStatus.current.set(o.id, o.status)
      return
    }
    const tableOrders = orders.filter((o) => o.tableId === selectedTable)
    const justClosed = tableOrders.some((o) => {
      const prev = seenOrderStatus.current.get(o.id)
      return prev !== undefined && !['paid', 'cancelled'].includes(prev) && ['paid', 'cancelled'].includes(o.status)
    })
    const stillActive = tableOrders.some((o) => !['paid', 'cancelled'].includes(o.status))
    for (const o of tableOrders) seenOrderStatus.current.set(o.id, o.status)
    if (justClosed && !stillActive) {
      clearClientTableData()
      if (selectedTableNumber) void clearTableCart(selectedTableNumber).catch(() => {})
      setCart([])
      setOrderNote('')
      setSent(false)
      setDetail(null)
      setTab('menu')
      // Si el enlace trae el QR válido de esta mesa, la carta se reabre
      // limpia en la misma mesa (sin pantalla de escaneo intermedia).
      const qrToken = readQrToken()
      const match = qrToken ? tables.find((t) => t.token === qrToken || t.id === qrToken) : undefined
      setSelectedTable(match ? match.id : '')
    }
  }, [orders, selectedTable, selectedTableNumber, tables])

  // Restaurar la mesa: primero el enlace QR (?mesa=<token>), luego la
  // sesión guardada en este navegador. La sesión en localStorage NO se
  // guarda al escanear: se persiste recién con el primer pedido enviado.
  useEffect(() => {
    if (sessionRestored.current || tablesFeed.loading) return
    sessionRestored.current = true

    const qrToken = readQrToken()
    if (qrToken) {
      // Acepta el token QR vigente y, por compatibilidad con enlaces
      // viejos, también el identificador del documento de la mesa.
      const match = tables.find((t) => t.token === qrToken || t.id === qrToken)
      if (match) {
        // El QR manda: descarta cualquier sesión vieja de otra mesa que
        // quedara en este navegador y arranca con la mesa del código.
        const saved = loadTableSession()
        if (saved && saved.tableId !== match.id) clearClientTableData()
        saveTableSession(match.id, match.number)
        setSelectedTable(match.id)
        return
      }
      // Token desconocido: acceso bloqueado, sin selector de mesas.
      setInvalidQr(true)
      return
    }

    const saved = loadTableSession()
    // Sesión guardada que ya no existe entre las mesas actuales: dato
    // viejo o vencido, se limpia y se pide escanear el QR de nuevo.
    if (saved && !tables.some((t) => t.id === saved.tableId)) {
      clearClientTableData()
      return
    }
    if (saved) setSelectedTable(saved.tableId)
  }, [tables, tablesFeed.loading])


  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0)
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const activeOrders = orders.filter((o) => !['paid', 'cancelled'].includes(o.status))
  // Los pedidos guardados no traen precios: se calculan desde la carta.
  const savedPriceMap = useMemo(() => new Map(products.map((p) => [p.id, p.price])), [products])
  const orderTotal = (o: Order) => o.items.reduce((s, i) => s + (savedPriceMap.get(i.productId) ?? 0) * i.quantity, 0)

// Efecto del botón +: rebote, cambio de color y "+1" flotante por un segundo.
  const [plusFx, setPlusFx] = useState<{ id: string; key: number } | null>(null)
  useEffect(() => {
    if (!plusFx) return
    const t = setTimeout(() => setPlusFx(null), 900)
    return () => clearTimeout(t)
  }, [plusFx])

  const addToCart = (product: MenuItem, note = '') => {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id)
      if (existing) return prev.map((i) => i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i)
      return [...prev, { productId: product.id, name: product.name, price: product.price, quantity: 1, note }]
    })
    setPlusFx({ id: product.id, key: Date.now() })
    showToast('Añadido al pedido')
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
      // Primer pedido confirmado: recién aquí persistimos la sesión de
      // la mesa en este navegador. El carrito enviado se limpia de la
      // nube (mesas/mesa_{numero}) y del borrador local, para que no
      // quede pegado al pasar a otra mesa.
      const table = tables.find((t) => t.id === selectedTable)
      if (table) saveTableSession(table.id, table.number)
      await clearTableCart(table?.number ?? selectedTableNumber).catch(() => {})
      cartLoaded.current = false
      lastSyncedCart.current = ''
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
      showToast(err instanceof Error ? err.message : 'Error al enviar la solicitud.')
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
      setReviewKind(REVIEW_KINDS[0].id)
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Error al enviar tu comentario.')
    } finally {
      setSendingReview(false)
    }
  }

  const filteredProducts = products.filter((p) => {
    if (!p.isAvailable) return false
    const matchesSearch = !search || p.name.toLowerCase().includes(search.toLowerCase())
    const matchesCat = p.category === activeCat
    return matchesSearch && matchesCat
  })

  const categories = [
    ...MENU_CATEGORIES.map((c) => ({ id: c.id, name: c.name })),
    // Categorías viejas guardadas en productos ya existentes: se
    // muestran con su valor original para no perderlas.
    ...[...new Set(products.map((p) => p.category))]
      .filter((c) => c && !MENU_CATEGORIES.some((m) => m.id === c))
      .map((c) => ({ id: c, name: c })),
  ]
  const menuError = productsFeed.error
  const menuLoading = productsFeed.loading

  if (!selectedTable && tables.length > 0) {
    // Sin mesa resuelta: nunca mostramos la lista de mesas (otro cliente
    // podría entrar a mesas ajenas). Solo un aviso para escanear el QR.
    return <div className="client-bg"><div className="phone-app">
      <header className="client-header"><Logo /></header>
      <div className="client-page">
        <p className="eyebrow">BIENVENIDO</p>
        <h1>{invalidQr ? 'Este código no corresponde a ninguna mesa' : 'Escanea el QR de tu mesa'}</h1>
        <p className="page-intro">
          {invalidQr
            ? 'El código escaneado ya no es válido o fue regenerado. Pide al personal un QR actualizado de tu mesa.'
            : 'Apunta la cámara al código QR de tu mesa para abrir su carta. Cada mesa tiene su propio código.'}
        </p>
      </div>
    </div></div>
  }

  return <div className="client-bg"><div className="phone-app">
    <header className="client-header"><Logo /><button className="client-table"><span>MESA</span><strong>{formatTableNumber(selectedTableNumber)}</strong></button></header>
    <div className="welcome"><div><p>Buenas,</p><h1>¿Qué se te antoja hoy?</h1></div><button aria-label="Solicitar atención" onClick={() => { setAttention(true); setAttentionSent(false) }} className="icon-button attention-bell"><Icon name="bell" /><span>Atención</span></button></div>
    {orderError && <div style={{ padding: '0 19px 10px' }}><ErrorBanner message={orderError} onClose={() => setOrderError(null)} /></div>}
    {tab === 'menu' && <>
      <div className="client-search"><Icon name="search" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar en la carta…" /></div>
      <div className="food-tabs">{categories.map((c) => <button key={c.id} className={activeCat === c.id ? 'active' : ''} onClick={() => setActiveCat(c.id)}>{c.name}</button>)}</div>
      {menuLoading ? <div className="loading-state"><div className="login-spinner" /><p>Cargando menú…</p></div> :
      menuError ? <div className="client-page"><p className="page-intro">No pudimos cargar la carta: {menuError}</p></div> :
      filteredProducts.length === 0 ? <div className="client-page"><p className="page-intro">No hay productos disponibles en este momento.</p></div> :
      <div className="client-products">{filteredProducts.map((d) => <article className={`${d.isBestseller ? 'is-bestseller' : ''}${d.isOnSale ? ' is-onsale' : ''}`} onClick={() => setDetail(d)} key={d.id}>{d.isOnSale && <span className="dish-flag sale">En oferta</span>}{!d.isOnSale && d.isBestseller && <span className="dish-flag best">Más pedido</span>}<img src={d.imageUrl || '/assets/chaufa.png'} /><h3>{d.name}</h3><p>{d.description}</p><div><strong>S/ {d.price.toFixed(2)}</strong><button className={`plus-btn${plusFx?.id === d.id ? ' fx' : ''}`} onClick={(e) => { e.stopPropagation(); addToCart(d) }}><Icon name="plus" />{plusFx && plusFx.id === d.id && <span key={plusFx.key} className="plus-fly">+1</span>}</button></div></article>)}</div>}
    </>}
    {tab === 'orders' && <div className="client-page"><p className="eyebrow">MESA {formatTableNumber(selectedTableNumber)}</p><h1>Mis pedidos</h1>
      {/* Solo pedidos activos de esta sesión: los pagados/cerrados se
          ocultan aquí (quedan en Administración, Ventas y reportes). */}
      {(() => {
        const visibleOrders = orders.filter((o) => !['paid', 'closed', 'cancelled'].includes(o.status))
        return visibleOrders.length === 0 ? <div className="empty-requests"><div><Icon name="bag" /></div><h3>Aún no tienes pedidos</h3><p>Cuando envíes un pedido, podrás seguir su estado aquí.</p></div> :
        visibleOrders.map((o) => <div className="client-order-card" key={o.id} style={{ marginBottom: 10 }}><div><span>PEDIDO #{o.id.slice(-4)}</span><b>{ORDER_STATUS_INFO[o.status]?.[0] ?? o.status}</b></div>
        <OrderTimer order={o} />
        <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0' }}>{o.items.map((item, i) => <li key={i} style={{ fontSize: 11, padding: '4px 0' }}><b>{item.quantity}×</b> {item.name}</li>)}</ul>
        <div className="order-total"><span>{o.items.reduce((s, i) => s + i.quantity, 0)} productos</span><strong>S/ {orderTotal(o).toFixed(2)}</strong></div>
        <button className="ticket-download" onClick={() => { void downloadTicket(o, selectedTableNumber, savedPriceMap) }}>
          <Icon name="download" size={14} /> Descargar ticket
        </button>
      </div>)
      })()}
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
          {REVIEW_KINDS.map((k) => <button key={k.id} className={reviewKind === k.id ? 'active' : ''} onClick={() => setReviewKind(k.id)}>{k.name}</button>)}
        </div>
        <label className="form-label">Tu comentario</label>
        <p className="review-guide">{REVIEW_GUIDES[reviewKind]}</p>
        <textarea value={reviewText} onChange={(e) => setReviewText(e.target.value)} placeholder="Cuéntanos qué ocurrió o cómo podemos mejorar…" />
        {reviewError && <div className="login-error" style={{ marginTop: 10 }}>{reviewError}</div>}
        <button className="client-submit" disabled={sendingReview || !rating || reviewText.trim().length < 3} onClick={handleSendReview}>{sendingReview ? 'Enviando…' : 'Enviar comentario privado'} <Icon name="arrow" /></button>
      </>}
    </div>}
    <nav className="client-nav" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
      <button className={tab === 'menu' ? 'active' : ''} onClick={() => setTab('menu')}><Icon name="grid" /><span>Menú</span></button>
      <button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')} style={{ position: 'relative' }}>
        <Icon name="bag" /><span>Mis pedidos</span>
        {activeOrders.length > 0 && <em style={{ position: 'absolute', top: 6, right: '50%', marginRight: -22, background: '#d96141', color: '#fff', borderRadius: 9, minWidth: 17, height: 17, display: 'grid', placeItems: 'center', fontSize: 9, fontWeight: 800, fontStyle: 'normal', padding: '0 4px' }}>{activeOrders.length}</em>}
      </button>
      <button className={tab === 'review' ? 'active' : ''} onClick={() => setTab('review')}><Icon name="message" /><span>Opinión</span></button>
    </nav>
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
          <button className="client-submit" onClick={() => setConfirmingOrder(true)} disabled={cart.length === 0 || sendingOrder}>Confirmar y enviar pedido</button>
          {confirmingOrder && <div className="order-confirm-box">
            <p>¿Confirmas tu pedido de <b>S/ {cartTotal.toFixed(2)}</b>?</p>
            <button className="client-submit" onClick={() => { setConfirmingOrder(false); void handleSendOrder() }} disabled={sendingOrder}>{sendingOrder ? 'Enviando…' : 'Enviar pedido'}</button>
            <button className="ghost" onClick={() => setConfirmingOrder(false)}>Cancelar</button>
          </div>}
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
    <Toast message={toastMsg} />
  </div></div>
}
