export type IconName =
  | 'grid' | 'bag' | 'users' | 'chart' | 'message' | 'table' | 'wallet'
  | 'chef' | 'cash' | 'phone' | 'search' | 'bell' | 'arrow' | 'clock'
  | 'check' | 'plus' | 'more' | 'calendar' | 'download' | 'settings'
  | 'lock' | 'logout' | 'close' | 'edit' | 'trash' | 'image'

export type Role = 'owner' | 'admin' | 'cashier' | 'kitchen' | 'waiter' | 'client'

export type StaffRole = Exclude<Role, 'client'>

export const STAFF_ROLES: StaffRole[] = ['owner', 'admin', 'cashier', 'kitchen', 'waiter']

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  cashier: 'Caja',
  kitchen: 'Cocina',
  waiter: 'Mozos',
  client: 'Cliente',
}

export type PanelType = 'admin' | 'kitchen' | 'cashier' | 'waiter' | 'client'

export const PANEL_LABELS: Record<PanelType, string> = {
  admin: 'Admin',
  kitchen: 'Cocina',
  cashier: 'Caja',
  waiter: 'Mozos',
  client: 'Cliente',
}

export const PANEL_ICONS: Record<PanelType, IconName> = {
  admin: 'grid',
  kitchen: 'chef',
  cashier: 'cash',
  waiter: 'bell',
  client: 'phone',
}

export function roleCanAccessPanel(role: Role, panel: PanelType): boolean {
  if (role === 'owner') return true
  if (role === 'admin' && panel === 'admin') return true
  if (role === 'kitchen' && panel === 'kitchen') return true
  if (role === 'cashier' && panel === 'cashier') return true
  if (role === 'waiter' && panel === 'waiter') return true
  if (role === 'client' && panel === 'client') return true
  return false
}

export type OrderStatus =
  | 'pending_review'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'delivered'
  | 'pending_payment'
  | 'paid'
  | 'cancelled'

export type PaymentStatus =
  | 'pending'
  | 'pending_verification'
  | 'under_review'
  | 'paid'
  | 'rejected'
  | 'voided'

export type PaymentMethod = 'cash' | 'yape' | 'other'

export type EmployeeStatus = 'active' | 'inactive'

export interface Employee {
  uid: string
  email: string
  fullName: string
  role: StaffRole
  status: EmployeeStatus
  createdAt: number
}

export interface AuthUser {
  uid: string
  email: string | null
  role: Role | null
  isAnonymous: boolean
  activePanel: PanelType
}

export interface MenuItem {
  id: string
  name: string
  description: string
  price: number
  category: string
  imageUrl: string
  imagePublicId: string
  isAvailable: boolean
  isBestseller: boolean
  isOnSale: boolean
  createdAt: number
}

// Categorías fijas del menú del cliente. Todo producto nuevo debe
// guardar en una de estas para que los filtros de la carta funcionen.
export const MENU_CATEGORIES = [
  { id: 'platos-de-fondo', name: 'Platos de fondo' },
  { id: 'sopas-y-caldos', name: 'Sopas y caldos' },
  { id: 'bebidas', name: 'Bebidas' },
  { id: 'extras', name: 'Extras' },
] as const

export interface Category {
  id: string
  name: string
  order: number
}

export interface OrderItem {
  productId: string
  name: string
  price: number
  quantity: number
  note?: string
}

export interface Order {
  id: string
  tableId: string
  clientId: string
  items: OrderItem[]
  totalAmount: number
  status: OrderStatus
  notes: string
  createdAt: number
  acceptedAt: number | null
  preparedAt: number | null
  deliveredAt: number | null
  paymentMethod: 'cash' | 'yape' | 'other' | null
  paidAt: number | null
  cashShiftId: string
}

export interface Payment {
  id: string
  orderId: string
  clientId: string
  amount: number
  method: PaymentMethod
  status: PaymentStatus
  reference: string
  proofUrl: string | null
  verifiedBy: string | null
  verifiedAt: number | null
  createdAt: number
}

