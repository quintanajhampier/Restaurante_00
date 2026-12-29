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
    // Dato guardado corrupto/ilegible: se descarta de inmediato para
    // que la próxima carga empiece limpia con el menú normal.
    try { localStorage.removeItem(KEY) } catch { /* ignorar */ }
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

const STORAGE_PREFIX = 'casa-misti'

function removeOwnStorage(): void {
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      const keys: string[] = []
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i)
        if (k && k.startsWith(STORAGE_PREFIX)) keys.push(k)
      }
      keys.forEach((k) => store.removeItem(k))
    }
  } catch {
    // ignorar
  }
  try {
    const cookies = document.cookie ? document.cookie.split(';') : []
    for (const raw of cookies) {
      const name = raw.split('=')[0]?.trim()
      if (name && name.startsWith(STORAGE_PREFIX)) {
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
      }
    }
  } catch {
    // ignorar
  }
}

/** Limpieza total de la mesa en este navegador: sesión, carrito y
 * ticket guardados (localStorage, sessionStorage y cookies propias).
 * Solo toca datos con prefijo casa-misti; no toca la sesión de
 * Firebase ni nada más, para no romper la conexión en vivo. */
export function clearClientTableData(): void {
  clearTableSession()
  removeOwnStorage()
}

/** Token de mesa llegado por el enlace QR: /mesa?mesa=<token> */
export function readQrToken(): string {
  try {
    return new URLSearchParams(window.location.search).get('mesa') ?? ''
  } catch {
    return ''
  }
}
