import { useState, useEffect } from 'react'
import { Icon } from '../components/Icon'
import { Logo, ErrorBanner } from '../components/SharedUI'
import {
  subscribeTables, subscribeOrders, createTable, deleteTable,
  ensureTableToken, regenerateTableToken,
} from '../lib/firestore'
import { activeTableIds } from '../staff/shared'
import type { IconName, TableInfo } from '../types'

export function TablesView() {
  const [tables, setTables] = useState<TableInfo[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [newNumber, setNewNumber] = useState('')
  const [newSeats, setNewSeats] = useState(4)
  const [qrTable, setQrTable] = useState<TableInfo | null>(null)

  useEffect(() => {
    const unsub = subscribeTables((items) => { setTables(items); setLoading(false) })
    const unsubO = subscribeOrders(setOrders)
    return () => { unsub(); unsubO() }
  }, [])

  const statusLabels: Record<TableInfo['status'], string> = { free: 'Disponible', busy: 'Ocupada', prep: 'En preparación', ready: 'Pedido listo', due: 'Cuenta pendiente' }
  // Estado automático: la mesa está ocupada mientras tenga un pedido
  // activo y vuelve a estar disponible en cuanto queda pagado.
  const occupied = activeTableIds(orders)
  const effectiveStatus = (t: TableInfo): TableInfo['status'] => occupied.has(t.id) ? 'busy' : t.status

  const handleCreate = async () => {
    if (!newNumber.trim()) return
    await createTable(newNumber.trim(), newSeats)
    setNewNumber('')
    setNewSeats(4)
    setShowForm(false)
  }

  // Mesas creadas antes de los enlaces QR no tienen token: se genera
  // uno en cuanto se abre esta vista.
  useEffect(() => {
    for (const t of tables) {
      if (!t.token) void ensureTableToken(t.id, t.token)
    }
  }, [tables])

  const tableLink = (t: TableInfo): string => {
    const baseUrl = import.meta.env.VITE_PUBLIC_APP_URL?.replace(/\/+$/, '') || 'https://restaurante-00-bdni.vercel.app'
    return `${baseUrl}/mesa?mesa=${t.token}`
  }

  const handleRegenerate = async (t: TableInfo) => {
    if (!confirm(`¿Regenerar el QR de la mesa ${t.number}? Los enlaces y códigos ya impresos dejarán de funcionar.`)) return
    try {
      await regenerateTableToken(t.id)
      alert(`QR de la mesa ${t.number} regenerado. Vuelve a descargar e imprimir el código.`)
    } catch {
      alert('No se pudo regenerar el QR de la mesa.')
    }
  }

  const copyLink = async (t: TableInfo) => {
    try {
      await navigator.clipboard.writeText(tableLink(t))
      alert(`Enlace de la mesa ${t.number} copiado.`)
    } catch {
      alert(tableLink(t))
    }
  }

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="summary-pills">
        <span><i className="free"/>{tables.filter((t) => effectiveStatus(t) === 'free').length} disponibles</span>
        <span><i className="busy"/>{tables.filter((t) => effectiveStatus(t) !== 'free').length} ocupadas</span>
      </div>
      <button className="primary" onClick={() => setShowForm(true)}><Icon name="plus"/> Nueva mesa</button>
    </div>
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando mesas…</p></div> :
    <div className="tables-grid">{tables.map((t) => <article className="table-tile" key={t.id}>
      <div className="table-tile-top"><span>MESA</span>
        <div className="row-actions">
          <button onClick={() => { if (confirm(`¿Eliminar la mesa ${t.number}?`)) deleteTable(t.id) }}><Icon name="trash" size={14}/></button>
        </div>
      </div>
      <strong>{t.number}</strong>
      <span className={`status-badge ${effectiveStatus(t)}`}><i/>{statusLabels[effectiveStatus(t)]}</span>
      <div className="table-meta"><span>Asientos <b>{t.seats}</b></span></div>
      <div className="table-qr-actions" style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <button className="secondary" style={{ flex: 1, padding: '6px 8px', fontSize: 10, borderRadius: 7, border: '1px solid #dbdad1', background: '#fff' }} onClick={() => setQrTable(t)}>
          <Icon name="grid" size={12}/> Ver QR
        </button>
        <button className="secondary" style={{ flex: 1, padding: '6px 8px', fontSize: 10, borderRadius: 7, border: '1px solid #dbdad1', background: '#fff' }} onClick={() => void copyLink(t)}>
          <Icon name="arrow" size={12}/> Copiar enlace
        </button>
      </div>
      <button className="secondary" style={{ width: '100%', padding: '6px 8px', fontSize: 10, borderRadius: 7, border: '1px solid #dbdad1', background: '#fff', marginTop: 6 }} onClick={() => void handleRegenerate(t)}>
        <Icon name="settings" size={12}/> Regenerar QR
      </button>
    </article>)}</div>}
    {qrTable && <QrModal table={qrTable} link={tableLink(qrTable)} onClose={() => setQrTable(null)} />}
    {showForm && <div className="modal-backdrop" onClick={() => setShowForm(false)}>
      <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
        <div className="form-modal-head"><h2>Nueva mesa</h2><button className="modal-close" onClick={() => setShowForm(false)}><Icon name="close" size={18}/></button></div>
        <div className="form-modal-body">
          <label className="form-field"><span>Número de mesa</span><input value={newNumber} onChange={(e) => setNewNumber(e.target.value)} placeholder="Ej. 09"/></label>
          <label className="form-field"><span>Asientos</span><input type="number" min="1" max="20" value={newSeats} onChange={(e) => setNewSeats(parseInt(e.target.value) || 4)}/></label>
        </div>
        <div className="form-modal-foot"><button className="secondary" onClick={() => setShowForm(false)}>Cancelar</button><button className="primary" onClick={handleCreate}>Crear mesa</button></div>
      </div>
    </div>}
  </div>
}

