import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { Icon } from './Icon'
import type { PanelType } from '../types'
import { PANEL_LABELS, PANEL_ICONS } from '../types'

const PANELS: PanelType[] = ['admin', 'kitchen', 'cashier', 'waiter', 'client']

const PANEL_DESCRIPTIONS: Record<PanelType, string> = {
  admin: 'Gestión completa del restaurante',
  kitchen: 'Pedidos y preparación',
  cashier: 'Cobros y cuentas',
  waiter: 'Atención a mesas',
  client: 'Menú QR del cliente',
}

export function LoginScreen() {
  const { loginStaff, loginClientEmail, registerClient, loginClient, resetPassword, error } = useAuth()
  const [selectedPanel, setSelectedPanel] = useState<PanelType | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  const [clientLoading, setClientLoading] = useState(false)
  const [showReset, setShowReset] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  // Paso del flujo cliente: null = aún no eligió, 'choose' = escoger
  // entre correo o acceso rápido, 'login' / 'register' = formularios.
  const [clientStep, setClientStep] = useState<'choose' | 'login' | 'register' | null>(null)

  const displayError = localError || error

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError(null)
    if (!selectedPanel || selectedPanel === 'client') return

    if (!email.trim() || !password) {
      setLocalError('Completa tu correo y contraseña.')
      return
    }

    setLoading(true)
    try {
      await loginStaff(email.trim(), password, selectedPanel)
    } catch {
      // el error se establece en el contexto
    } finally {
      setLoading(false)
    }
  }

  const handleClientLogin = async () => {
    setLocalError(null)
    setClientLoading(true)
    try {
      await loginClient()
    } catch {
      // el error se establece en el contexto
    } finally {
      setClientLoading(false)
    }
  }

  const handleClientEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError(null)
    if (!email.trim() || !password) {
      setLocalError('Completa tu correo y contraseña.')
      return
    }
    setLoading(true)
    try {
      await loginClientEmail(email.trim(), password)
    } catch {
      // el error se establece en el contexto
    } finally {
      setLoading(false)
    }
  }

  const handleClientRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError(null)
    if (!email.trim() || !password) {
      setLocalError('Completa tu correo y contraseña.')
      return
    }
    if (password.length < 6) {
      setLocalError('La contraseña debe tener al menos 6 caracteres.')
      return
    }
    setLoading(true)
    try {
      await registerClient(email.trim(), password, name)
    } catch {
      // el error se establece en el contexto
    } finally {
      setLoading(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError(null)
    if (!email.trim()) {
      setLocalError('Escribe tu correo para enviar el enlace.')
      return
    }
    try {
      await resetPassword(email.trim())
      setResetSent(true)
    } catch {
      // el error se establece en el contexto
    }
  }

  const handleSelectPanel = (panel: PanelType) => {
    setSelectedPanel(panel)
    setLocalError(null)
    if (panel === 'client') {
      setClientStep('choose')
    }
  }

  const clientCard = (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="logo-mark">S</div>
          <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
        </div>
        <button className="panel-back" onClick={() => { setSelectedPanel(null); setClientStep(null); setLocalError(null) }}>
          <Icon name="arrow" size={14} /> Volver
        </button>
        {clientStep === 'choose' && <>
          <h1 className="login-title">¿Cómo quieres entrar?</h1>
          <p className="login-subtitle">Casa Misti · Menú QR del cliente</p>
          <div className="panel-selector">
            <button className="panel-option" onClick={() => setClientStep('login')}>
              <div className="panel-option-icon"><Icon name="users" size={22} /></div>
              <div className="panel-option-text">
                <strong>Cliente frecuente</strong>
                <span>Entrar con mi correo y ver mi historial de pedidos</span>
              </div>
              <Icon name="arrow" size={16} />
            </button>
            <button className="panel-option" onClick={() => setClientStep('register')}>
              <div className="panel-option-icon"><Icon name="plus" size={22} /></div>
              <div className="panel-option-text">
                <strong>Crear cuenta</strong>
                <span>Regístrate con tu correo para guardar tus pedidos</span>
              </div>
              <Icon name="arrow" size={16} />
            </button>
            <button className="panel-option" onClick={handleClientLogin} disabled={clientLoading}>
              <div className="panel-option-icon"><Icon name="phone" size={22} /></div>
              <div className="panel-option-text">
                <strong>Entrar sin correo</strong>
                <span>Para clientes casuales, sin dejar historial</span>
              </div>
              <Icon name="arrow" size={16} />
            </button>
          </div>
          {displayError && <div className="login-error">{displayError}</div>}
        </>}
        {clientStep === 'login' && <>
          <h1 className="login-title">Bienvenido de vuelta</h1>
          <p className="login-subtitle">Ingresa con tu correo de cliente</p>
          <form className="login-form" onSubmit={handleClientEmailLogin}>
            <label className="login-field">
              <span>Correo</span>
              <div className="login-input-wrap">
                <Icon name="users" size={16} />
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tucorreo@gmail.com" autoComplete="email" disabled={loading} />
              </div>
            </label>
            <label className="login-field">
              <span>Contraseña</span>
              <div className="login-input-wrap">
                <Icon name="lock" size={16} />
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" disabled={loading} />
              </div>
            </label>
            {displayError && <div className="login-error">{displayError}</div>}
            <button type="submit" className="login-submit" disabled={loading}>
              {loading ? 'Verificando…' : 'Entrar al menú'}
              {!loading && <Icon name="arrow" size={16} />}
            </button>
            <button type="button" className="login-reset-link" onClick={() => setClientStep('choose')} disabled={loading}>
              Usar otro método de acceso
            </button>
          </form>
        </>}
        {clientStep === 'register' && <>
          <h1 className="login-title">Crea tu cuenta</h1>
          <p className="login-subtitle">Guarda tu historial de pedidos en Casa Misti</p>
          <form className="login-form" onSubmit={handleClientRegister}>
            <label className="login-field">
              <span>Nombre (opcional)</span>
              <div className="login-input-wrap">
                <Icon name="users" size={16} />
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Lucía Torres" disabled={loading} />
              </div>
            </label>
            <label className="login-field">
              <span>Correo</span>
              <div className="login-input-wrap">
                <Icon name="users" size={16} />
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tucorreo@gmail.com" autoComplete="email" disabled={loading} />
              </div>
            </label>
            <label className="login-field">
              <span>Contraseña</span>
              <div className="login-input-wrap">
                <Icon name="lock" size={16} />
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mínimo 6 caracteres" autoComplete="new-password" disabled={loading} />
              </div>
            </label>
            {displayError && <div className="login-error">{displayError}</div>}
            <button type="submit" className="login-submit" disabled={loading}>
              {loading ? 'Creando cuenta…' : 'Crear cuenta y entrar'}
              {!loading && <Icon name="arrow" size={16} />}
            </button>
            <button type="button" className="login-reset-link" onClick={() => setClientStep('choose')} disabled={loading}>
              Usar otro método de acceso
            </button>
          </form>
        </>}
        {clientStep === null && <div className="login-loading"><div className="login-spinner" /><p>Conectando al menú QR…</p></div>}
      </div>
    </div>
  )

  // Reset password view
  if (showReset) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="login-brand">
            <div className="logo-mark">S</div>
            <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
          </div>
          <h1 className="login-title">Recuperar contraseña</h1>
          <p className="login-subtitle">Te enviaremos un enlace a tu correo</p>
          {resetSent ? (
            <div className="login-success">
              <div className="login-success-icon"><Icon name="check" size={24} /></div>
              <h2>Correo enviado</h2>
              <p>Revisa tu bandeja y sigue las instrucciones para restablecer tu contraseña.</p>
              <button className="login-submit" onClick={() => { setShowReset(false); setResetSent(false) }}>
                Volver al inicio de sesión
              </button>
            </div>
          ) : (
            <form className="login-form" onSubmit={handleResetPassword}>
              <label className="login-field">
                <span>Correo</span>
                <div className="login-input-wrap">
                  <Icon name="users" size={16} />
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="usuario@casamisti.pe" autoComplete="email" />
                </div>
              </label>
              {displayError && <div className="login-error">{displayError}</div>}
              <button type="submit" className="login-submit">Enviar enlace <Icon name="arrow" size={16} /></button>
              <button type="button" className="login-reset-link" onClick={() => setShowReset(false)}>Volver al inicio de sesión</button>
            </form>
          )}
        </div>
      </div>
    )
  }

  // Flujo del cliente: elegir cómo entrar (correo o acceso rápido)
  if (selectedPanel === 'client' && clientStep) {
    return clientCard
  }

  // Panel selector view
  if (!selectedPanel) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="login-brand">
            <div className="logo-mark">S</div>
            <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
          </div>
          <h1 className="login-title">¿A qué panel quieres entrar?</h1>
          <p className="login-subtitle">Casa Misti · Selecciona tu área</p>
          <div className="panel-selector">
            {PANELS.map((panel) => (
              <button key={panel} className="panel-option" onClick={() => handleSelectPanel(panel)} disabled={clientLoading && panel === 'client'}>
                <div className="panel-option-icon"><Icon name={PANEL_ICONS[panel]} size={22} /></div>
                <div className="panel-option-text">
                  <strong>{PANEL_LABELS[panel]}</strong>
                  <span>{PANEL_DESCRIPTIONS[panel]}</span>
                </div>
                <Icon name="arrow" size={16} />
              </button>
            ))}
          </div>
          {displayError && <div className="login-error">{displayError}</div>}
        </div>
      </div>
    )
  }

  // Staff login form (admin, kitchen, cashier, waiter)
  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="logo-mark">S</div>
          <div><strong>Salvia</strong><span>RESTAURANT OS</span></div>
        </div>

        <button className="panel-back" onClick={() => { setSelectedPanel(null); setLocalError(null) }}>
          <Icon name="arrow" size={14} /> Cambiar panel
        </button>

        <h1 className="login-title">Acceso a {PANEL_LABELS[selectedPanel]}</h1>
        <p className="login-subtitle">{PANEL_DESCRIPTIONS[selectedPanel]}</p>

        <form className="login-form" onSubmit={handleStaffLogin}>
          <label className="login-field">
            <span>Correo</span>
            <div className="login-input-wrap">
              <Icon name="users" size={16} />
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="usuario@casamisti.pe" autoComplete="email" disabled={loading} />
            </div>
          </label>
          <label className="login-field">
            <span>Contraseña</span>
            <div className="login-input-wrap">
              <Icon name="lock" size={16} />
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" disabled={loading} />
            </div>
          </label>
          {displayError && <div className="login-error">{displayError}</div>}
          <button type="submit" className="login-submit" disabled={loading}>
            {loading ? 'Verificando…' : `Entrar a ${PANEL_LABELS[selectedPanel]}`}
            {!loading && <Icon name="arrow" size={16} />}
          </button>
          <button type="button" className="login-reset-link" onClick={() => setShowReset(true)} disabled={loading}>
            ¿Olvidaste tu contraseña?
          </button>
        </form>
      </div>
    </div>
  )
}
