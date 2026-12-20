import { useState } from 'react'
import { Icon } from '../components/Icon'
import { ErrorBanner } from '../components/SharedUI'
import { subscribeExpenses, createExpense, deleteExpense } from '../lib/firestore'
import { fmtMoney, startOfToday, startOfWeek, startOfMonth } from '../staff/shared'
import type { ExpenseCategory } from '../types'

export function ExpensesView() {
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => subscribeExpenses((items) => { setExpenses(items); setLoading(false) }, setError), [])

  const today = startOfToday()
  const week = startOfWeek()
  const month = startOfMonth()
  const total = (from: number) => expenses.filter((e) => e.createdAt >= from).reduce((s, e) => s + e.total, 0)

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <span><i className="free"/>Hoy {fmtMoney(total(today))}</span>
        <span><i className="busy"/>Semana {fmtMoney(total(week))}</span>
        <span><i className="busy"/>Mes {fmtMoney(total(month))}</span>
      </div>
      <button className="primary" onClick={() => setShowForm(true)}><Icon name="plus"/> Nuevo registro</button>
    </div>
    <ErrorBanner message={error} onClose={() => setError(null)} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando gastos…</p></div> :
    <div className="table-card">
      <div className="data-row data-head" style={{ gridTemplateColumns: '1fr 1.4fr 1fr .8fr .8fr 40px' }}><span>FECHA</span><span>INGREDIENTE / INSUMO</span><span>PROVEEDOR</span><span>CANTIDAD</span><span>TOTAL</span><span></span></div>
      {expenses.length === 0 ? <div className="empty-state"><p>No hay gastos registrados. Usa "Nuevo registro" para agregar el primero.</p></div> :
      expenses.map((e) => <div className="data-row" key={e.id} style={{ gridTemplateColumns: '1fr 1.4fr 1fr .8fr .8fr 40px' }}>
        <span>{e.date}</span>
        <span className="product-cell"><span><strong>{e.ingredient}</strong><small>{e.description}</small></span></span>
        <span>{e.supplier}</span>
        <span>{e.quantity}</span>
        <strong>{fmtMoney(e.total)}</strong>
        <div className="row-actions"><button className="icon-button" onClick={() => { if (confirm('¿Eliminar este registro de gasto?')) deleteExpense(e.id) }}><Icon name="trash" size={14}/></button></div>
      </div>)}
    </div>}
    {showForm && <ExpenseForm onClose={() => setShowForm(false)} />}
  </div>
}

function ExpenseForm({ onClose }: { onClose: () => void }) {
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA'))
  const [description, setDescription] = useState('')
  const [supplier, setSupplier] = useState('')
  const [ingredient, setIngredient] = useState('')
  const [quantity, setQuantity] = useState('')
  const [unitCost, setUnitCost] = useState(0)
  const [total, setTotal] = useState(0)
  const [category, setCategory] = useState<ExpenseCategory>('ingredientes')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    setError(null)
    if (!ingredient.trim()) { setError('El ingrediente o insumo es obligatorio.'); return }
    if (total <= 0) { setError('El total debe ser mayor a cero.'); return }
    setSaving(true)
    try {
      await createExpense({ date, description: description.trim(), supplier: supplier.trim(), ingredient: ingredient.trim(), quantity: quantity.trim(), unitCost, total, category })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar el gasto.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Nuevo registro de gasto</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        <div className="form-row">
          <label className="form-field"><span>Fecha de compra</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)}/></label>
          <label className="form-field"><span>Categoría</span>
            <select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
              <option value="ingredientes">Ingredientes</option>
              <option value="bebidas">Bebidas</option>
              <option value="insumos">Insumos</option>
              <option value="servicios">Servicios</option>
              <option value="otros">Otros</option>
            </select>
          </label>
        </div>
        <label className="form-field"><span>Ingrediente o insumo</span><input value={ingredient} onChange={(e) => setIngredient(e.target.value)} placeholder="Ej. Arroz superior"/></label>
        <label className="form-field"><span>Descripción (opcional)</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Detalle de la compra…"/></label>
        <div className="form-row">
          <label className="form-field"><span>Proveedor</span><input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Ej. Mercado Central"/></label>
          <label className="form-field"><span>Cantidad</span><input value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Ej. 25 kg"/></label>
        </div>
        <div className="form-row">
          <label className="form-field"><span>Costo unitario (S/)</span><input type="number" step="0.01" min="0" value={unitCost} onChange={(e) => setUnitCost(parseFloat(e.target.value) || 0)}/></label>
          <label className="form-field"><span>Total (S/)</span><input type="number" step="0.01" min="0" value={total} onChange={(e) => setTotal(parseFloat(e.target.value) || 0)}/></label>
        </div>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Guardando…' : 'Guardar gasto'}</button>
      </div>
    </div>
  </div>
}