// Modal de QR: muestra el código real para imprimir y el enlace
// directo de la mesa (ej. https://…/mesa?mesa=<token>).
function QrModal({ table, link, onClose }: { table: TableInfo; link: string; onClose: () => void }) {
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    import('qrcode').then(({ toDataURL }) => toDataURL(link, { width: 320, margin: 2 }))
      .then((url) => { if (active) setQrDataUrl(url) })
      .catch(() => { if (active) setError('No se pudo generar el código QR.') })
    return () => { active = false }
  }, [link])

  const downloadQr = () => {
    if (!qrDataUrl) return
    const a = document.createElement('a')
    a.href = qrDataUrl
    a.download = `qr-mesa-${table.number}.png`
    a.click()
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" style={{ maxWidth: 360 }} onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head"><h2>Mesa {table.number}</h2><button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button></div>
      <div className="form-modal-body" style={{ alignItems: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {error ? <div className="login-error">{error}</div> :
          qrDataUrl ? <img src={qrDataUrl} alt={`QR de la mesa ${table.number}`} style={{ width: 220, height: 220, borderRadius: 12, border: '1px solid #e5e4dc' }}/> :
          <div className="login-loading"><div className="login-spinner"/><p>Generando QR…</p></div>}
        <p style={{ fontSize: 11, color: '#666', textAlign: 'center', wordBreak: 'break-all' }}>{link}</p>
        <p style={{ fontSize: 10, color: '#888', textAlign: 'center', margin: 0 }}>Quien escanee este código entra directo a la carta de la mesa {table.number}, sin inicio de sesión adicional.</p>
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => alert('Enlace copiado.'))}>Copiar enlace</button>
        <button className="primary" onClick={downloadQr} disabled={!qrDataUrl}>Descargar QR</button>
      </div>
    </div>
  </div>
}
