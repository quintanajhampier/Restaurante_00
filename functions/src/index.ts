import { createHash, randomBytes } from 'node:crypto'
import { initializeApp } from 'firebase-admin/app'
import { getAuth, type UserRecord } from 'firebase-admin/auth'
import { FieldValue, getFirestore, type Transaction } from 'firebase-admin/firestore'
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https'

initializeApp()

const db = getFirestore()
const REGION = 'southamerica-east1'
const MAX_ORDER_LINES = 10
const MAX_ITEM_QUANTITY = 20

const ACTIVE_ORDER_STATUSES = ['pending_review', 'accepted', 'preparing', 'ready', 'delivered', 'pending_payment'] as const

async function tableStatusAfterOrderChange(
  tx: Transaction,
  tableId: string,
  changedOrderId: string,
  nextStatus?: string,
): Promise<'free' | 'busy' | 'prep' | 'ready' | 'due'> {
  const activeQuery = db.collection('orders')
    .where('tableId', '==', tableId)
    .where('status', 'in', [...ACTIVE_ORDER_STATUSES])
  const activeSnapshot = await tx.get(activeQuery)
  const statuses = activeSnapshot.docs
    .filter((document) => document.id !== changedOrderId)
    .map((document) => String(document.data().status))
  if (nextStatus && ACTIVE_ORDER_STATUSES.includes(nextStatus as typeof ACTIVE_ORDER_STATUSES[number])) {
    statuses.push(nextStatus)
  }

  if (statuses.some((status) => status === 'delivered' || status === 'pending_payment')) return 'due'
  if (statuses.includes('ready')) return 'ready'
  if (statuses.includes('preparing')) return 'prep'
  if (statuses.some((status) => status === 'accepted' || status === 'pending_review')) return 'busy'
  return 'free'
}

type StaffRole = 'owner' | 'admin' | 'cashier' | 'kitchen' | 'waiter'
type PaymentMethod = 'cash' | 'yape'

function requireUid(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Debes iniciar sesión.')
  return uid
}

function requireClient(request: CallableRequest<unknown>): string {
  const uid = requireUid(request)
  const provider = (request.auth?.token.firebase as { sign_in_provider?: string } | undefined)?.sign_in_provider
  if (provider !== 'anonymous') {
    throw new HttpsError('permission-denied', 'Esta operación solo está disponible para clientes.')
  }
  return uid
}

async function requireStaff(
  request: CallableRequest<unknown>,
  allowedRoles: StaffRole[],
): Promise<{ uid: string; role: StaffRole }> {
  const uid = requireUid(request)
  const provider = (request.auth?.token.firebase as { sign_in_provider?: string } | undefined)?.sign_in_provider
  if (provider === 'anonymous') throw new HttpsError('permission-denied', 'No tienes permisos de personal.')
  const employee = await db.collection('employees').doc(uid).get()
  const data = employee.data()
  const validRoles: StaffRole[] = ['owner', 'admin', 'cashier', 'kitchen', 'waiter']
  if (!employee.exists || data?.status !== 'active' || !validRoles.includes(data?.role)) {
    throw new HttpsError('permission-denied', 'Tu cuenta no tiene un rol activo.')
  }
  const role = data.role as StaffRole
  if (!allowedRoles.includes(role)) throw new HttpsError('permission-denied', 'Tu rol no puede realizar esta operación.')
  return { uid, role }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpsError('invalid-argument', 'Los datos enviados no son válidos.')
  }
  return value as Record<string, unknown>
}

function moneyToCents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new HttpsError('failed-precondition', 'El pedido contiene un precio inválido.')
  }
  return Math.round(value * 100)
}

function centsToMoney(value: number): number {
  return Number((value / 100).toFixed(2))
}

function hashTableToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

