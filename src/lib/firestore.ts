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
  serverTimestamp,
  orderBy,
  getDoc,
  type Unsubscribe,
} from 'firebase/firestore'
import { db as dbNullable, auth as authNullable } from './firebase'
import type { Firestore } from 'firebase/firestore'
import type { Auth } from 'firebase/auth'
import type { MenuItem, Category, TableInfo, Order, ServiceRequest, OrderItem, Payment } from '../types'

// La app solo monta las vistas de datos cuando firebaseInitError es null,
// por lo que estas instancias existen en todos los flujos que llegan aquí.
const db = dbNullable as Firestore
const auth = authNullable as Auth

export function subscribeProducts(onData: (items: MenuItem[]) => void): Unsubscribe {
  return onSnapshot(collection(db, 'products'), (snap) => {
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
  })
}

export function subscribeAvailableProducts(onData: (items: MenuItem[]) => void): Unsubscribe {
  const q = query(collection(db, 'products'), where('isAvailable', '==', true))
  return onSnapshot(q, (snap) => {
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
  })
}

export function subscribeCategories(onData: (cats: Category[]) => void): Unsubscribe {
  return onSnapshot(collection(db, 'categories'), (snap) => {
    const cats: Category[] = []
    snap.forEach((d) => {
      const data = d.data()
      cats.push({ id: d.id, name: data.name ?? '', order: data.order ?? 0 })
    })
    cats.sort((a, b) => a.order - b.order)
    onData(cats)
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

export function subscribeTables(onData: (tables: TableInfo[]) => void): Unsubscribe {
  return onSnapshot(collection(db, 'tables'), (snap) => {
    const tables: TableInfo[] = []
    snap.forEach((d) => {
      const data = d.data()
      tables.push({
        id: d.id,
        number: data.number ?? d.id,
        status: data.status ?? 'free',
        seats: data.seats ?? 4,
        createdAt: data.createdAt?.toMillis?.() ?? 0,
      })
    })
    tables.sort((a, b) => a.number.localeCompare(b.number))
    onData(tables)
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

export function subscribeOrders(onData: (orders: Order[]) => void): Unsubscribe {
  return onSnapshot(collection(db, 'orders'), (snap) => {
    const orders: Order[] = []
    snap.forEach((d) => {
      const data = d.data()
      orders.push({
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
      })
    })
    orders.sort((a, b) => b.createdAt - a.createdAt)
    onData(orders)
  })
}

export function subscribeClientOrders(onData: (orders: Order[]) => void): Unsubscribe {
  const uid = auth.currentUser?.uid
  if (!uid) {
    onData([])
    return () => {}
  }
  const q = query(collection(db, 'orders'), where('clientId', '==', uid))
  return onSnapshot(q, (snap) => {
    const orders: Order[] = []
    snap.forEach((d) => {
      const data = d.data()
      orders.push({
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
      })
    })
    orders.sort((a, b) => b.createdAt - a.createdAt)
    onData(orders)
  })
}

export async function createOrder(tableId: string, items: OrderItem[], notes: string): Promise<string> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  if (items.length === 0) throw new Error('El pedido está vacío.')
  const totalAmount = items.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const docRef = await addDoc(collection(db, 'orders'), {
    tableId,
    clientId: uid,
    items,
    totalAmount,
    status: 'pending_review',
    notes,
    createdAt: serverTimestamp(),
  })
  return docRef.id
}

export async function updateOrderStatus(id: string, status: Order['status']): Promise<void> {
  const update: Record<string, unknown> = { status }
  if (status === 'preparing') update.preparedAt = serverTimestamp()
  await updateDoc(doc(db, 'orders', id), update)
}

export function subscribeServiceRequests(onData: (reqs: ServiceRequest[]) => void): Unsubscribe {
  return onSnapshot(collection(db, 'service_requests'), (snap) => {
    const reqs: ServiceRequest[] = []
    snap.forEach((d) => {
      const data = d.data()
      reqs.push({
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
      })
    })
    reqs.sort((a, b) => b.createdAt - a.createdAt)
    onData(reqs)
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

export async function createPayment(orderId: string, amount: number, method: Payment['method'], reference: string, proofUrl: string | null): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  await setDoc(doc(collection(db, 'payments')), {
    orderId,
    clientId: uid,
    amount,
    method,
    status: 'pending_verification',
    reference,
    proofUrl,
    verifiedBy: null,
    verifiedAt: null,
    createdAt: serverTimestamp(),
  })
}

export function subscribePayments(onData: (payments: Payment[]) => void): Unsubscribe {
  return onSnapshot(collection(db, 'payments'), (snap) => {
    const payments: Payment[] = []
    snap.forEach((d) => {
      const data = d.data()
      payments.push({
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
      })
    })
    payments.sort((a, b) => b.createdAt - a.createdAt)
    onData(payments)
  })
}

export async function verifyPayment(id: string, status: 'paid' | 'rejected'): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  await updateDoc(doc(db, 'payments', id), {
    status,
    verifiedBy: uid,
    verifiedAt: serverTimestamp(),
  })
}

export async function registerCashPayment(orderId: string, amount: number): Promise<void> {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No hay usuario autenticado.')
  await setDoc(doc(collection(db, 'payments')), {
    orderId,
    clientId: uid,
    amount,
    method: 'cash',
    status: 'paid',
    reference: 'Efectivo en caja',
    proofUrl: null,
    verifiedBy: uid,
    verifiedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  })
  await updateDoc(doc(db, 'orders', orderId), { status: 'paid' })
}

