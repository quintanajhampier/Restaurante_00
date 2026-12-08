import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { subscribeAttendance, checkIn, checkOut } from '../lib/firestore'
import { uploadImage } from '../lib/storage'
import type { AttendanceRecord } from '../types'

// Registro de asistencia del personal: selfie al iniciar el día en el
// local (cámara del celular o archivo) + opción de marcar la salida.
// El registro llega en tiempo real al panel de Asistencia del admin.
export function AttendanceCheckIn() {
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showCamera, setShowCamera] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  useEffect(() => subscribeAttendance(setRecords, (m) => setError(m)), [])

  const today = new Date().toLocaleDateString('en-CA')
  const todayRecord = records.find((r) => r.date === today)
  const openRecord = todayRecord && !todayRecord.checkOutAt ? todayRecord : null

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }
  useEffect(() => stopCamera, [])

  const openCamera = async () => {
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } })
      streamRef.current = stream
      setPreview(null)
      setShowCamera(true)
      requestAnimationFrame(() => {
        if (videoRef.current) videoRef.current.srcObject = stream
      })
    } catch {
      setError('No se pudo abrir la cámara. Usa la opción de subir una foto.')
    }
  }

  const takePhoto = () => {
    const video = videoRef.current
    if (!video) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth || 640
    canvas.height = video.videoHeight || 480
    canvas.getContext('2d')?.drawImage(video, 0, 0)
    setPreview(canvas.toDataURL('image/jpeg', 0.85))
  }

  const pickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setPreview(reader.result as string)
    reader.readAsDataURL(file)
  }

  const confirmCheckIn = async () => {
    if (!preview) return
    setBusy(true)
    setError(null)
    try {
      let blob: Blob
      try {
        blob = await (await fetch(preview)).blob()
      } catch {
        throw new Error('No se pudo procesar la foto.')
      }
      const file = new File([blob], `asistencia-${Date.now()}.jpg`, { type: 'image/jpeg' })
      const result = await uploadImage(file, 'casa-misti/asistencia')
      await checkIn(result.url)
      setPreview(null)
      setShowCamera(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar tu entrada.')
    } finally {
      setBusy(false)
      stopCamera()
    }
  }

  const handleCheckOut = async () => {
    setBusy(true)
    setError(null)
    try {
      await checkOut()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar tu salida.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="attendance-checkin">
    {error && <div className="login-error" style={{ margin: '0 0 10px' }}><span style={{ flex: 1 }}>{error}</span><button onClick={() => setError(null)} style={{ border: 0, background: 'none', color: '#b44f35', fontWeight: 800 }}>×</button></div>}
    {openRecord
      ? <button className="checkin-card out" onClick={handleCheckOut} disabled={busy}>
          <Icon name="check" size={16}/>
          <div><strong>Ya registraste tu entrada</strong><span>Entrada {new Date(openRecord.checkInAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · toca para marcar tu salida</span></div>
          <Icon name="logout" size={14}/>
        </button>
      : <button className="checkin-card" onClick={openCamera} disabled={busy}>
          <Icon name="image" size={16}/>
          <div><strong>Marcar mi entrada</strong><span>Tómate una foto para iniciar el día</span></div>
          <Icon name="arrow" size={14}/>
        </button>}
    {showCamera && <div className="modal-backdrop" onClick={() => { setShowCamera(false); stopCamera(); setPreview(null) }}>
      <div className="product-form-modal" onClick={(e) => e.stopPropagation()}>
        <div className="form-modal-head"><h2>Registrar mi entrada</h2><button className="modal-close" onClick={() => { setShowCamera(false); stopCamera(); setPreview(null) }}><Icon name="close" size={18}/></button></div>
        <div className="form-modal-body">
          <div className="camera-area">
            {preview
              ? <img src={preview} alt="Vista previa"/>
              : <video ref={videoRef} autoPlay playsInline muted/>}
          </div>
          <div className="camera-actions">
            {preview
              ? <>
                <button className="secondary" onClick={() => setPreview(null)} disabled={busy}>Retomar</button>
                <button className="primary" onClick={confirmCheckIn} disabled={busy}>{busy ? 'Registrando…' : 'Confirmar entrada'}</button>
              </>
              : <>
                <button className="secondary" onClick={() => fileRef.current?.click()}>Subir foto</button>
                <button className="primary" onClick={takePhoto}><Icon name="image" size={14}/> Tomar foto</button>
              </>}
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={pickFile} style={{ display: 'none' }}/>
          </div>
        </div>
      </div>
    </div>}
  </div>
}