async function requireValidTableToken(tableId: string, token: string) {
  if (!token || token.length < 32 || token.length > 160) {
    throw new HttpsError('permission-denied', 'Escanea el código QR válido de tu mesa.')
  }
  const tableSnap = await db.collection('tables').doc(tableId).get()
  const expectedHash = tableSnap.data()?.qrTokenHash
  if (!tableSnap.exists || typeof expectedHash !== 'string' || hashTableToken(token) !== expectedHash) {
    throw new HttpsError('permission-denied', 'El código QR no es válido o fue renovado. Escanea el QR actualizado de tu mesa.')
  }
  return tableSnap
}

async function priceOrderSnapshot(
  tx: Transaction,
  order: Record<string, unknown>,
): Promise<{ items: Array<{ productId: string; name: string; price: number; quantity: number; note: string }>; amount: number }> {
  if (!Array.isArray(order.items) || order.items.length < 1 || order.items.length > MAX_ORDER_LINES) {
    throw new HttpsError('failed-precondition', 'El pedido no contiene productos válidos.')
  }

  const items: Array<{ productId: string; name: string; price: number; quantity: number; note: string }> = []
  let totalCents = 0

  for (const raw of order.items) {
    const item = asRecord(raw)
    const productId = typeof item.productId === 'string' ? item.productId : ''
    const quantity = item.quantity
    if (!productId || !Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > MAX_ITEM_QUANTITY) {
      throw new HttpsError('failed-precondition', 'El pedido contiene una línea inválida.')
    }

    let name = typeof item.name === 'string' ? item.name : ''
    let priceValue: unknown = item.price
    if (typeof priceValue !== 'number' || !Number.isFinite(priceValue) || priceValue <= 0) {
      const productSnap = await tx.get(db.collection('products').doc(productId))
      const product = productSnap.data()
      if (!productSnap.exists || typeof product?.price !== 'number') {
        throw new HttpsError('failed-precondition', 'No es posible calcular un producto antiguo sin precio guardado.')
      }
      priceValue = product.price
      name = String(product.name ?? name ?? 'Producto')
    }
    const priceCents = moneyToCents(priceValue)
    if (priceCents <= 0) throw new HttpsError('failed-precondition', 'El pedido contiene un precio inválido.')
    totalCents += priceCents * (quantity as number)
    items.push({
      productId,
      name: name.slice(0, 120),
      price: centsToMoney(priceCents),
      quantity: quantity as number,
      note: typeof item.note === 'string' ? item.note.slice(0, 200) : '',
    })
  }

  return { items, amount: centsToMoney(totalCents) }
}

async function writeAudit(
  actorUid: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
): Promise<void> {
  try {
    await db.collection('audit_logs').add({
      actorUid,
      action,
      entityType,
      entityId,
      details,
      createdAt: FieldValue.serverTimestamp(),
    })
  } catch (error) {
    // A logging outage must not make an already-committed sale look failed.
    console.error('[audit] Could not write audit event:', error)
  }
}

/**
 * El servidor valida los productos y fija nombre/precio en una instantánea.
 * El cliente nunca decide el importe que se guardará en el pedido.
 */


/** Crea una mesa y entrega un secreto QR aleatorio; solo se guarda su hash. */
export const createTable = onCall({ region: REGION }, async (request) => {
  const { uid } = await requireStaff(request, ['owner', 'admin'])
  const data = asRecord(request.data)
  const number = typeof data.number === 'string' ? data.number.trim() : ''
  const seats = data.seats
  if (!number || number.length > 12 || !Number.isInteger(seats) || (seats as number) < 1 || (seats as number) > 20) {
    throw new HttpsError('invalid-argument', 'Número de mesa o cantidad de asientos inválidos.')
  }
  const duplicate = await db.collection('tables').where('number', '==', number).limit(1).get()
  if (!duplicate.empty) throw new HttpsError('already-exists', 'Ya existe una mesa con ese número.')

  const token = randomBytes(32).toString('base64url')
  const tableRef = db.collection('tables').doc()
  await tableRef.create({
    number,
    seats,
    status: 'free',
    qrTokenHash: hashTableToken(token),
    createdAt: FieldValue.serverTimestamp(),
  })
  await writeAudit(uid, 'table.created', 'table', tableRef.id, { number })
  return { tableId: tableRef.id, number, token }
})

