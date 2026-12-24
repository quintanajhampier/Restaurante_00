import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  getDocs,
  getDoc,
  serverTimestamp,
  runTransaction,
  increment,
  type Unsubscribe,
} from 'firebase/firestore'
import { db as dbNullable, auth as authNullable } from './firebase'
import type { Firestore } from 'firebase/firestore'
import type { Auth } from 'firebase/auth'
import type {
  MenuItem, Category, TableInfo, Order, ServiceRequest, OrderItem, Payment,
  Expense, Review, AttendanceRecord, Employee, ExpenseCategory, ReviewKind,
  TableCart,
} from '../types'
import { newTableToken, normalizeReviewKind } from '../types'

// La app solo monta las vistas de datos cuando firebaseInitError es null,
// por lo que estas instancias existen en todos los flujos que llegan aquí.
const db = dbNullable as Firestore
const auth = authNullable as Auth

function orderFromDoc(d: { id: string; data(): Record<string, unknown> }): Order {
  const data = d.data()
  return {
    id: d.id,
    tableId: data.tableId ?? '',
    clientId: data.clientId ?? '',
    items: data.items ?? [],
    totalAmount: data.totalAmount ?? 0,
    status: data.status ?? 'pending_review',
    notes: data.notes ?? '',
    createdAt: data.createdAt?.toMillis?.() ?? 0,
    acceptedAt: data.acceptedAt?.toMillis?.() ?? null,
    preparedAt: data.preparedAt?.toMillis?.() ?? null,
    deliveredAt: data.deliveredAt?.toMillis?.() ?? null,
    paymentMethod: (data.paymentMethod as Order['paymentMethod']) ?? null,
    paidAt: data.paidAt?.toMillis?.() ?? null,
    cashShiftId: data.cashShiftId ?? '',
  }
}

function orderError(err: unknown): Error {
  const code = (err as { code?: string })?.code ?? ''
  if (code === 'permission-denied') {
    return new Error('Permisos insuficientes para operar sobre pedidos. Verifica tu rol y las reglas de Firestore.')
  }
  if (code === 'unavailable' || code === 'failed-precondition') {
    return new Error('Sin conexión con el servidor. Revisa tu internet e inténtalo de nuevo.')
  }
  return err instanceof Error ? err : new Error('Error inesperado.')
}

function paymentError(err: unknown): Error {
  const code = (err as { code?: string })?.code ?? ''
  if (code === 'permission-denied') {
    return new Error('Permisos insuficientes para operar sobre pagos. Verifica tu rol y las reglas de Firestore.')
  }
  if (code === 'unavailable' || code === 'failed-precondition') {
    return new Error('Sin conexión con el servidor. Revisa tu internet e inténtalo de nuevo.')
  }
  return err instanceof Error ? err : new Error('Error inesperado.')
}

function mapSnapshot<T>(
  snap: { forEach: (cb: (d: { id: string; data(): Record<string, unknown> }) => void) => void },
  map: (d: { id: string; data(): Record<string, unknown> }) => T,
): T[] {
  const out: T[] = []
  snap.forEach((d) => out.push(map(d)))
  return out
}

// ------------------------------------------------------------------
// PRODUCTOS Y CATEGORÍAS
// ------------------------------------------------------------------

export function subscribeProducts(onData: (items: MenuItem[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'products'),
    (snap) => {
      const items: MenuItem[] = []
      snap.forEach((d) => {
        const data = d.data()
        items.push({
          id: d.id,
          name: data.name ?? '',
          description: data.description ?? '',
          price: data.price ?? 0,
          category: data.category ?? '',
          imageUrl: data.imageUrl ?? '',
          imagePublicId: data.imagePublicId ?? '',
          isAvailable: data.isAvailable ?? false,
          isBestseller: data.isBestseller ?? false,
          isOnSale: data.isOnSale ?? false,
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        })
      })
      items.sort((a, b) => a.name.localeCompare(b.name))
      onData(items)
    },
    (err) => {
      console.error('[products] listener error:', err)
      if (err.code === 'permission-denied') {
        onError?.('Tu cuenta no figura como personal activo en el restaurante. Pide al propietario que registre o active tu usuario en Equipo y permisos.')
        return
      }
      onError?.('No se pudieron cargar los productos. Sin conexión con el servidor.')
    })
}

