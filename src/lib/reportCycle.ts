import {
  collection, doc, getDoc, getDocs, onSnapshot, query,
  serverTimestamp, setDoc, where, writeBatch, type Unsubscribe,
} from 'firebase/firestore'
import { db as dbNullable } from './firebase'
import type { Firestore } from 'firebase/firestore'

const db = dbNullable as Firestore

export const CYCLE_DAYS = 50
export const CYCLE_WARN_DAYS = 15
export const CYCLE_DOC_ID = 'current'

export interface ReportCycle {
  id: string
  startedAt: number
}

const cycleRef = () => doc(db, 'report_cycles', CYCLE_DOC_ID)

/**
 * Lee el ciclo actual de reportes. Si no existe, lo crea con la
 * fecha actual (primer acceso al panel de reportes).
 */
export async function ensureReportCycle(): Promise<ReportCycle> {
  const snap = await getDoc(cycleRef())
  if (!snap.exists()) {
    await setDoc(cycleRef(), { startedAt: serverTimestamp(), cycleNumber: 1 }, { merge: true })
  }
  const fresh = await getDoc(cycleRef())
  const data = fresh.data()
  return { id: CYCLE_DOC_ID, startedAt: (data?.startedAt?.toMillis?.() ?? 0) || Date.now() }
}

/**
 * Suscripción en vivo al ciclo de reportes. Si no existe aún, lo crea.
 * Si la lectura falla (permisos, conexión), falla en silencio: el
 * cálculo local de daysRemaining(null) ya devuelve el ciclo completo
 * de 50 días, sin mostrar alerta roja al usuario.
 */
export function subscribeReportCycle(
  onData: (cycle: ReportCycle | null) => void,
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
    onData({ id: CYCLE_DOC_ID, startedAt: (data.startedAt?.toMillis?.() ?? 0) || Date.now() })
  }, (err) => {
    console.error('[report_cycles] listener error:', err)
    onData(null)
  })
}

/**
 * Archiva (borra) pagos y gastos anteriores a la fecha indicada,
 * al cerrar un ciclo de 50 días. Nunca borra nada dentro del rango
 * del ciclo actual.
 */
export async function archiveCycleData(cycleStart: number): Promise<void> {
  const batch = writeBatch(db)

  const paySnap = await getDocs(query(collection(db, 'payments'),
    where('createdAt', '<', new Date(cycleStart))))
  paySnap.forEach((d) => batch.delete(d.ref))

  const expSnap = await getDocs(query(collection(db, 'expenses'),
    where('createdAt', '<', new Date(cycleStart))))
  expSnap.forEach((d) => batch.delete(d.ref))

  await batch.commit()
}

/**
 * Inicia un ciclo nuevo: guarda la fecha de inicio actual como
 * startedAt del ciclo vigente. El archivado de datos antiguos se hace
 * por separado (archiveCycleData) para poder descargar el PDF antes.
 */
export async function startNewCycle(): Promise<void> {
  await setDoc(cycleRef(), {
    startedAt: serverTimestamp(),
    cycleNumber: 1,
  }, { merge: true })
}

/** Días restantes antes del reinicio (siempre >= 0). */
export function daysRemaining(cycle: ReportCycle | null, now = Date.now()): number {
  if (!cycle) return CYCLE_DAYS
  const elapsedDays = Math.floor((now - cycle.startedAt) / 86400000)
  return Math.max(0, CYCLE_DAYS - elapsedDays)
}