/** Rotar el token invalida inmediatamente el QR anterior. */
export const rotateTableQrToken = onCall({ region: REGION }, async (request) => {
  const { uid } = await requireStaff(request, ['owner', 'admin'])
  const data = asRecord(request.data)
  const tableId = typeof data.tableId === 'string' ? data.tableId.trim() : ''
  if (!tableId) throw new HttpsError('invalid-argument', 'Mesa inválida.')
  const tableRef = db.collection('tables').doc(tableId)
  const tableSnap = await tableRef.get()
  if (!tableSnap.exists) throw new HttpsError('not-found', 'La mesa no existe.')
  const token = randomBytes(32).toString('base64url')
  await tableRef.update({ qrTokenHash: hashTableToken(token), qrUpdatedAt: FieldValue.serverTimestamp() })
  await writeAudit(uid, 'table.qr.rotated', 'table', tableId, {})
  return { tableId, number: String(tableSnap.data()?.number ?? ''), token }
})

export const createServiceRequest = onCall({ region: REGION }, async (request) => {
  const uid = requireClient(request)
  const data = asRecord(request.data)
  const tableId = typeof data.tableId === 'string' ? data.tableId.trim() : ''
  const tableToken = typeof data.tableToken === 'string' ? data.tableToken : ''
  const requestText = typeof data.request === 'string' ? data.request.trim() : ''
  const comment = typeof data.comment === 'string' ? data.comment.trim() : ''
  if (!tableId || !tableToken || requestText.length < 1 || requestText.length > 100 || comment.length > 300) {
    throw new HttpsError('invalid-argument', 'La solicitud contiene datos inválidos.')
  }

  const tableRef = db.collection('tables').doc(tableId)
  const requestRef = db.collection('service_requests').doc()
  await db.runTransaction(async (tx) => {
    const tableSnap = await tx.get(tableRef)
    const storedHash = tableSnap.data()?.qrTokenHash
    if (!tableSnap.exists || typeof storedHash !== 'string' || hashTableToken(tableToken) !== storedHash) {
      throw new HttpsError('permission-denied', 'El código QR no es válido o fue renovado. Escanea el QR actualizado de tu mesa.')
    }
    tx.create(requestRef, {
      tableId,
      tableNumber: String(tableSnap.data()?.number ?? ''),
      clientId: uid,
      request: requestText,
      comment,
      status: 'pending',
      attendedBy: null,
      attendedAt: null,
      createdAt: FieldValue.serverTimestamp(),
    })
  })
  return { requestId: requestRef.id }
})

