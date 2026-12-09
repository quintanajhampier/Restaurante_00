import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react'
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signInAnonymously,
  signOut,
  sendPasswordResetEmail,
  type User,
} from 'firebase/auth'
import { doc, getDoc, type Firestore } from 'firebase/firestore'
import type { Auth } from 'firebase/auth'
import { auth as authNullable, db as dbNullable, firebaseInitError } from './firebase'
import type { AuthUser, Role, StaffRole, PanelType } from '../types'
import { roleCanAccessPanel } from '../types'
import { clearClientVisit } from './clientSession'

// La app solo usa estas instancias cuando Firebase está inicializado;
// con configuración faltante se muestra la pantalla de error y no se llega aquí.
const auth = authNullable as Auth
const db = dbNullable as Firestore

interface AuthContextValue {
  user: AuthUser | null
  loading: boolean
  error: string | null
  loginStaff: (email: string, password: string, panel: PanelType) => Promise<void>
  loginClientEmail: (email: string, password: string) => Promise<void>
  registerClient: (email: string, password: string, name: string) => Promise<void>
  loginClient: () => Promise<void>
  logout: () => Promise<void>
  resetPassword: (email: string) => Promise<void>
  setActivePanel: (panel: PanelType) => void
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

// Devuelve el rol del personal, 'inactive' si el registro existe pero
// está desactivado, o null si no hay registro de empleado (cliente).
async function fetchUserRole(uid: string): Promise<StaffRole | 'inactive' | null> {
  const employeeDoc = await getDoc(doc(db, 'employees', uid))
  if (!employeeDoc.exists()) return null
  const data = employeeDoc.data()
  if (data.role && data.status === 'active') {
    return data.role as StaffRole
  }
  return 'inactive'
}

const ROLE_TO_DEFAULT_PANEL: Record<StaffRole, PanelType> = {
  owner: 'admin',
  admin: 'admin',
  kitchen: 'kitchen',
  cashier: 'cashier',
  waiter: 'waiter',
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!auth || firebaseInitError) {
      setLoading(false)
      return
    }
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser: User | null) => {
      setError(null)
      if (!firebaseUser) {
        setUser(null)
        setLoading(false)
        return
      }

      if (firebaseUser.isAnonymous) {
        setUser({
          uid: firebaseUser.uid,
          email: null,
          role: 'client',
          isAnonymous: true,
          activePanel: 'client',
        })
        setLoading(false)
        return
      }

      try {
        const role = await fetchUserRole(firebaseUser.uid)
        if (role === 'inactive') {
          await signOut(auth)
          setError('Tu cuenta está inactiva. Contacta al propietario.')
          setUser(null)
        } else if (role) {
          setUser({
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            role,
            isAnonymous: false,
            activePanel: ROLE_TO_DEFAULT_PANEL[role as StaffRole] ?? 'admin',
          })
        } else {
          // Cuenta sin registro de empleado: es un cliente con correo.
          setUser({
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            role: 'client',
            isAnonymous: false,
            activePanel: 'client',
          })
        }
      } catch {
        setError('No se pudo verificar tu permiso de acceso. Intenta nuevamente.')
        setUser(null)
      }
      setLoading(false)
    })

    return () => unsubscribe()
  }, [])

  const loginStaff = useCallback(async (email: string, password: string, panel: PanelType) => {
    setError(null)
    if (!auth) { setError('Firebase no está configurado.'); return }
    try {
      const credential = await signInWithEmailAndPassword(auth, email, password)
      const role = await fetchUserRole(credential.user.uid)
      if (!role || role === 'inactive') {
        await signOut(auth)
        throw new Error('Tu cuenta no tiene un rol asignado o está inactiva. Contacta al propietario.')
      }
      if (!roleCanAccessPanel(role, panel)) {
        await signOut(auth)
        const panelLabels: Record<PanelType, string> = {
          admin: 'Admin', kitchen: 'Cocina', cashier: 'Caja', waiter: 'Mozos', client: 'Cliente',
        }
        throw new Error(`Tu rol no tiene acceso al panel de ${panelLabels[panel]}.`)
      }
      setUser({
        uid: credential.user.uid,
        email: credential.user.email,
        role,
        isAnonymous: false,
        activePanel: panel,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al iniciar sesión.'
      if (message.includes('auth/invalid-credential') || message.includes('auth/wrong-password')) {
        setError('Correo o contraseña incorrectos.')
      } else if (message.includes('auth/user-not-found')) {
        setError('No existe una cuenta con este correo.')
      } else if (message.includes('auth/too-many-requests')) {
        setError('Demasiados intentos. Espera unos minutos e inténtalo de nuevo.')
      } else if (message.includes('auth/invalid-email')) {
        setError('El correo electrónico no es válido.')
      } else if (message.includes('auth/network-request-failed')) {
        setError('Sin conexión. Verifica tu internet e inténtalo de nuevo.')
      } else {
        setError(message)
      }
      throw err
    }
  }, [])

  // Cliente frecuente: entra con su correo. Si la cuenta pertenece al
  // personal se le indica que use su panel, no el menú del cliente.
  const loginClientEmail = useCallback(async (email: string, password: string) => {
    setError(null)
    if (!auth) { setError('Firebase no está configurado.'); return }
    try {
      const credential = await signInWithEmailAndPassword(auth, email, password)
      const role = await fetchUserRole(credential.user.uid)
      if (role && role !== 'inactive') {
        await signOut(auth)
        throw new Error('Este correo es del personal. Usa el panel de tu área.')
      }
      if (role === 'inactive') {
        await signOut(auth)
        throw new Error('Tu cuenta está inactiva. Contacta al restaurante.')
      }
      // onAuthStateChanged completa la sesión como cliente.
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al iniciar sesión.'
      if (message.includes('auth/invalid-credential') || message.includes('auth/wrong-password')) {
        setError('Correo o contraseña incorrectos.')
      } else if (message.includes('auth/user-not-found')) {
        setError('No existe una cuenta con este correo. Crea una cuenta primero.')
      } else if (message.includes('auth/too-many-requests')) {
        setError('Demasiados intentos. Espera unos minutos e inténtalo de nuevo.')
      } else if (message.includes('auth/invalid-email')) {
        setError('El correo electrónico no es válido.')
      } else if (message.includes('auth/network-request-failed')) {
        setError('Sin conexión. Verifica tu internet e inténtalo de nuevo.')
      } else {
        setError(message)
      }
      throw err
    }
  }, [])

  // Registro del cliente frecuente: crea su cuenta para que sus
  // pedidos queden guardados con historial en futuras visitas.
  const registerClient = useCallback(async (email: string, password: string, name: string) => {
    setError(null)
    if (!auth) { setError('Firebase no está configurado.'); return }
    try {
      const credential = await createUserWithEmailAndPassword(auth, email, password)
      if (name.trim()) {
        await updateProfile(credential.user, { displayName: name.trim() })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al crear la cuenta.'
      if (message.includes('auth/email-already-in-use')) {
        setError('Ya existe una cuenta con este correo. Inicia sesión con tu contraseña.')
      } else if (message.includes('auth/weak-password')) {
        setError('La contraseña debe tener al menos 6 caracteres.')
      } else if (message.includes('auth/invalid-email')) {
        setError('El correo electrónico no es válido.')
      } else if (message.includes('auth/network-request-failed')) {
        setError('Sin conexión. Verifica tu internet e inténtalo de nuevo.')
      } else {
        setError(message)
      }
      throw err
    }
  }, [])

  const loginClient = useCallback(async () => {
    setError(null)
    if (!auth) { setError('Firebase no está configurado.'); return }
    try {
      await signInAnonymously(auth)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al iniciar sesión anónima.'
      if (message.includes('auth/operation-not-allowed')) {
        setError('El inicio de sesión anónimo no está habilitado en Firebase Console.')
      } else {
        setError(message)
      }
      throw err
    }
  }, [])

  const logout = useCallback(async () => {
    setError(null)
    if (!auth) return
    // El cliente sin correo no deja rastro de su visita en el
    // dispositivo: al cerrar sesión se borra la mesa guardada.
    if (auth.currentUser?.isAnonymous) clearClientVisit()
    await signOut(auth)
  }, [])

  const resetPassword = useCallback(async (email: string) => {
    setError(null)
    if (!auth) { setError('Firebase no está configurado.'); return }
    try {
      await sendPasswordResetEmail(auth, email)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al enviar el correo.'
      if (message.includes('auth/user-not-found')) {
        setError('No existe una cuenta con este correo.')
      } else if (message.includes('auth/invalid-email')) {
        setError('El correo electrónico no es válido.')
      } else {
        setError(message)
      }
      throw err
    }
  }, [])

  const setActivePanel = useCallback((panel: PanelType) => {
    setUser((prev) => prev ? { ...prev, activePanel: panel } : prev)
  }, [])

  return (
    <AuthContext.Provider value={{ user, loading, error, loginStaff, loginClientEmail, registerClient, loginClient, logout, resetPassword, setActivePanel }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return ctx
}
