import { useState, useEffect } from 'react'
import { Icon } from '../components/Icon'
import { ErrorBanner } from '../components/SharedUI'
import { useAuth } from '../lib/auth'
import { subscribeEmployees, subscribeAttendance, updateEmployeeStatus, createEmployeeRecord } from '../lib/firestore'
import { ROLE_LABELS } from '../types'
import type { Employee, AttendanceRecord } from '../types'

export function EmployeesView() {
  const [employees, setEmployees] = useState<Employee[]>([])
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { user } = useAuth()

  useEffect(() => {
    const unsubE = subscribeEmployees((items) => { setEmployees(items); setLoading(false) }, setError)
    const unsubA = subscribeAttendance(setAttendance, setError)
    return () => { unsubE(); unsubA() }
  }, [])

  const today = new Date().toLocaleDateString('en-CA')
  const todayRecords = attendance.filter((a) => a.date === today)

  const toggleStatus = async (emp: Employee) => {
    // Cambiar el estado requiere permisos de propietario (las reglas
    // de Firestore lo validan también en el servidor).
    try {
      await updateEmployeeStatus(emp.uid, emp.status === 'active' ? 'inactive' : 'active')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el empleado.')
    }
  }

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <span><i className="free"/>{employees.filter((e) => e.status === 'active').length} activos</span>
        <span><i className="busy"/>{todayRecords.filter((r) => !r.checkOutAt).length} trabajando ahora</span>
      </div>
      <button className="primary" onClick={() => setShowForm(true)}><Icon name="plus"/> Nuevo trabajador</button>
    </div>
    <ErrorBanner message={error ?? null} onClose={() => setError(null)} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando equipo…</p></div> :
    <>
    <div className="table-card">
      <div className="data-row data-head" style={{ gridTemplateColumns: '1.3fr 1fr 1fr .9fr 40px' }}><span>TRABAJADOR</span><span>ROL</span><span>ESTADO</span><span>HOY</span><span></span></div>
      {employees.length === 0 ? <div className="empty-state"><p>No hay trabajadores registrados.</p></div> :
      employees.map((emp) => {
        const record = todayRecords.find((r) => r.employeeId === emp.uid)
        return <div className="data-row" key={emp.uid} style={{ gridTemplateColumns: '1.3fr 1fr 1fr .9fr 40px' }}>
          <span className="product-cell"><span><strong>{emp.fullName || 'Sin nombre'}</strong><small>{emp.email}</small></span></span>
          <span>{ROLE_LABELS[emp.role]}</span>
          <span>
            {user?.role === 'owner'
              ? <button className="toggle-button" style={{ padding: '5px 10px', fontSize: 10 }} onClick={() => toggleStatus(emp)}>
                  <i className={`toggle ${emp.status === 'active' ? 'on' : ''}`}/> {emp.status === 'active' ? 'Activo' : 'Inactivo'}
                </button>
              : <span>{emp.status === 'active' ? 'Activo' : 'Inactivo'}</span>}
          </span>
          <span>{record ? (record.checkOutAt ? `Salida ${new Date(record.checkOutAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}` : `Entrada ${new Date(record.checkInAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}`) : '—'}</span>
          <div className="row-actions"></div>
        </div>
      })}
    </div>

    <div className="panel" style={{ padding: 19 }}>
      <div className="panel-head"><div><p className="eyebrow">ASISTENCIA</p><h2>Registros de hoy</h2></div><span className="live"><i/> {todayRecords.length} registros</span></div>
      {todayRecords.length === 0 ? <div className="empty-state"><p>Sin registros de asistencia hoy.</p></div> :
      todayRecords.map((r) => {
        const hours = r.checkOutAt ? ((r.checkOutAt - r.checkInAt) / 3600000).toFixed(1) : null
        const emp = employees.find((e) => e.uid === r.employeeId)
        const late = new Date(r.checkInAt).getHours() >= 9
        return <div className="activity-row" key={r.id}>
          <div className={`status-dot ${late ? 'amber' : 'green'}`}/>
          <div><strong>{r.employeeName || emp?.fullName || r.employeeId}</strong><span>{late ? 'Entrada tardía' : 'Puntual'} · entrada {new Date(r.checkInAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}{r.checkOutAt ? ` · salida ${new Date(r.checkOutAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}` : ' · aún trabajando'}</span></div>
          <time>{hours ? `${hours} h` : 'En curso'}</time>
        </div>
      })}
    </div>
    </>}
    {showForm && <EmployeeForm onClose={() => setShowForm(false)} />}
  </div>
}

function EmployeeForm({ onClose }: { onClose: () => void }) {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'admin' | 'cashier' | 'kitchen' | 'waiter'>('waiter')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    setError(null)
    if (!fullName.trim() || !email.trim()) { setError('El nombre y el correo son obligatorios.'); return }
    setSaving(true)
    try {
      await createEmployeeRecord(fullName.trim(), email.trim().toLowerCase(), role)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al registrar al trabajador.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Nuevo trabajador</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        <label className="form-field"><span>Nombre completo</span><input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ej. Lucía Torres"/></label>
        <label className="form-field"><span>Correo de acceso</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correo@casamisti.pe"/></label>
        <label className="form-field"><span>Rol</span>
          <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            <option value="waiter">Mesero</option>
            <option value="kitchen">Cocina</option>
            <option value="cashier">Caja</option>
            <option value="admin">Administrador</option>
          </select>
        </label>
        <div className="login-error" style={{ background: '#f3ebd7', borderColor: '#e4d5ae', color: '#8a6a25' }}>
          El trabajador deberá iniciar sesión con este correo. Si aún no tiene cuenta de Firebase Auth, créala desde la consola; el rol quedará vinculado automáticamente.
        </div>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Guardando…' : 'Registrar trabajador'}</button>
      </div>
    </div>
  </div>
}