export const createOrder = onCall({ region: REGION }, async (request) => {
  const uid = requireClient(request)
  const data = asRecord(request.data)
  const tableId = typeof data.tableId === 'string' ? data.tableId.trim() : ''
  const notes = typeof data.notes === 'string' ? data.notes.trim() : ''
  const tableToken = typeof data.tableToken === 'string' ? data.tableToken : ''
  if (!tableId || tableId.length > 128) throw new HttpsError('invalid-argument', 'Selecciona una mesa válida.')
  if (!tableToken || tableToken.length < 32 || tableToken.length > 160) {
    throw new HttpsError('permission-denied', 'Escanea el código QR válido de tu mesa.')
  }
  if (notes.length > 500) throw new HttpsError('invalid-argument', 'La nota del pedido es demasiado larga.')
  if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > MAX_ORDER_LINES) {
    throw new HttpsError('invalid-argument', 'El pedido debe tener entre 1 y 10 productos diferentes.')
  }

  const normalizedInput = data.items.map((rawItem) => {
    const item = asRecord(rawItem)
    const productId = typeof item.productId === 'string' ? item.productId.trim() : ''
    const quantity = item.quantity
    const note = typeof item.note === 'string' ? item.note.trim() : ''
    if (!productId || productId.length > 128 || !Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > MAX_ITEM_QUANTITY) {
      throw new HttpsError('invalid-argument', 'Un producto tiene identificador o cantidad inválida.')
    }
    if (note.length > 200) throw new HttpsError('invalid-argument', 'Una nota de producto es demasiado larga.')
    return { productId, quantity: quantity as number, note }
  })
  const productIds = new Set(normalizedInput.map((item) => item.productId))
  if (productIds.size !== normalizedInput.length) {
    throw new HttpsError('invalid-argument', 'No repitas productos en líneas separadas; actualiza su cantidad.')
  }

  const tableRef = db.collection('tables').doc(tableId)
  const orderRef = db.collection('orders').doc()
  let totalAmount = 0
  await db.runTransaction(async (tx) => {
    // All reads happen before the writes so table authorization and pricing
    // are checked atomically with the order creation.
    const tableSnap = await tx.get(tableRef)
    const storedHash = tableSnap.data()?.qrTokenHash
    if (!tableSnap.exists || typeof storedHash !== 'string' || hashTableToken(tableToken) !== storedHash) {
      throw new HttpsError('permission-denied', 'El código QR no es válido o fue renovado. Escanea el QR actualizado de tu mesa.')
    }

    const productSnaps = await Promise.all(
      normalizedInput.map((item) => tx.get(db.collection('products').doc(item.productId))),
    )
    const normalizedItems: Array<{ productId: string; name: string; price: number; quantity: number; note: string }> = []
    let totalCents = 0

    normalizedInput.forEach((item, index) => {
      const productSnap = productSnaps[index]
      const product = productSnap.data()
      if (!productSnap.exists || product?.isAvailable !== true) {
        throw new HttpsError('failed-precondition', 'Uno de los productos ya no está disponible. Actualiza el menú.')
      }
      const priceCents = moneyToCents(product.price)
      if (priceCents <= 0) throw new HttpsError('failed-precondition', 'Un producto tiene un precio inválido.')
      totalCents += priceCents * item.quantity
      normalizedItems.push({
        productId: item.productId,
        name: String(product.name ?? 'Producto').slice(0, 120),
        price: centsToMoney(priceCents),
        quantity: item.quantity,
        note: item.note,
      })
    })

    totalAmount = centsToMoney(totalCents)
    tx.create(orderRef, {
      tableId,
      clientId: uid,
      items: normalizedItems,
      totalAmount,
      currency: 'PEN',
      status: 'pending_review',
      notes,
      createdAt: FieldValue.serverTimestamp(),
      acceptedAt: null,
      preparedAt: null,
      deliveredAt: null,
      paidAt: null,
      pendingPaymentId: null,
      paymentRequestStatus: null,
    })
    tx.update(tableRef, { status: 'busy' })
  })

  await writeAudit(uid, 'order.created', 'order', orderRef.id, { totalAmount, itemCount: normalizedInput.length, tableId })
  return { orderId: orderRef.id, totalAmount }
})