export interface TableInfo {
  id: string
  number: string
  status: 'free' | 'busy' | 'prep' | 'ready' | 'due'
  seats: number
  token: string
  createdAt: number
  // Ticket activo: id del pedido abierto que ocupa la mesa.
  // Caja lo limpia (y pone la mesa LIBRE) al confirmar el pago.
  activeTicketId: string | null
}

// Token de mesa: capability del enlace QR (/mesa?mesa=<token>).
// Quien lo escanea entra directo a pedir en esa mesa.
export function newTableToken(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

// Carrito sin enviar guardado por mesa en /mesas/mesa_{numero}:
// si el comensal se sale y vuelve a escanear el QR, recupera lo
// que había elegido antes de enviar el pedido.
export interface TableCart {
  id: string
  tableNumber: string
  items: OrderItem[]
  updatedAt: number
}

export type ExpenseCategory = 'ingredientes' | 'bebidas' | 'insumos' | 'servicios' | 'otros'

export interface Expense {
  id: string
  date: string
  description: string
  supplier: string
  ingredient: string
  quantity: string
  unitCost: number
  total: number
  category: ExpenseCategory
  photoUrl: string
  photoPublicId: string
  createdAt: number
}

// Tipos de comentario: los mismos botones ve el cliente al opinar y
// los mismos filtros usa la administración. El id ES el nombre visible
// y el valor exacto guardado en Firestore, para que los contadores
// coincidan siempre.
export const REVIEW_KINDS = [
  { id: 'Sugerencias', name: 'Sugerencias' },
  { id: 'Críticas constructivas', name: 'Críticas constructivas' },
  { id: 'Elogios del plato', name: 'Elogios del plato' },
  { id: 'Atención y mozos', name: 'Atención y mozos' },
  { id: 'Tiempo de espera', name: 'Tiempo de espera' },
] as const

export type ReviewKind = (typeof REVIEW_KINDS)[number]['id']

// Guía dinámica que ve el cliente según el tipo elegido.
export const REVIEW_GUIDES: Record<ReviewKind, string> = {
  'Sugerencias': '¿Qué idea o mejora nos recomendarías para tu próxima visita?',
  'Críticas constructivas': '¿En qué podemos mejorar? Tu opinión nos ayuda a crecer.',
  'Elogios del plato': '¿Qué plato te encantó más y por qué?',
  'Atención y mozos': '¿Cómo fue el trato y la rapidez de nuestro equipo?',
  'Tiempo de espera': '¿Sentiste que los tiempos de cocina y entrega fueron adecuados?',
}

// Reseñas antiguas guardadas con ids previos: se normalizan al
// nombre actual para que sigan contando en los filtros del admin.
export const LEGACY_REVIEW_KIND_MAP: Record<string, ReviewKind> = {
  comentario: 'Sugerencias',
  sugerencia: 'Sugerencias',
  queja: 'Críticas constructivas',
  reclamo: 'Críticas constructivas',
  elogio_plato: 'Elogios del plato',
  elogio_atencion: 'Atención y mozos',
  tiempo_espera: 'Tiempo de espera',
}

export function normalizeReviewKind(kind: string): ReviewKind {
  return LEGACY_REVIEW_KIND_MAP[kind] ?? (REVIEW_KINDS.some((k) => k.id === kind) ? kind as ReviewKind : 'Sugerencias')
}
export type ReviewStatus = 'pendiente' | 'en_revision' | 'resuelto'

export interface Review {
  id: string
  clientId: string
  tableNumber: string
  kind: ReviewKind
  rating: number
  message: string
  status: ReviewStatus
  adminResponse: string | null
  solution: string | null
  isRead: boolean
  createdAt: number
  updatedAt?: number | null
}

export interface AttendanceRecord {
  id: string
  employeeId: string
  employeeName: string
  date: string
  checkInAt: number
  checkOutAt: number | null
}

export interface ServiceRequest {
  id: string
  tableId: string
  tableNumber: string
  clientId: string
  request: string
  comment: string
  status: 'pending' | 'attending' | 'done'
  attendedBy: string | null
  attendedAt: number | null
  createdAt: number
}
