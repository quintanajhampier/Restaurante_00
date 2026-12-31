import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, writeBatch, where, collection, query, getDocs, type Unsubscribe } from 'firebase/firestore'
import { db as dbNullable } from './firebase'
import type { Firestore } from 'firebase/firestore'

const db = dbNullable as Firestore

// Ciclo de reseñas: cada 40 días se archivan las del ciclo anterior
// (mismo período que Caja, Ventas y Gastos).
// La fecha de inicio vive en la base de datos (review_cycles/current).
export const REVIEW_CYCLE_DAYS = 40
export const REVIEW_CYCLE_WARN_DAYS = 5
export const REVIEW_CYCLE_DOC_ID = 'current'

export interface ReviewCycle {
  startedAt: number
}

const cycleRef = () => doc(db, 'review_cycles', REVIEW_CYCLE_DOC_ID)

/** Lee el ciclo actual de reseñas; si no existe, lo crea con hoy como inicio. */
export async function ensureReviewCycle(): Promise<ReviewCycle> {
  const snap = await getDoc(cycleRef())
  if (!snap.exists()) {
    await setDoc(cycleRef(), { startedAt: serverTimestamp() }, { merge: true })
    const fresh = await getDoc(cycleRef())
    const data = fresh.data()
    return { startedAt: (data?.startedAt?.toMillis?.() ?? 0) || Date.now() }
  }
  const data = snap.data()
  return { startedAt: (data?.startedAt?.toMillis?.() ?? 0) || Date.now() }
}

/** Suscripción en vivo al ciclo de reseñas. Si no existe aún, lo crea. */
export function subscribeReviewCycle(
  onData: (cycle: ReviewCycle | null) => void,
  onError?: (msg: string) => void,
): Unsubscribe {
  let created = false
  return onSnapshot(cycleRef(), (snap) => {
    if (!snap.exists()) {
      if (!created) {
        created = true
        void setDoc(cycleRef(), { startedAt: serverTimestamp() }, { merge: true }).catch(() => {})
      }
      onData(null)
      return
    }
    const data = snap.data()
    onData({ startedAt: (data.startedAt?.toMillis?.() ?? 0) || Date.now() })
  }, (err) => {
    console.error('[review_cycles] listener error:', err)
    // Si las reglas aún no permiten leer el ciclo, el panel funciona
    // degradado (indicador por defecto) en lugar de bloquearse.
    onData(null)
  })
}

/** Archiva (borra) las reseñas anteriores a la fecha indicada. */
export async function archiveReviewsBefore(cycleStart: number): Promise<void> {
  const batch = writeBatch(db)
  const snap = await getDocs(query(collection(db, 'reviews'), where('createdAt', '<', new Date(cycleStart))))
  snap.forEach((d) => batch.delete(d.ref))
  await batch.commit()
}

/** Inicia un ciclo nuevo de reseñas: guarda la fecha actual como inicio. */
export async function startNewReviewCycle(): Promise<void> {
  await setDoc(cycleRef(), { startedAt: serverTimestamp() }, { merge: true })
}

/** Días restantes antes del reinicio (siempre >= 0). */
export function reviewDaysRemaining(cycle: ReviewCycle | null, now = Date.now()): number {
  if (!cycle) return REVIEW_CYCLE_DAYS
  const elapsedDays = Math.floor((now - cycle.startedAt) / 86400000)
  return Math.max(0, REVIEW_CYCLE_DAYS - elapsedDays)
}