/** Cambia el estado del pedido y de la mesa en la misma transacción. */
export const updateOrderStatus = onCall({ region: REGION }, async (request) => {
  const data = asRecord(request.data)
  const orderId = typeof data.orderId === 'string' ? data.orderId.trim() : ''
  const nextStatus = data.status
  const allowedStatuses = ['accepted', 'preparing', 'ready', 'delivered']
  if (!orderId || typeof nextStatus !== 'string' || !allowedStatuses.includes(nextStatus)) {
    throw new HttpsError('invalid-argument', 'Transición de pedido inválida.')
  }

  const allowedRoles: StaffRole[] = nextStatus === 'delivered'
    ? ['owner', 'admin', 'waiter']
    : ['owner', 'admin', 'kitchen']
  const { uid } = await requireStaff(request, allowedRoles)
  const orderRef = db.collection('orders').doc(orderId)
  const transitions: Record<string, string> = {
    accepted: 'pending_review',
    preparing: 'accepted',
    ready: 'preparing',
    delivered: 'ready',
  }

  let tableId = ''
  await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef)
    const order = orderSnap.data()
    if (!orderSnap.exists) throw new HttpsError('not-found', 'El pedido no existe.')
    if (order?.status !== transitions[nextStatus]) {
      throw new HttpsError('failed-precondition', 'El pedido cambió de estado. Actualiza el panel e inténtalo nuevamente.')
    }
    tableId = typeof order.tableId === 'string' ? order.tableId : ''
    const tableRef = tableId ? db.collection('tables').doc(tableId) : null
    const tableSnap = tableRef ? await tx.get(tableRef) : null
    const nextTableStatus = tableId ? await tableStatusAfterOrderChange(tx, tableId, orderId, nextStatus) : 'free'
    if (!tableSnap?.exists) throw new HttpsError('failed-precondition', 'La mesa asociada al pedido no existe.')

    const orderUpdate: Record<string, unknown> = {
      status: nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    }
    if (nextStatus === 'accepted') orderUpdate.acceptedAt = FieldValue.serverTimestamp()
    if (nextStatus === 'ready') orderUpdate.preparedAt = FieldValue.serverTimestamp()
    if (nextStatus === 'delivered') orderUpdate.deliveredAt = FieldValue.serverTimestamp()

    tx.update(orderRef, orderUpdate)
    tx.update(tableRef!, { status: nextTableStatus })
  })

  await writeAudit(uid, 'order.status.changed', 'order', orderId, { status: nextStatus, tableId })
  return { orderId, status: nextStatus }
})

/**
 * Registra el aviso de pago del cliente, usando el total fijado en el pedido.
 * Solo permite un aviso pendiente por pedido para evitar duplicados.
 */
export const createPayment = onCall({ region: REGION }, async (request) => {
  const uid = requireClient(request)
  const data = asRecord(request.data)
  const orderId = typeof data.orderId === 'string' ? data.orderId.trim() : ''
  const method = data.method
  const reference = typeof data.reference === 'string' ? data.reference.trim() : ''
  if (!orderId || (method !== 'cash' && method !== 'yape')) {
    throw new HttpsError('invalid-argument', 'Selecciona un pedido y un método de pago válido.')
  }
  if (method === 'yape' && (reference.length < 4 || reference.length > 80)) {
    throw new HttpsError('invalid-argument', 'Escribe una referencia Yape válida.')
  }
  if (method === 'cash' && reference.length > 80) {
    throw new HttpsError('invalid-argument', 'La referencia es demasiado larga.')
  }

  const orderRef = db.collection('orders').doc(orderId)
  const paymentRef = db.collection('payments').doc()
  let amount = 0

  await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef)
    const order = orderSnap.data()
    if (!orderSnap.exists || order?.clientId !== uid) {
      throw new HttpsError('not-found', 'No se encontró tu pedido.')
    }
    if (!['delivered', 'pending_payment'].includes(String(order.status))) {
      throw new HttpsError('failed-precondition', 'Solo puedes pagar pedidos entregados.')
    }
    if (order.paymentRequestStatus === 'pending' || order.paymentRequestStatus === 'pending_verification') {
      throw new HttpsError('already-exists', 'Ya existe un aviso de pago pendiente para este pedido.')
    }
    const pricedOrder = await priceOrderSnapshot(tx, order)
    amount = pricedOrder.amount
    const status = method === 'cash' ? 'pending' : 'pending_verification'
    tx.create(paymentRef, {
      orderId,
      clientId: uid,
      amount,
      method: method as PaymentMethod,
      status,
      reference,
      proofUrl: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt: FieldValue.serverTimestamp(),
    })
    tx.update(orderRef, {
      items: pricedOrder.items,
      totalAmount: amount,
      pendingPaymentId: paymentRef.id,
      paymentRequestStatus: status,
      updatedAt: FieldValue.serverTimestamp(),
    })
  })

  return { paymentId: paymentRef.id, amount }
})