export function subscribeAvailableProducts(onData: (items: MenuItem[]) => void, onError?: (msg: string) => void): Unsubscribe {
  const q = query(collection(db, 'products'), where('isAvailable', '==', true))
  return onSnapshot(q,
    (snap) => {
      const items: MenuItem[] = []
      snap.forEach((d) => {
        const data = d.data()
        items.push({
          id: d.id,
          name: data.name ?? '',
          description: data.description ?? '',
          price: data.price ?? 0,
          category: data.category ?? '',
          imageUrl: data.imageUrl ?? '',
          imagePublicId: data.imagePublicId ?? '',
          isAvailable: true,
          isBestseller: data.isBestseller ?? false,
          isOnSale: data.isOnSale ?? false,
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        })
      })
      items.sort((a, b) => a.name.localeCompare(b.name))
      onData(items)
    },
    (err) => {
      console.error('[products:available] listener error:', err)
      onError?.('No se pudieron cargar los productos disponibles.')
    })
}

export function subscribeCategories(onData: (cats: Category[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'categories'),
    (snap) => {
      const cats: Category[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return { id: d.id, name: data.name ?? '', order: data.order ?? 0 }
      })
      cats.sort((a, b) => a.order - b.order)
      onData(cats)
    },
    (err) => {
      console.error('[categories] listener error:', err)
      onError?.('No se pudieron cargar las categorías.')
    })
}

export async function createProduct(data: Omit<MenuItem, 'id' | 'createdAt'>): Promise<void> {
  await addDoc(collection(db, 'products'), {
    name: data.name,
    description: data.description,
    price: data.price,
    category: data.category,
    imageUrl: data.imageUrl,
    imagePublicId: data.imagePublicId,
    isAvailable: data.isAvailable,
    isBestseller: data.isBestseller,
    isOnSale: data.isOnSale,
    createdAt: serverTimestamp(),
  })
}

export async function updateProduct(id: string, data: Partial<Omit<MenuItem, 'id' | 'createdAt'>>): Promise<void> {
  const update: Record<string, unknown> = {}
  if (data.name !== undefined) update.name = data.name
  if (data.description !== undefined) update.description = data.description
  if (data.price !== undefined) update.price = data.price
  if (data.category !== undefined) update.category = data.category
  if (data.imageUrl !== undefined) update.imageUrl = data.imageUrl
  if (data.imagePublicId !== undefined) update.imagePublicId = data.imagePublicId
  if (data.isAvailable !== undefined) update.isAvailable = data.isAvailable
  if (data.isBestseller !== undefined) update.isBestseller = data.isBestseller
  if (data.isOnSale !== undefined) update.isOnSale = data.isOnSale
  await updateDoc(doc(db, 'products', id), update)
}

export async function deleteProduct(id: string): Promise<void> {
  await deleteDoc(doc(db, 'products', id))
}

export async function createCategory(name: string, order: number): Promise<void> {
  await addDoc(collection(db, 'categories'), { name, order })
}

export async function deleteCategory(id: string): Promise<void> {
  await deleteDoc(doc(db, 'categories', id))
}

// ------------------------------------------------------------------
// MESAS
// ------------------------------------------------------------------

export function subscribeTables(onData: (tables: TableInfo[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'tables'),
    (snap) => {
      const tables: TableInfo[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          number: data.number ?? d.id,
          status: data.status ?? 'free',
          seats: data.seats ?? 4,
          token: data.token ?? '',
          createdAt: data.createdAt?.toMillis?.() ?? 0,
          activeTicketId: (data.activeTicketId as string | null) ?? null,
        }
      })
      tables.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
      onData(tables)
    },
    (err) => {
      console.error('[tables] listener error:', err)
      onError?.('No se pudieron cargar las mesas.')
    })
}

