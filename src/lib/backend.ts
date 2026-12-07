import { getFunctions, httpsCallable } from 'firebase/functions'
import { app } from './firebase'

if (!app) {
  throw new Error('Firebase no está configurado.')
}

const functions = getFunctions(app, 'southamerica-east1')

type CreateOrderResult = { orderId: string; totalAmount: number }
type CreatePaymentResult = { paymentId: string; amount: number }
type CashPaymentResult = { paymentId: string }

async function call<TInput extends Record<string, unknown>, TResult>(
  name: string,
  data: TInput,
): Promise<TResult> {
  const callable = httpsCallable<TInput, TResult>(functions, name)
  const result = await callable(data)
  return result.data
}

export function createOrderOnServer(
  tableId: string,
  tableToken: string,
  items: Array<{ productId: string; quantity: number; note?: string }>,
  notes: string,
): Promise<CreateOrderResult> {
  return call('createOrder', { tableId, tableToken, items, notes })
}

export function createPaymentOnServer(
  orderId: string,
  method: 'cash' | 'yape',
  reference: string,
): Promise<CreatePaymentResult> {
  return call('createPayment', { orderId, method, reference })
}

export function registerCashPaymentOnServer(orderId: string): Promise<CashPaymentResult> {
  return call('registerCashPayment', { orderId })
}

export function verifyPaymentOnServer(
  paymentId: string,
  status: 'paid' | 'rejected',
): Promise<{ paymentId: string; status: 'paid' | 'rejected' }> {
  return call('verifyPayment', { paymentId, status })
}

export function createEmployeeOnServer(
  fullName: string,
  email: string,
  role: 'admin' | 'cashier' | 'kitchen' | 'waiter',
): Promise<{ email: string; passwordResetLink: string }> {
  return call('createEmployee', { fullName, email, role })
}

export type TableQrResult = { tableId: string; number: string; token: string }

export function createTableOnServer(number: string, seats: number): Promise<TableQrResult> {
  return call('createTable', { number, seats })
}

export function rotateTableQrTokenOnServer(tableId: string): Promise<TableQrResult> {
  return call('rotateTableQrToken', { tableId })
}

export function createServiceRequestOnServer(
  tableId: string,
  tableToken: string,
  request: string,
  comment: string,
): Promise<{ requestId: string }> {
  return call('createServiceRequest', { tableId, tableToken, request, comment })
}

export function checkInOnServer(): Promise<{ date: string }> {
  return call('checkIn', {})
}

export function checkOutOnServer(): Promise<{ date: string }> {
  return call('checkOut', {})
}

export function updateOrderStatusOnServer(
  orderId: string,
  status: 'accepted' | 'preparing' | 'ready' | 'delivered',
): Promise<{ orderId: string; status: string }> {
  return call('updateOrderStatus', { orderId, status })
}
