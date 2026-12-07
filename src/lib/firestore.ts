import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  getDoc,
  serverTimestamp,
  type Unsubscribe,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore'
import { db as dbNullable, auth as authNullable } from './firebase'
import type { Firestore } from 'firebase/firestore'
import {
  createOrderOnServer,
  createPaymentOnServer,
  registerCashPaymentOnServer,
  verifyPaymentOnServer,
  createEmployeeOnServer,
} from './backend'
import type { Auth } from 'firebase/auth'
import type {
  MenuItem, Category, TableInfo, Order, ServiceRequest, OrderItem, Payment,
  Expense, Review, AttendanceRecord, Employee, ExpenseCategory, ReviewKind, ReviewStatus,
} from '../types'

// La app solo monta las vistas de datos cuando firebaseInitError es null,
// por lo que estas instancias existen en todos los flujos que llegan aquí.
const db = dbNullable as Firestore
const auth = authNullable as Auth

function timestampToMillis(value: unknown): number | null {
  if (!value || typeof value !== 'object' || !('toMillis' in value)) return null
  const toMillis = (value as { toMillis?: unknown }).toMillis
  return typeof toMillis === 'function' ? (toMillis as () => number)() : null
}

function orderFromDoc(d: QueryDocumentSnapshot<DocumentData>): Order {
  const data = d.data()
  const rawItems = Array.isArray(data.items) ? data.items : []
  const items: OrderItem[] = rawItems.flatMap((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    const item = raw as Record<string, unknown>
    if (typeof item.productId !== 'string' || !Number.isInteger(item.quantity) || (item.quantity as number) < 1) return []
    return [{
      productId: item.productId,
      name: typeof item.name === 'string' ? item.name : 'Producto',
      price: typeof item.price === 'number' && Number.isFinite(item.price) ? item.price : 0,
      quantity: item.quantity as number,
      note: typeof item.note === 'string' ? item.note : '',
    }]
  })
  const validStatuses: Order['status'][] = [
    'pending_review', 'accepted', 'preparing', 'ready', 'delivered',
    'pending_payment', 'paid', 'cancelled',
  ]
  const createdAt = timestampToMillis(data.createdAt)
  return {
    id: d.id,
    tableId: typeof data.tableId === 'string' ? data.tableId : '',
    clientId: typeof data.clientId === 'string' ? data.clientId : '',
    items,
    totalAmount: typeof data.totalAmount === 'number' && Number.isFinite(data.totalAmount) ? data.totalAmount : 0,
    status: validStatuses.includes(data.status) ? data.status : 'pending_review',
    notes: typeof data.notes === 'string' ? data.notes : '',
    createdAt: createdAt ?? 0,
    acceptedAt: timestampToMillis(data.acceptedAt),
    preparedAt: timestampToMillis(data.preparedAt),
    deliveredAt: timestampToMillis(data.deliveredAt),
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
  snap: QuerySnapshot<DocumentData>,
  map: (d: QueryDocumentSnapshot<DocumentData>) => T,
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
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        })
      })
      items.sort((a, b) => a.name.localeCompare(b.name))
      onData(items)
    },
    (err) => {
      console.error('[products] listener error:', err)
      onError?.('No se pudieron cargar los productos. ' + (err.code === 'permission-denied' ? 'Permisos insuficientes.' : 'Sin conexión.'))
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
          createdAt: data.createdAt?.toMillis?.() ?? 0,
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
    status: 'free',
    createdAt: serverTimestamp(),
  })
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
  return onSnapshot(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(500)),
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
  const q = query(collection(db, 'orders'), where('clientId', '==', uid), orderBy('createdAt', 'desc'), limit(100))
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
  if (items.length === 0) throw new Error('El pedido está vacío.')
  try {
    const result = await createOrderOnServer(
      tableId,
      items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        note: item.note ?? '',
      })),
      notes,
    )
    return result.orderId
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

function serviceRequestFromDoc(d: QueryDocumentSnapshot<DocumentData>): ServiceRequest {
  const data = d.data()
  return {
    id: d.id,
    tableId: typeof data.tableId === 'string' ? data.tableId : '',
    tableNumber: typeof data.tableNumber === 'string' ? data.tableNumber : '',
    clientId: typeof data.clientId === 'string' ? data.clientId : '',
    request: typeof data.request === 'string' ? data.request : '',
    comment: typeof data.comment === 'string' ? data.comment : '',
    status: data.status === 'attending' || data.status === 'done' ? data.status : 'pending',
    attendedBy: typeof data.attendedBy === 'string' ? data.attendedBy : null,
    attendedAt: data.attendedAt && typeof data.attendedAt === 'object' && 'toMillis' in data.attendedAt
      ? (data.attendedAt as { toMillis: () => number }).toMillis() : null,
    createdAt: data.createdAt && typeof data.createdAt === 'object' && 'toMillis' in data.createdAt
      ? (data.createdAt as { toMillis: () => number }).toMillis() : 0,
  }
}