export async function createTable(number: string, seats: number): Promise<void> {
  await addDoc(collection(db, 'tables'), {
    number,
    seats,
    token: newTableToken(),
    status: 'free',
    createdAt: serverTimestamp(),
  })
}

/**
 * Garantiza que cada mesa tenga token propio (mesas viejas no lo
 * tienen). Devuelve el token actual o el recién generado.
 */
export async function ensureTableToken(id: string, current: string): Promise<string> {
  if (current) return current
  const token = newTableToken()
  await updateDoc(doc(db, 'tables', id), { token })
  return token
}

/** Reemplaza el token de una mesa: invalida los QR ya impresos. */
export async function regenerateTableToken(id: string): Promise<string> {
  const token = newTableToken()
  await updateDoc(doc(db, 'tables', id), { token })
  return token
}

export async function updateTableStatus(id: string, status: TableInfo['status']): Promise<void> {
  await updateDoc(doc(db, 'tables', id), { status })
}

export async function deleteTable(id: string): Promise<void> {
  await deleteDoc(doc(db, 'tables', id))
}

// ------------------------------------------------------------------
// PEDIDOS
// ------------------------------------------------------------------

export function subscribeOrders(onData: (orders: Order[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'orders'),
    (snap) => {
      const orders = mapSnapshot(snap, orderFromDoc)
      orders.sort((a, b) => b.createdAt - a.createdAt)
      onData(orders)
    },
    (err) => {
      console.error('[orders] listener error:', err)
      onError?.('No se pudieron cargar los pedidos. ' + (err.code === 'permission-denied' ? 'Permisos insuficientes.' : 'Sin conexión.'))
    })
}

export function subscribeClientOrders(onData: (orders: Order[]) => void, onError?: (msg: string) => void): Unsubscribe {
  const uid = auth.currentUser?.uid
  if (!uid) {
    onData([])
    return () => {}
  }
  const q = query(collection(db, 'orders'), where('clientId', '==', uid))
  return onSnapshot(q,
    (snap) => {
      const orders = mapSnapshot(snap, orderFromDoc)
      orders.sort((a, b) => b.createdAt - a.createdAt)
      onData(orders)
    },
    (err) => {
      console.error('[orders:client] listener error:', err)
      onError?.('No se pudieron cargar tus pedidos.')
    })
}

/**
 * Crea un pedido SIN precios: el cliente solo envía productId,
 * cantidad y notas. Las reglas validan contra /products que cada
 * ítem exista, esté disponible y tenga cantidad válida. El importe
 * real lo calcula caja al cobrar, leyendo los productos de Firestore.
 */
export async function createOrder(tableId: string, items: OrderItem[], notes: string): Promise<string> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  if (items.length === 0) throw new Error('El pedido está vacío.')
  try {
    const docRef = await addDoc(collection(db, 'orders'), {
      tableId,
      clientId: uid,
      items: items.map((i) => ({ productId: i.productId, name: i.name, quantity: i.quantity, note: i.note ?? '' })),
      totalAmount: 0,
      status: 'pending_review',
      notes,
      createdAt: serverTimestamp(),
      acceptedAt: null,
      preparedAt: null,
      deliveredAt: null,
    })

    // Ticket activo en la mesa: referencia del pedido abierto que
    // ocupa la mesa. Caja lo limpia atómicamente al confirmar pago.
    try {
      await updateDoc(doc(db, 'tables', tableId), {
        activeTicketId: docRef.id,
        status: 'busy',
      })
    } catch {
      // La mesa ya tiene ticket o sin permiso: el pedido sigue válido;
      // Caja libera la mesa al cobrar.
    }
    return docRef.id
  } catch (err) {
    throw orderError(err)
  }
}

/**
 * Transición de estado validada. Cada rol solo puede ejecutar
 * sus propias transiciones (las reglas también lo fuerzan).
 */
export async function updateOrderStatus(id: string, status: Order['status']): Promise<void> {
  const update: Record<string, unknown> = { status }
  if (status === 'accepted') update.acceptedAt = serverTimestamp()
  if (status === 'ready') update.preparedAt = serverTimestamp()
  if (status === 'delivered') update.deliveredAt = serverTimestamp()
  try {
    await updateDoc(doc(db, 'orders', id), update)
  } catch (err) {
    throw orderError(err)
  }
}