/**
 * Cobro en efectivo: una transacción cierra el pedido y confirma el mismo
 * aviso de efectivo cuando existe; no deja un segundo pago "fantasma".
 */
export const registerCashPayment = onCall({ region: REGION }, async (request) => {
  const { uid } = await requireStaff(request, ['owner', 'admin', 'cashier'])
  const data = asRecord(request.data)
  const orderId = typeof data.orderId === 'string' ? data.orderId.trim() : ''
  if (!orderId) throw new HttpsError('invalid-argument', 'Pedido inválido.')

  const orderRef = db.collection('orders').doc(orderId)
  let paymentId = ''

  await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef)
    const order = orderSnap.data()
    if (!orderSnap.exists) throw new HttpsError('not-found', 'El pedido no existe.')
    if (order?.status === 'paid') {
      paymentId = typeof order.pendingPaymentId === 'string' ? order.pendingPaymentId : 'cash_' + orderId
      return
    }
    if (!['delivered', 'pending_payment'].includes(String(order?.status))) {
      throw new HttpsError('failed-precondition', 'El pedido debe estar entregado antes de cobrar.')
    }

    const pricedOrder = await priceOrderSnapshot(tx, order ?? {})
    const amount = pricedOrder.amount
    const pendingId = typeof order?.pendingPaymentId === 'string' ? order.pendingPaymentId : ''
    const pendingRef = pendingId ? db.collection('payments').doc(pendingId) : null
    const createdRef = db.collection('payments').doc('cash_' + orderId)
    const tableRef = typeof order?.tableId === 'string' ? db.collection('tables').doc(order.tableId) : null

    // Complete every transaction read before issuing its first write.
    const pendingSnap = pendingRef ? await tx.get(pendingRef) : null
    const createdSnap = await tx.get(createdRef)
    const tableSnap = tableRef ? await tx.get(tableRef) : null
    const nextTableStatus = tableRef && typeof order?.tableId === 'string'
      ? await tableStatusAfterOrderChange(tx, order.tableId, orderId)
      : 'free'

    if (pendingSnap?.exists && pendingSnap.data()?.method === 'cash' && pendingSnap.data()?.status === 'pending') {
      paymentId = pendingSnap.id
      tx.update(pendingRef!, {
        amount,
        status: 'paid',
        reference: 'Efectivo recibido en caja',
        verifiedBy: uid,
        verifiedAt: FieldValue.serverTimestamp(),
      })
    } else {
      if (pendingSnap?.exists && pendingSnap.data()?.status === 'pending_verification') {
        tx.update(pendingRef!, {
          status: 'rejected',
          reference: 'Aviso reemplazado por pago en efectivo',
          verifiedBy: uid,
          verifiedAt: FieldValue.serverTimestamp(),
        })
      }
      paymentId = createdRef.id
      if (!createdSnap.exists || createdSnap.data()?.status !== 'paid') {
        tx.set(createdRef, {
          orderId,
          clientId: String(order?.clientId ?? ''),
          amount,
          method: 'cash',
          status: 'paid',
          reference: 'Efectivo recibido en caja',
          proofUrl: null,
          verifiedBy: uid,
          verifiedAt: FieldValue.serverTimestamp(),
          createdAt: FieldValue.serverTimestamp(),
        })
      }
    }

    tx.update(orderRef, {
      status: 'paid',
      items: pricedOrder.items,
      totalAmount: amount,
      pendingPaymentId: paymentId,
      paidAt: FieldValue.serverTimestamp(),
      paymentRequestStatus: 'paid',
      updatedAt: FieldValue.serverTimestamp(),
    })
    if (tableRef && tableSnap?.exists) tx.update(tableRef, { status: nextTableStatus })
  })

  if (!paymentId) throw new HttpsError('internal', 'No se pudo confirmar el cobro.')
  await writeAudit(uid, 'payment.cash.confirmed', 'order', orderId, { paymentId })
  return { paymentId }
})
/**
 * Caja valida el importe registrado frente al total inmutable del pedido.
 */
