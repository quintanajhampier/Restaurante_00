// Persistencia de la visita del cliente en el dispositivo: uid de la
// sesión, mesa elegida y momento de inicio de la visita. Permite que
// al recargar o reabrir la app el cliente vuelva a su mesa con sus
// pedidos en vivo sin volver a escanear el QR.

const VISIT_KEY = 'casa_misti_client_visit'

export interface ClientVisit {
  uid: string
  tableId: string
  sessionId: string
  startedAt: number
}

export function saveClientVisit(visit: ClientVisit): void {
  try {
    localStorage.setItem(VISIT_KEY, JSON.stringify(visit))
  } catch {
    // Sin almacenamiento disponible (navegador privado): la app funciona igual.
  }
}

export function getClientVisit(): ClientVisit | null {
  try {
    const raw = localStorage.getItem(VISIT_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as Partial<ClientVisit>
    if (typeof data.uid === 'string' && typeof data.tableId === 'string' && typeof data.sessionId === 'string' && typeof data.startedAt === 'number') {
      return data as ClientVisit
    }
    return null
  } catch {
    return null
  }
}

export function clearClientVisit(): void {
  try {
    localStorage.removeItem(VISIT_KEY)
  } catch {
    // Sin almacenamiento disponible: nada que limpiar.
  }
}