// ------------------------------------------------------------------
// SOLICITUDES DE ATENCIÓN
// ------------------------------------------------------------------

export function subscribeServiceRequests(onData: (reqs: ServiceRequest[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'service_requests'),
    (snap) => {
      const reqs: ServiceRequest[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          tableId: data.tableId ?? '',
          tableNumber: data.tableNumber ?? '',
          clientId: data.clientId ?? '',
          request: data.request ?? '',
          comment: data.comment ?? '',
          status: data.status ?? 'pending',
          attendedBy: data.attendedBy ?? null,
          attendedAt: data.attendedAt?.toMillis?.() ?? null,
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        }
      })
      reqs.sort((a, b) => b.createdAt - a.createdAt)
      onData(reqs)
    },
    (err) => {
      console.error('[service_requests] listener error:', err)
      onError?.('No se pudieron cargar las solicitudes.')
    })
}

// Versión para el CLIENTE: consulta filtrada por su uid (las reglas
// solo le permiten leer sus propias solicitudes, así que escuchar la
// colección completa le daría "permission-denied").
export function subscribeClientServiceRequests(onData: (reqs: ServiceRequest[]) => void, onError?: (msg: string) => void): Unsubscribe {
  const uid = auth.currentUser?.uid
  if (!uid) {
    onData([])
    return () => {}
  }
  const q = query(collection(db, 'service_requests'), where('clientId', '==', uid))
  return onSnapshot(q,
    (snap) => {
      const reqs: ServiceRequest[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          tableId: data.tableId ?? '',
          tableNumber: data.tableNumber ?? '',
          clientId: data.clientId ?? '',
          request: data.request ?? '',
          comment: data.comment ?? '',
          status: data.status ?? 'pending',
          attendedBy: data.attendedBy ?? null,
          attendedAt: data.attendedAt?.toMillis?.() ?? null,
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        }
      })
      reqs.sort((a, b) => b.createdAt - a.createdAt)
      onData(reqs)
    },
    (err) => {
      console.error('[service_requests:client] listener error:', err)
      onError?.('No se pudieron cargar tus solicitudes.')
    })
}

export async function createServiceRequest(tableId: string, tableNumber: string, request: string, comment: string): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  await addDoc(collection(db, 'service_requests'), {
    tableId,
    tableNumber,
    clientId: uid,
    request,
    comment,
    status: 'pending',
    attendedBy: null,
    attendedAt: null,
    createdAt: serverTimestamp(),
  })
}

export async function updateServiceRequestStatus(id: string, status: ServiceRequest['status']): Promise<void> {
  const update: Record<string, unknown> = { status }
  if (status === 'attending' || status === 'done') {
    update.attendedBy = auth.currentUser?.uid ?? null
    update.attendedAt = serverTimestamp()
  }
  await updateDoc(doc(db, 'service_requests', id), update)
}

// ------------------------------------------------------------------
// PAGOS Y CAJA
// ------------------------------------------------------------------

export function subscribePayments(onData: (payments: Payment[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'payments'),
    (snap) => {
      const payments: Payment[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          orderId: data.orderId ?? '',
          clientId: data.clientId ?? '',
          amount: data.amount ?? 0,
          method: data.method ?? 'cash',
          status: data.status ?? 'pending_verification',
          reference: data.reference ?? '',
          proofUrl: data.proofUrl ?? null,
          verifiedBy: data.verifiedBy ?? null,
          verifiedAt: data.verifiedAt?.toMillis?.() ?? null,
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        }
      })
      payments.sort((a, b) => b.createdAt - a.createdAt)
      onData(payments)
    },
    (err) => {
      console.error('[payments] listener error:', err)
      onError?.('No se pudieron cargar los pagos. ' + (err.code === 'permission-denied' ? 'Permisos insuficientes.' : 'Sin conexión.'))
    })
}

/**
 * Cliente informa un pago. Queda PENDIENTE hasta que el personal
 * lo confirme. Nunca puede marcarse paid desde el cliente.
 */
