// Sesión de mesa del cliente: persiste la mesa activa en localStorage
// para que, si cierra la app o pierde internet, conserve su pedido y
// su estado. El pedido en sí también queda en la base de datos (el
// documento de /orders guarda tableId y clientId), esto solo recuerda
// en qué mesa estaba ese navegador.

export interface TableSession {
  tableId: string
  tableNumber: string
  savedAt: number
}

const KEY = 'casa-misti-table-session'

export function loadTableSession(): TableSession | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<TableSession>
    if (!parsed.tableId) return null
    return {
      tableId: parsed.tableId,
      tableNumber: parsed.tableNumber ?? '',
      savedAt: parsed.savedAt ?? 0,
    }
  } catch {
    return null
  }
}

export function saveTableSession(tableId: string, tableNumber: string): void {
  try {
    const session: TableSession = { tableId, tableNumber, savedAt: Date.now() }
    localStorage.setItem(KEY, JSON.stringify(session))
  } catch {
    // localStorage lleno o bloqueado: la app sigue funcionando sin sesión
  }
}

export function clearTableSession(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // ignorar
  }
}

/** Token de mesa llegado por el enlace QR: /mesa?mesa=<token> */
export function readQrToken(): string {
  try {
    return new URLSearchParams(window.location.search).get('mesa') ?? ''
  } catch {
    return ''
  }
}