function listenServiceRequests(
  source: Query<DocumentData>,
  onData: (reqs: ServiceRequest[]) => void,
  onError?: (msg: string) => void,
): Unsubscribe {
  return onSnapshot(source,
    (snap) => {
      const reqs = mapSnapshot(snap, serviceRequestFromDoc)
      reqs.sort((a, b) => b.createdAt - a.createdAt)
      onData(reqs)
    },
    (err) => {
      console.error('[service_requests] listener error:', err)
      onError?.('No se pudieron cargar las solicitudes.')
    })
}

export function subscribeServiceRequests(onData: (reqs: ServiceRequest[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return listenServiceRequests(query(collection(db, 'service_requests'), orderBy('createdAt', 'desc'), limit(300)), onData, onError)
}

/** La consulta queda limitada al UID del cliente; las reglas no son filtros. */
export function subscribeClientServiceRequests(
  uid: string,
  onData: (reqs: ServiceRequest[]) => void,
  onError?: (msg: string) => void,
): Unsubscribe {
  const q = query(collection(db, 'service_requests'), where('clientId', '==', uid), orderBy('createdAt', 'desc'), limit(100))
  return listenServiceRequests(q, onData, onError)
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
  return onSnapshot(query(collection(db, 'payments'), orderBy('createdAt', 'desc'), limit(500)),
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
export async function createPayment(
  orderId: string,
  _amount: number,
  method: Payment['method'],
  reference: string,
): Promise<void> {
  try {
    await createPaymentOnServer(orderId, method, reference)
  } catch (err) {
    throw paymentError(err)
  }
}

export async function registerCashPayment(orderId: string): Promise<void> {
  try {
    await registerCashPaymentOnServer(orderId)
  } catch (err) {
    throw paymentError(err)
  }
}

export async function verifyPayment(id: string, status: 'paid' | 'rejected'): Promise<void> {
  try {
    await verifyPaymentOnServer(id, status)
  } catch (err) {
    throw paymentError(err)
  }
}
// GASTOS E INSUMOS
// ------------------------------------------------------------------

export function subscribeExpenses(onData: (expenses: Expense[]) => void, onError?: (msg: string) => void): Unsubscribe {
  return onSnapshot(query(collection(db, 'expenses'), orderBy('createdAt', 'desc'), limit(500)),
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
  return onSnapshot(query(collection(db, 'reviews'), orderBy('createdAt', 'desc'), limit(500)),
    (snap) => {
      const reviews: Review[] = mapSnapshot(snap, (d) => {
        const data = d.data()
        return {
          id: d.id,
          clientId: data.clientId ?? '',
          tableNumber: data.tableNumber ?? '',
          kind: data.kind ?? 'comentario',
          rating: data.rating ?? 0,
          message: data.message ?? '',
          status: data.status ?? 'pendiente',
          adminResponse: data.adminResponse ?? null,
          solution: data.solution ?? null,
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
    const code = (err as { code?: string })?.code ?? ''
    if (code === 'permission-denied') throw new Error('Permisos insuficientes para enviar la reseña.')
    throw err instanceof Error ? err : new Error('Error al enviar la reseña.')
  }
}

export async function updateReview(id: string, data: { status: ReviewStatus; adminResponse?: string; solution?: string }): Promise<void> {
  const update: Record<string, unknown> = { status, updatedAt: serverTimestamp() }
  if (data.adminResponse !== undefined) update.adminResponse = data.adminResponse
  if (data.solution !== undefined) update.solution = data.solution
  await updateDoc(doc(db, 'reviews', id), update)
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

export async function createEmployeeRecord(
  fullName: string,
  email: string,
  role: Exclude<Employee['role'], 'owner'>,
): Promise<{ email: string; passwordResetLink: string }> {
  return await createEmployeeOnServer(fullName, email, role)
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
  return onSnapshot(query(collection(db, 'attendance'), orderBy('checkInAt', 'desc'), limit(500)),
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
      console.error('[attendance] listener error:', err)
      onError?.('No se pudo cargar la asistencia.')
    })
}