export async function createPayment(orderId: string, amount: number, method: Payment['method'], reference: string): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  try {
    await addDoc(collection(db, 'payments'), {
      orderId,
      clientId: uid,
      amount,
      method,
      status: method === 'cash' ? 'pending' : 'pending_verification',
      reference,
      proofUrl: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt: serverTimestamp(),
    })
  } catch (err) {
    throw paymentError(err)
  }
}

/**
 * Cobro manual desde caja, ATÓMICO e IDEMPOTENTE.
 * Usa una transacción que lee los productos reales para calcular
 * el importe, verifica que el pedido no esté ya pagado, crea el
 * pago con ID determinista (cash_<orderId>) y actualiza el pedido.
 * Si el pedido ya tiene pago, la operación no hace nada.
 *
 * Si se pasan varios pedidos (cuenta consolidada de una mesa),
 * TODOS se cobran en la MISMA transacción: un pago por pedido con
 * ID determinista cash_<orderId> y cada pedido queda paid. Si
 * alguno ya está cobrado, la operación entera no hace nada.
 */
export async function registerCashPayment(
  orderIds: string[],
  method: 'cash' | 'yape' | 'other' = 'cash',
  reference = '',
  cashShiftId = '',
): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  if (orderIds.length === 0) return
  try {
    await runTransaction(db, async (tx) => {
      // 1) Lecturas: pedidos, pagos previos, productos y mesas.
      const orderRefs = orderIds.map((id) => doc(db, 'orders', id))
      const paymentRefs = orderIds.map((id) => doc(db, 'payments', `cash_${id}`))
      const [orderSnaps, paymentSnaps] = await Promise.all([
        Promise.all(orderRefs.map((r) => tx.get(r))),
        Promise.all(paymentRefs.map((r) => tx.get(r))),
      ])

      const orders: Order[] = []
      for (let i = 0; i < orderSnaps.length; i++) {
        if (!orderSnaps[i].exists()) throw new Error('El pedido no existe.')
        if (paymentSnaps[i].exists()) return // idempotente: ya cobrado
        const order = orderFromDoc(orderSnaps[i])
        if (order.status === 'paid') throw new Error('Este pedido ya está pagado.')
        orders.push(order)
      }

      // Importes desde los datos reales de /products
      const productIds = [...new Set(orders.flatMap((o) => o.items.map((i) => i.productId)))]
      const productSnaps = await Promise.all(productIds.map((pid) => tx.get(doc(db, 'products', pid))))
      const prices = new Map<string, number>()
      productSnaps.forEach((s) => {
        if (s.exists()) prices.set(s.id, (s.data().price as number) ?? 0)
      })

      // Mesas involucradas (se liberan al cerrar el cobro)
      const tableIds = [...new Set(orders.map((o) => o.tableId).filter(Boolean))]
      const tableRefs = tableIds.map((id) => doc(db, 'tables', id))
      const tableSnaps = await Promise.all(tableRefs.map((r) => tx.get(r)))

      // 2) Escrituras: pago + cierre de cada pedido, y liberación de mesas.
      orders.forEach((order, i) => {
        const total = order.items.reduce((sum, it) => sum + (prices.get(it.productId) ?? 0) * it.quantity, 0)
        tx.set(paymentRefs[i], {
          orderId: order.id,
          clientId: order.clientId,
          amount: total,
          method,
          status: 'paid',
          reference: reference || (method === 'cash' ? 'Efectivo en caja' : method === 'yape' ? 'Yape en caja' : 'Pago registrado en caja'),
          proofUrl: null,
          verifiedBy: uid,
          verifiedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        })
        tx.update(orderRefs[i], {
          status: 'paid',
          paymentMethod: method,
          paidAt: serverTimestamp(),
          cashShiftId,
        })
      })
      tableRefs.forEach((ref, i) => {
        if (tableSnaps[i]?.exists()) {
          tx.update(ref, { status: 'free', activeTicketId: null, updatedAt: serverTimestamp() })
        }
      })
    })
  } catch (err) {
    if (err instanceof Error && err.message.includes('ya está pagado')) throw err
    throw paymentError(err)
  }
}


