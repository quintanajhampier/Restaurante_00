// Fuente única de datos en vivo: UNA sola suscripción (onSnapshot) por
// colección, compartida por todos los paneles que la lean (Vista
// general, Mesas y QR, Mozos, Caja y la carta del cliente). Evita
// listeners duplicados al navegar entre vistas.
import { useEffect, useState } from 'react'
import type { Unsubscribe } from 'firebase/firestore'
import {
  subscribeProducts, subscribeCategories, subscribeTables, subscribeOrders,
  subscribeServiceRequests, subscribePayments, subscribeExpenses, subscribeReviews,
  subscribeEmployees, subscribeAttendance,
} from './firestore'
import type {
  MenuItem, Category, TableInfo, Order, ServiceRequest, Payment, Expense,
  Review, AttendanceRecord, Employee,
} from '../types'

interface FetcherMap {
  products: MenuItem[]
  categories: Category[]
  tables: TableInfo[]
  orders: Order[]
  serviceRequests: ServiceRequest[]
  payments: Payment[]
  expenses: Expense[]
  reviews: Review[]
  employees: Employee[]
  attendance: AttendanceRecord[]
}

export type FeedKey = keyof FetcherMap

export interface FeedSnapshot<T> {
  data: T[]
  error: string | null
  loading: boolean
}

type Fetcher<K extends FeedKey> = (
  onData: (data: FetcherMap[K]) => void,
  onError: (msg: string) => void,
) => Unsubscribe

const FETCHERS: { [K in FeedKey]: Fetcher<K> } = {
  products: subscribeProducts,
  categories: subscribeCategories,
  tables: subscribeTables,
  orders: subscribeOrders,
  serviceRequests: subscribeServiceRequests,
  payments: subscribePayments,
  expenses: subscribeExpenses,
  reviews: subscribeReviews,
  employees: subscribeEmployees,
  attendance: subscribeAttendance,
}

interface FeedState {
  data: unknown[]
  error: string | null
  loaded: boolean
  listeners: Set<() => void>
  unsub: Unsubscribe | null
}

const feeds = new Map<FeedKey, FeedState>()

function emit(feed: FeedState) {
  feed.listeners.forEach((l) => l())
}

function getFeed(key: FeedKey): FeedState {
  let feed = feeds.get(key)
  if (!feed) {
    feed = { data: [], error: null, loaded: false, listeners: new Set(), unsub: null }
    feeds.set(key, feed)
  }
  if (!feed.unsub) {
    const f: Fetcher<FeedKey> = FETCHERS[key]
    feed.unsub = f(
      (data) => { feed.data = data; feed.error = null; feed.loaded = true; emit(feed) },
      (msg) => { feed.error = msg; feed.loaded = true; emit(feed) },
    )
  }
  return feed
}

export function useFeed<K extends FeedKey>(key: K): FeedSnapshot<FetcherMap[K]> {
  const [, setTick] = useState(0)
  useEffect(() => {
    const feed = getFeed(key)
    const listener = () => setTick((t) => t + 1)
    feed.listeners.add(listener)
    // Sincroniza con datos ya cargados por otra vista.
    listener()
    return () => { feed.listeners.delete(listener) }
  }, [key])
  const feed = feeds.get(key)
  return {
    data: (feed?.data ?? []) as FetcherMap[K],
    error: feed?.error ?? null,
    loading: !feed?.loaded,
  }
}
