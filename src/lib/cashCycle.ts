import {
  collection, doc, getDocs, onSnapshot, query,
  serverTimestamp, setDoc, where, writeBatch, type Unsubscribe,
} from 'firebase/firestore'
import { db as dbNullable } from './firebase'
import type { Firestore } from 'firebase/firestore'

const db = dbNullable as Firestore

export const CASH_CYCLE_DAYS = 40
export const CASH_CYCLE_WARN_DAYS = 5
export const CASH_CYCLE_DOC_ID = 'current'

export interface CashCycle {
  id: string
  startedAt: number
}

const cycleRef = () => doc(db, 'cash_cycles', CASH_CYCLE_DOC_ID)

/**
 * Suscripción en vivo al ciclo de cobros (40 días). Si no existe aún,
 * lo crea. Si la lectura falla (permisos, conexión), falla en silencio:
 * daysRemaining(null) devuelve el ciclo completo sin alertas falsas.
 */
export function subscribeCashCycle(
  onData: (cycle: CashCycle | null) => void,
): Unsubscribe {
  let created = false
  return onSnapshot(cycleRef(), (snap) => {
    if (!snap.exists()) {
      if (!created) {
        created = true
        void setDoc(cycleRef(), { startedAt: serverTimestamp(), cycleNumber: 1 }, { merge: true }).catch(() => {})
      }
      onData(null)
      return
    }
    const data = snap.data()
    onData({ id: CASH_CYCLE_DOC_ID, startedAt: (data.startedAt?.toMillis?.() ?? 0) || Date.now() })
  }, (err) => {
    console.error('[cash_cycles] listener error:', err)
    onData(null)
  })
}

/**
 * Borra los pagos anteriores al inicio del ciclo vigente. Nunca toca
 * nada dentro de los últimos 40 días.
 */
export async function archivePaymentsBefore(cycleStart: number): Promise<void> {
  const batch = writeBatch(db)
  const paySnap = await getDocs(query(collection(db, 'payments'),
    where('createdAt', '<', new Date(cycleStart))))
  paySnap.forEach((d) => batch.delete(d.ref))
  await batch.commit()
}

/** Inicia un ciclo nuevo de cobros (el archivado va por separado). */
export async function startNewCashCycle(): Promise<void> {
  await setDoc(cycleRef(), {
    startedAt: serverTimestamp(),
    cycleNumber: 1,
  }, { merge: true })
}

/** Días restantes antes del reinicio de cobros (siempre >= 0). */
export function cashDaysRemaining(cycle: CashCycle | null, now = Date.now()): number {
  if (!cycle) return CASH_CYCLE_DAYS
  const elapsedDays = Math.floor((now - cycle.startedAt) / 86400000)
  return Math.max(0, CASH_CYCLE_DAYS - elapsedDays)
}