/**
 * Verificación de un comprobante Yape: atómica e idempotente.
 * Aprueba: marca el pago como paid y cierra el pedido.
 * Rechaza: marca el pago como rejected (el pedido sigue abierto).
 */
export async function verifyPayment(id: string, status: 'paid' | 'rejected'): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  try {
    await runTransaction(db, async (tx) => {
      const paymentRef = doc(db, 'payments', id)
      const paymentSnap = await tx.get(paymentRef)
      if (!paymentSnap.exists()) throw new Error('El pago no existe.')
      const payment = paymentSnap.data()
      if (payment.status === 'paid') return // idempotente
      if (payment.status !== 'pending_verification') throw new Error('Este pago ya fue procesado.')

      // Lecturas antes de las escrituras (requisito de transacciones)
      const isApproval = status === 'paid' && typeof payment.orderId === 'string'
      const orderRef = isApproval ? doc(db, 'orders', payment.orderId as string) : null
      const orderSnap = orderRef ? await tx.get(orderRef) : null
      const tableRef = orderSnap?.exists() && orderSnap.data().tableId
        ? doc(db, 'tables', orderSnap.data().tableId as string)
        : null
      const tableSnap = tableRef ? await tx.get(tableRef) : null

      tx.update(paymentRef, {
        status,
        verifiedBy: uid,
        verifiedAt: serverTimestamp(),
      })

      if (orderRef && isApproval) {
        tx.update(orderRef, { status: 'paid' })

        // Cierre de mesa atómico: la mesa queda LIBRE y sin ticket
        if (tableRef && tableSnap?.exists()) {
          tx.update(tableRef, {
            status: 'free',
            activeTicketId: null,
            updatedAt: serverTimestamp(),
          })
        }
      }
    })
  } catch (err) {
    if (err instanceof Error && (err.message.includes('procesado') || err.message.includes('no existe'))) throw err
    throw paymentError(err)
  }
}
// ------------------------------------------------------------------
// GASTOS E INSUMOS
// ------------------------------------------------------------------

export function subscribeExpenses(onData: (expenses: Expense[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'expenses'),
    (snap) => {
      const expenses: Expense[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          date: data.date ?? '',
          description: data.description ?? '',
          supplier: data.supplier ?? '',
          ingredient: data.ingredient ?? '',
          quantity: data.quantity ?? '',
          unitCost: data.unitCost ?? 0,
          total: data.total ?? 0,
          category: data.category ?? 'otros',
          photoUrl: data.photoUrl ?? '',
          photoPublicId: data.photoPublicId ?? '',
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        }
      })
      expenses.sort((a, b) => b.createdAt - a.createdAt)
      onData(expenses)
    },
    (err) => {
      console.error('[expenses] listener error:', err)
      onError?.('No se pudieron cargar los gastos.')
    })
}

export async function createExpense(data: Omit<Expense, 'id' | 'createdAt'>): Promise<void> {
  await addDoc(collection(db, 'expenses'), { ...data, createdAt: serverTimestamp() })
}

export async function deleteExpense(id: string): Promise<void> {
  await deleteDoc(doc(db, 'expenses', id))
}

// ------------------------------------------------------------------
// RESEÑAS PRIVADAS
// ------------------------------------------------------------------

export function subscribeReviews(onData: (reviews: Review[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'reviews'),
    (snap) => {
      const reviews: Review[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          clientId: data.clientId ?? '',
          tableNumber: data.tableNumber ?? '',
          kind: normalizeReviewKind(data.kind ?? 'Sugerencias'),
          rating: data.rating ?? 0,
          message: data.message ?? '',
          status: data.status ?? 'pendiente',
          adminResponse: data.adminResponse ?? null,
          solution: data.solution ?? null,
          isRead: data.isRead ?? false,
          createdAt: data.createdAt?.toMillis?.() ?? 0,
          updatedAt: data.updatedAt?.toMillis?.() ?? null,
        }
      })
      reviews.sort((a, b) => b.createdAt - a.createdAt)
      onData(reviews)
    },
    (err) => {
      console.error('[reviews] listener error:', err)
      onError?.('No se pudieron cargar las reseñas.')
    })
}