export const verifyPayment = onCall({ region: REGION }, async (request) => {
  const { uid } = await requireStaff(request, ['owner', 'admin', 'cashier'])
  const data = asRecord(request.data)
  const paymentId = typeof data.paymentId === 'string' ? data.paymentId.trim() : ''
  const status = data.status
  if (!paymentId || (status !== 'paid' && status !== 'rejected')) {
    throw new HttpsError('invalid-argument', 'Datos de verificación inválidos.')
  }

  const paymentRef = db.collection('payments').doc(paymentId)
  let orderId = ''
  await db.runTransaction(async (tx) => {
    const paymentSnap = await tx.get(paymentRef)
    const payment = paymentSnap.data()
    if (!paymentSnap.exists || payment?.method !== 'yape' || payment?.status !== 'pending_verification') {
      throw new HttpsError('failed-precondition', 'Este aviso de Yape ya fue procesado o no existe.')
    }
    orderId = String(payment.orderId ?? '')
    const orderRef = db.collection('orders').doc(orderId)
    const orderSnap = await tx.get(orderRef)
    const order = orderSnap.data()
    if (!orderSnap.exists || !order || order.clientId !== payment.clientId) {
      throw new HttpsError('failed-precondition', 'El pedido asociado al pago no es válido.')
    }
    if (order.status === 'paid' || order.pendingPaymentId !== paymentId) {
      throw new HttpsError('failed-precondition', 'El pedido ya fue pagado o este aviso ya no está vigente.')
    }
    const paymentCents = moneyToCents(payment.amount)
    const orderCents = moneyToCents(order.totalAmount)
    if (paymentCents !== orderCents) {
      throw new HttpsError('failed-precondition', 'El importe del aviso no coincide con el total del pedido.')
    }
    const tableRef = status === 'paid' && typeof order.tableId === 'string'
      ? db.collection('tables').doc(order.tableId)
      : null
    const tableSnap = tableRef ? await tx.get(tableRef) : null
    const nextTableStatus = tableRef ? await tableStatusAfterOrderChange(tx, order.tableId as string, orderId) : 'free'

    tx.update(paymentRef, {
      status,
      verifiedBy: uid,
      verifiedAt: FieldValue.serverTimestamp(),
    })
    if (status === 'paid') {
      tx.update(orderRef, {
        status: 'paid',
        pendingPaymentId: paymentId,
        paidAt: FieldValue.serverTimestamp(),
        paymentRequestStatus: 'paid',
        updatedAt: FieldValue.serverTimestamp(),
      })
      if (tableRef && tableSnap?.exists) tx.update(tableRef, { status: nextTableStatus })
    } else {
      tx.update(orderRef, {
        pendingPaymentId: null,
        paymentRequestStatus: 'rejected',
        updatedAt: FieldValue.serverTimestamp(),
      })
    }
  })

  await writeAudit(uid, status === 'paid' ? 'payment.yape.approved' : 'payment.yape.rejected', 'payment', paymentId, { orderId })
  return { paymentId, status }
})


