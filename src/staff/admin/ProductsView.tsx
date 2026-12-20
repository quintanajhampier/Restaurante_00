import { useState, useEffect, useRef } from 'react'
import { Icon } from '../components/Icon'
import { subscribeProducts, subscribeCategories, createProduct, updateProduct, deleteProduct } from '../lib/firestore'
import type { MenuItem, Category } from '../types'

export function ProductsView() {
  const [products, setProducts] = useState<MenuItem[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [activeCat, setActiveCat] = useState('all')
  const [editing, setEditing] = useState<MenuItem | null>(null)
  const [showForm, setShowForm] = useState(false)

  useEffect(() => {
    const unsubP = subscribeProducts((items) => { setProducts(items); setLoading(false) })
    const unsubC = subscribeCategories((cats) => setCategories(cats))
    return () => { unsubP(); unsubC() }
  }, [])

  const filtered = products.filter((p) => {
    const matchesSearch = !search || p.name.toLowerCase().includes(search.toLowerCase()) || p.description.toLowerCase().includes(search.toLowerCase())
    const matchesCat = activeCat === 'all' || p.category === activeCat
    return matchesSearch && matchesCat
  })

  const catCount = (catId: string) => catId === 'all' ? products.length : products.filter((p) => p.category === catId).length

  return <div className="module-view">
    <div className="module-toolbar">
      <div className="search"><Icon name="search"/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar producto o categoría"/></div>
      <button className="primary" onClick={() => { setEditing(null); setShowForm(true) }}><Icon name="plus"/> Nuevo producto</button>
    </div>
    <div className="category-tabs">
      <button className={activeCat === 'all' ? 'active' : ''} onClick={() => setActiveCat('all')}>Todos <b>{catCount('all')}</b></button>
      {categories.map((c) => <button key={c.id} className={activeCat === c.id ? 'active' : ''} onClick={() => setActiveCat(c.id)}>{c.name} <b>{catCount(c.id)}</b></button>)}
    </div>
    {loading ? <div className="loading-state"><div className="login-spinner"/><p>Cargando productos…</p></div> :
    <div className="table-card">
      <div className="data-row data-head"><span>PRODUCTO</span><span>CATEGORÍA</span><span>PRECIO</span><span>DISPONIBILIDAD</span><span></span><span></span></div>
      {filtered.length === 0 ? <div className="empty-state"><p>No hay productos para mostrar.</p></div> :
      filtered.map((p) => <div className="data-row" key={p.id}>
        <span className="product-cell"><img src={p.imageUrl || '/assets/chaufa.png'}/><span><strong>{p.name}</strong><small>{p.description}</small></span></span>
        <span>{categories.find((c) => c.id === p.category)?.name || 'Sin categoría'}</span>
        <strong>S/ {p.price.toFixed(2)}</strong>
        <span><i className={`toggle ${p.isAvailable ? 'on' : ''}`} /> {p.isAvailable ? 'Disponible' : 'Agotado'}</span>
        <span></span>
        <div className="row-actions">
          <button className="icon-button" onClick={() => { setEditing(p); setShowForm(true) }}><Icon name="edit" size={14}/></button>
          <button className="icon-button" onClick={async () => { if (confirm(`¿Eliminar "${p.name}"?`)) await deleteProduct(p.id) }}><Icon name="trash" size={14}/></button>
        </div>
      </div>)}
    </div>}
    {showForm && <ProductForm product={editing} categories={categories} onClose={() => setShowForm(false)} />}
  </div>
}

function ProductForm({ product, categories, onClose }: { product: MenuItem | null; categories: Category[]; onClose: () => void }) {
  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [price, setPrice] = useState(product?.price ?? 0)
  const [category, setCategory] = useState(product?.category ?? (categories[0]?.id ?? ''))
  const [isAvailable, setIsAvailable] = useState(product?.isAvailable ?? true)
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? '')
  const [imagePublicId, setImagePublicId] = useState<string>(product?.imagePublicId ?? '')
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const { uploadProductImage } = await import('../lib/storage')
      const result = await uploadProductImage(file)
      setImageUrl(result.url)
      setImagePublicId(result.publicId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al subir la imagen.')
    } finally {
      setUploading(false)
    }
  }

  const handleSave = async () => {
    setError(null)
    if (!name.trim()) { setError('El nombre es obligatorio.'); return }
    if (price < 0) { setError('El precio no puede ser negativo.'); return }
    setSaving(true)
    try {
      const data = { name: name.trim(), description: description.trim(), price, category, imageUrl, imagePublicId, isAvailable }
      if (product) {
        await updateProduct(product.id, data)
      } else {
        await createProduct(data)
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
      <div className="form-modal-head">
        <h2>{product ? 'Editar producto' : 'Nuevo producto'}</h2>
        <button className="modal-close" onClick={onClose}><Icon name="close" size={18}/></button>
      </div>
      <div className="form-modal-body">
        <label className="form-field"><span>Nombre</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Arroz chaufa especial"/></label>
        <label className="form-field"><span>Descripción</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ingredientes, preparación…"/></label>
        <div className="form-row">
          <label className="form-field"><span>Precio (S/)</span><input type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(parseFloat(e.target.value) || 0)}/></label>
          <label className="form-field"><span>Categoría</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              {categories.length === 0 && <option value="">Sin categorías</option>}
            </select>
          </label>
        </div>
        <label className="form-field"><span>Imagen del producto</span>
          <div className="image-upload-area">
            {imageUrl && <img src={imageUrl} className="image-preview" />}
            <input ref={fileRef} type="file" accept="image/jpeg,image/jpg,image/png,image/webp" onChange={handleImageUpload} style={{ display: 'none' }} />
            <button type="button" className="secondary" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? 'Subiendo…' : imageUrl ? 'Cambiar imagen' : 'Subir imagen (JPG, PNG, WebP · máx. 5 MB)'}
            </button>
          </div>
        </label>
        <label className="form-field"><span>Disponibilidad</span>
          <button type="button" className="toggle-button" onClick={() => setIsAvailable(!isAvailable)}>
            <i className={`toggle ${isAvailable ? 'on' : ''}`} /> {isAvailable ? 'Disponible' : 'Agotado'}
          </button>
        </label>
        {error && <div className="login-error">{error}</div>}
      </div>
      <div className="form-modal-foot">
        <button className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </div>
  </div>
}