/**
 * El cliente envía una reseña PRIVADA. Los precios no aplican;
 * se guarda la mesa, tipo, puntuación y comentario.
 */
export async function createReview(tableNumber: string, kind: ReviewKind, rating: number, message: string): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  try {
    await addDoc(collection(db, 'reviews'), {
      clientId: uid,
      tableNumber,
      kind,
      rating,
      message,
      status: 'pendiente',
      adminResponse: null,
      solution: null,
      createdAt: serverTimestamp(),
    })
  } catch (err) {
    // Log del error real de Firestore para diagnosticar rechazos de
    // reglas (p. ej. si "Críticas constructivas" sigue siendo bloqueado).
    console.error('[reviews] envío de reseña falló:', err)
    const code = (err as { code?: string })?.code ?? ''
    if (code === 'permission-denied') {
      throw new Error(`Permisos insuficientes para enviar la reseña (${kind}). Publica las reglas actualizadas que aceptan los 5 tipos de comentario.`)
    }
    throw err instanceof Error ? err : new Error('Error al enviar la reseña.')
  }
}

/** Marca una reseña como leída o no leída (administración). */
export async function setReviewRead(id: string, isRead: boolean): Promise<void> {
  await updateDoc(doc(db, 'reviews', id), { isRead, updatedAt: serverTimestamp() })
}

export async function deleteReview(id: string): Promise<void> {
  await deleteDoc(doc(db, 'reviews', id))
}

// ------------------------------------------------------------------
// EQUIPO (EMPLEADOS) Y ASISTENCIA
// ------------------------------------------------------------------

export function subscribeEmployees(onData: (employees: Employee[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'employees'),
    (snap) => {
      const employees: Employee[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          uid: d.id,
          email: data.email ?? '',
          fullName: data.fullName ?? '',
          role: data.role ?? 'waiter',
          status: data.status ?? 'inactive',
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        }
      })
      employees.sort((a, b) => a.fullName.localeCompare(b.fullName))
      onData(employees)
    },
    (err) => {
      console.error('[employees] listener error:', err)
      onError?.('No se pudo cargar el equipo. ' + (err.code === 'permission-denied' ? 'Se requiere rol propietario.' : 'Sin conexión.'))
    })
}

export async function updateEmployeeStatus(uid: string, status: Employee['status']): Promise<void> {
  await updateDoc(doc(db, 'employees', uid), { status })
}

/**
 * Registra entrada del trabajador autenticado. Idempotente por
 * fecha: si ya existe un registro abierto del día, no duplica.
 */
export async function checkIn(): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  const today = new Date().toLocaleDateString('en-CA') // YYYY-MM-DD en zona local
  const q = query(collection(db, 'attendance'), where('employeeId', '==', uid), where('date', '==', today))
  const existing = await getDocs(q)
  if (!existing.empty) throw new Error('Ya registraste tu entrada hoy.')
  // Nombre desde su propio documento de empleado
  const empSnap = await getDoc(doc(db, 'employees', uid))
  const name = empSnap.exists() ? ((empSnap.data().fullName as string) ?? '') : ''
  await addDoc(collection(db, 'attendance'), {
    employeeId: uid,
    employeeName: name,
    date: today,
    checkInAt: serverTimestamp(),
    checkOutAt: null,
  })
}

/**
 * Registra salida sobre el registro abierto del día.
 */
export async function checkOut(): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  const today = new Date().toLocaleDateString('en-CA')
  const q = query(collection(db, 'attendance'), where('employeeId', '==', uid), where('date', '==', today))
  const open = await getDocs(q)
  if (open.empty) throw new Error('No tienes una entrada registrada hoy.')
  const record = open.docs.find((d) => !d.data().checkOutAt)
  if (!record) throw new Error('Ya registraste tu salida hoy.')
  await updateDoc(record.ref, { checkOutAt: serverTimestamp() })
}