function limaDateKey(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

/** Una única entrada por trabajador y día según la hora oficial de Lima. */
export const checkIn = onCall({ region: REGION }, async (request) => {
  const { uid } = await requireStaff(request, ['owner', 'admin', 'cashier', 'kitchen', 'waiter'])
  const date = limaDateKey()
  const attendanceRef = db.collection('attendance').doc(`${uid}_${date}`)
  const employeeRef = db.collection('employees').doc(uid)

  await db.runTransaction(async (tx) => {
    const attendanceSnap = await tx.get(attendanceRef)
    const employeeSnap = await tx.get(employeeRef)
    if (attendanceSnap.exists) throw new HttpsError('already-exists', 'Ya registraste tu entrada hoy.')
    if (!employeeSnap.exists || employeeSnap.data()?.status !== 'active') {
      throw new HttpsError('permission-denied', 'Tu cuenta no está activa.')
    }
    tx.create(attendanceRef, {
      employeeId: uid,
      employeeName: String(employeeSnap.data()?.fullName ?? ''),
      date,
      checkInAt: FieldValue.serverTimestamp(),
      checkOutAt: null,
    })
  })

  await writeAudit(uid, 'attendance.check_in', 'attendance', attendanceRef.id, { date })
  return { date }
})

/** Cierra la jornada del día; no permite modificar marcaciones anteriores. */
export const checkOut = onCall({ region: REGION }, async (request) => {
  const { uid } = await requireStaff(request, ['owner', 'admin', 'cashier', 'kitchen', 'waiter'])
  const date = limaDateKey()
  const attendanceRef = db.collection('attendance').doc(`${uid}_${date}`)

  await db.runTransaction(async (tx) => {
    const attendanceSnap = await tx.get(attendanceRef)
    const record = attendanceSnap.data()
    if (!attendanceSnap.exists || record?.employeeId !== uid) {
      throw new HttpsError('not-found', 'No tienes una entrada registrada hoy.')
    }
    if (record.checkOutAt) throw new HttpsError('already-exists', 'Ya registraste tu salida hoy.')
    tx.update(attendanceRef, { checkOutAt: FieldValue.serverTimestamp() })
  })

  await writeAudit(uid, 'attendance.check_out', 'attendance', attendanceRef.id, { date })
  return { date }
})

/**
 * Crea o vincula una cuenta de acceso real para un trabajador.
 * El propietario recibe un enlace de restablecimiento para entregárselo.
 */
export const createEmployee = onCall({ region: REGION }, async (request) => {
  const { uid: actorUid } = await requireStaff(request, ['owner'])
  const data = asRecord(request.data)
  const fullName = typeof data.fullName === 'string' ? data.fullName.trim() : ''
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : ''
  const role = data.role
  const allowedRoles: StaffRole[] = ['admin', 'cashier', 'kitchen', 'waiter']

  if (fullName.length < 3 || fullName.length > 100) {
    throw new HttpsError('invalid-argument', 'Escribe un nombre válido de 3 a 100 caracteres.')
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new HttpsError('invalid-argument', 'Escribe un correo electrónico válido.')
  }
  if (typeof role !== 'string' || !allowedRoles.includes(role as StaffRole)) {
    throw new HttpsError('invalid-argument', 'Selecciona un rol válido.')
  }

  const employeeQuery = await db.collection('employees').where('email', '==', email).limit(1).get()
  if (!employeeQuery.empty) {
    throw new HttpsError('already-exists', 'Ya existe un trabajador registrado con ese correo.')
  }

  const auth = getAuth()
  let account: UserRecord
  try {
    account = await auth.getUserByEmail(email)
    if (account.disabled) throw new HttpsError('failed-precondition', 'La cuenta de autenticación está deshabilitada.')
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error
    account = await auth.createUser({ email, displayName: fullName, disabled: false })
  }

  const employeeRef = db.collection('employees').doc(account.uid)
  const existingEmployee = await employeeRef.get()
  if (existingEmployee.exists) {
    throw new HttpsError('already-exists', 'Esta cuenta ya está vinculada a un trabajador.')
  }

  await employeeRef.set({
    fullName,
    email,
    role,
    status: 'active',
    createdAt: FieldValue.serverTimestamp(),
  })
  const passwordResetLink = await auth.generatePasswordResetLink(email)
  await writeAudit(actorUid, 'employee.created', 'employee', account.uid, { email, role })
  return { email, passwordResetLink }
})
