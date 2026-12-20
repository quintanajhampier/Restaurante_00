import { useState } from 'react'
import { Icon } from '../components/Icon'
import { ErrorBanner } from '../components/SharedUI'
import { useAuth } from '../lib/auth'
import { subscribeReviews, updateReview } from '../lib/firestore'
import type { ReviewKind, ReviewStatus } from '../types'

export function ReviewsView() {
  const [reviews, setReviews] = useState<Review[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | ReviewStatus>('all')
  const [responding, setResponding] = useState<Review | null>(null)

  useEffect(() => subscribeReviews((items) => { setReviews(items); setLoading(false) }, setError), [])

  const filtered = filter === 'all' ? reviews : reviews.filter((r) => r.status === filter)
  const statusLabel: Record<ReviewStatus, string> = { pendiente: 'Pendiente', en_revision: 'En revisión', resuelto: 'Resuelto' }
  const kindLabel: Record<ReviewKind, string> = { comentario: 'Comentario', sugerencia: 'Sugerencia', queja: 'Queja' }

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <button className={`filter-button ${filter === 'all' ? 'active' : ''}`} style={filter === 'all' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('all')}>Todas <b>{reviews.length}</b></button>
        <button className={`filter-button ${filter === 'pendiente' ? 'active' : ''}`} style={filter === 'pendiente' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('pendiente')}>Pendientes <b>{reviews.filter((r) => r.status === 'pendiente').length}</b></button>
        <button className={`filter-button ${filter === 'en_revision' ? 'active' : ''}`} style={filter === 'en_revision' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('en_revision')}>En revisión <b>{reviews.filter((r) => r.status === 'en_revision').length}</b></button>
        <button className={`filter-button ${filter === 'resuelto' ? 'active' : ''}`} style={filter === 'resuelto' ? { background: '#2a2d28', color: 'white', borderColor: '#2a2d28' } : {}} onClick={() => setFilter('resuelto')}>Resueltas <b>{reviews.filter((r) => r.status === 'resuelto').length}</b></button>
      </div>
    </div>
    <ErrorBanner message={error} onClose={() => setError(null)} />
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando reseñas…</p></div> :
    <div className="table-card">
      <div className="data-row data-head" style={{ gridTemplateColumns: '.7fr .6fr 2fr .8fr 1fr' }}><span>TIPO</span><span>MESA</span><span>MENSAJE</span><span>ESTADO</span><span>ACCIONES</span></div>
      {filtered.length === 0 ? <div className="empty-state"><p>No hay reseñas {filter === 'all' ? '' : 'en este estado'}. Las que envíen los clientes aparecerán aquí en tiempo real.</p></div> :
      filtered.map((r) => <div className="data-row" key={r.id} style={{ gridTemplateColumns: '.7fr .6fr 2fr .8fr 1fr' }}>
        <span className="product-cell"><span><strong>{kindLabel[r.kind]}</strong><small>{'★'.repeat(r.rating)}</small></span></span>
        <span>{r.tableNumber || '—'}</span>
        <span><small style={{ display: 'block', whiteSpace: 'normal', lineHeight: 1.4 }}>"{r.message}"</small>{r.adminResponse && <small style={{ display: 'block', marginTop: 4, color: '#5f8b53' }}>Respuesta: {r.adminResponse}</small>}{r.solution && <small style={{ display: 'block', marginTop: 2, color: '#6187a9' }}>Solución: {r.solution}</small>}</span>
        <span><span className={`status-badge ${r.status === 'resuelto' ? 'ready' : r.status === 'en_revision' ? 'prep' : 'busy'}`}><i/>{statusLabel[r.status]}</span></span>
        <div className="row-actions">
          <button className="secondary" style={{ padding: '6px 10px', fontSize: 9, borderRadius: 7, border: '1px solid #dbdad1', background: '#fff' }} onClick={() => setResponding(r)}>Gestionar</button>
        </div>
      </div>)}
    </div>}
    {responding && <ReviewManageForm review={responding} onClose={() => setResponding(null)} />}
  </div>
}

function ReviewManageForm({ review, onClose }: { review: Review; onClose: () => void }) {
  const [status, setStatus] = useState<ReviewStatus>(review.status)
  const [adminResponse, setAdminResponse] = useState(review.adminResponse ?? '')
  const [solution, setSolution] = useState(review.solution ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      await updateReview(review.id, { status, adminResponse: adminResponse.trim() || undefined, solution: solution.trim() || undefined })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al actualizar la reseña.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Gestionar reseña</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body">
        <div className="login-error" style={{ background: '#f7f6f1', borderColor: '#e5e4dc', color: '#555' }}>
          <strong style={{ display: 'block', marginBottom: 4 }}>{'★'.repeat(review.rating)} · Mesa {review.tableNumber || '—'}</strong>
          "{review.message}"
        </div>
        <label className="form-field"><span>Estado del caso</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as ReviewStatus)}>
            <option value="pendiente">Pendiente</option>
            <option value="en_revision">En revisión</option>
            <option value="resuelto">Resuelto</option>
          </select>
        </label>
        <label className="form-field"><span>Respuesta del administrador</span><textarea value={adminResponse} onChange={(e) => setAdminResponse(e.target.value)} placeholder="Respuesta interna o nota del caso…"/></label>
        <label className="form-field"><span>Solución aplicada</span><textarea value={solution} onChange={(e) => setSolution(e.target.value)} placeholder="Acción tomada para resolver el caso…"/></label>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </div>
  </div>
}