export function subscribeAttendance(onData: (records: AttendanceRecord[]) => void, onError?: (msg: string) => void): Unsubscribe {
  // Roles sin nivel administrador no pueden leer la colección completa
  // (las reglas lo impiden): caen a un resumen de sus propios registros
  // en lugar de llenar la consola de errores de permisos.
  return onSnapshot(collection(db, 'attendance'),
    (snap) => {
      const records: AttendanceRecord[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          employeeId: data.employeeId ?? '',
          employeeName: data.employeeName ?? '',
          date: data.date ?? '',
          checkInAt: data.checkInAt?.toMillis?.() ?? 0,
          checkOutAt: data.checkOutAt?.toMillis?.() ?? null,
        }
      })
      records.sort((a, b) => b.checkInAt - a.checkInAt)
      onData(records)
    },
    (err) => {
      const code = (err as { code?: string })?.code ?? ''
      if (code === 'permission-denied') {
        const uid = auth.currentUser?.uid
        if (!uid) {
          onData([])
          return
        }
        onSnapshot(query(collection(db, 'attendance'), where('employeeId', '==', uid)),
          (snap) => {
            const records: AttendanceRecord[] = mapSnapshot(snap, (d) => {
              const data = d.data()
              return {
                id: d.id,
                employeeId: data.employeeId ?? '',
                employeeName: data.employeeName ?? '',
                date: data.date ?? '',
                checkInAt: data.checkInAt?.toMillis?.() ?? 0,
                checkOutAt: data.checkOutAt?.toMillis?.() ?? null,
              }
            })
            records.sort((a, b) => b.checkInAt - a.checkInAt)
            onData(records)
          },
          () => onError?.('No se pudo cargar la asistencia.'))
        return
      }
      console.error('[attendance] listener error:', err)
      onError?.('No se pudo cargar la asistencia.')
    })
}

// ------------------------------------------------------------------
// CARRITO POR MESA — /mesas/mesa_{numero}
// ------------------------------------------------------------------
// El carrito sin enviar del comensal vive en Firestore, no solo en
// su navegador: si se sale y vuelve a escanear el QR de la mesa,
// recupera automáticamente lo que había elegido.

function mesaDocId(tableNumber: string): string {
  return `mesa_${tableNumber.trim()}`
}

function itemsFromData(raw: unknown): OrderItem[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((i): i is OrderItem =>
    !!i && typeof i === 'object'
    && typeof (i as OrderItem).productId === 'string'
    && typeof (i as OrderItem).name === 'string'
    && typeof (i as OrderItem).quantity === 'number',
  )
}

export function subscribeTableCart(tableNumber: string, onData: (items: OrderItem[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(doc(db, 'mesas', mesaDocId(tableNumber)),
    (snap) => {
      if (!snap.exists()) {
        onData([])
        return
      }
      onData(itemsFromData(snap.data().items))
    },
    (err) => {
      console.error('[mesas:cart] listener error:', err)
      onError?.('No se pudo recuperar el carrito guardado de la mesa.')
    })
}

export async function saveTableCart(tableNumber: string, items: OrderItem[]): Promise<void> {
  await setDoc(doc(db, 'mesas', mesaDocId(tableNumber)), {
    tableNumber,
    items: items.map((i) => ({ productId: i.productId, name: i.name, price: i.price, quantity: i.quantity, note: i.note ?? '' })),
    updatedAt: serverTimestamp(),
  })
}

export async function clearTableCart(tableNumber: string): Promise<void> {
  await deleteDoc(doc(db, 'mesas', mesaDocId(tableNumber)))
}

export function subscribeTableCarts(onData: (carts: TableCart[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(collection(db, 'mesas'),
    (snap) => {
      const carts: TableCart[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          tableNumber: data.tableNumber ?? '',
          items: itemsFromData(data.items),
          updatedAt: data.updatedAt?.toMillis?.() ?? 0,
        }
      })
      onData(carts)
    },
    (err) => {
      console.error('[mesas] listener error:', err)
      onError?.('No se pudieron cargar los carritos de mesa.')
    })
}

export { increment }
