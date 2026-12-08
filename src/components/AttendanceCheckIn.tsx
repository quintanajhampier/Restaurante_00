import { useRef, useState } from 'react'
import { Icon } from './Icon'
import { checkIn, checkOut } from '../lib/firestore'
import { uploadAttendancePhoto } from '../lib/storage'
import type { AttendanceRecord } from '../types'

/**
 * Registro de asistencia del trabajador: toma una foto (selfie) al
 * iniciar y otra al terminar el día. La foto es obligatoria: sin
 * ella no se registra la asistencia.
 */
export function AttendanceCheckIn({ todayRecord }: { todayRecord: AttendanceRecord | null }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showCamera, setShowCamera] = useState<'in' | 'out' | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }

  const openCamera = async (kind: 'in' | 'out') => {
    setError(null)
    setShowCamera(kind)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
      streamRef.current = stream
      // Esperar a que el video monte para volcar el stream
      setTimeout(() => { if (videoRef.current) videoRef.current.srcObject = stream }, 50)
    } catch {
      setError('No se pudo abrir la cámara. Revisa los permisos del navegador.')
      setShowCamera(null)
    }
  }

  const capture = async () => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas || !showCamera) return
    setBusy(true)
    setError(null)
    try {
      canvas.width = video.videoWidth || 640
      canvas.height = video.videoHeight || 480
      canvas.getContext('2d')?.drawImage(video, 0, 0)
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
      if (!blob) throw new Error('No se pudo tomar la foto.')
      const file = new File([blob], `asistencia-${Date.now()}.jpg`, { type: 'image/jpeg' })
      const up = await uploadAttendancePhoto(file)
      if (showCamera === 'in') await checkIn(up.url, up.publicId)
      else await checkOut(up.url, up.publicId)
      stopCamera()
      setShowCamera(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al registrar la asistencia.')
    } finally {
      setBusy(false)
    }
  }

  const closeCamera = () => { stopCamera(); setShowCamera(null) }

  const time = (t: number) => new Date(t).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })

  return <div className="attendance-checkin">
    <div className="attendance-checkin-card">
      <div className="attendance-checkin-icon"><Icon name="calendar" size={22} /></div>
      <div className="attendance-checkin-info">
        <strong>{todayRecord ? 'Hoy ya registraste tu entrada' : 'Registra tu entrada'}</strong>
        <span>{todayRecord
          ? todayRecord.checkOutAt
            ? `Entrada ${time(todayRecord.checkInAt)} · salida ${time(todayRecord.checkOutAt)}. Día completo.`
            : `Entrada ${time(todayRecord.checkInAt)} · aún trabajas. Al terminar, registra tu salida.`
          : 'Toma una foto al llegar al local para marcar tu asistencia.'}</span>
      </div>
      {!todayRecord && <button className="attendance-btn in" disabled={busy} onClick={() => openCamera('in')}><Icon name="check" size={14} /> Marcar entrada</button>}
      {todayRecord && !todayRecord.checkOutAt && <button className="attendance-btn out" disabled={busy} onClick={() => openCamera('out')}>Marcar salida</button>}
    </div>
    {error && <div className="login-error" style={{ margin: '10px 0 0', display: 'flex', alignItems: 'center', gap: 10 }}>
      <span style={{ flex: 1 }}>{error}</span>
      <button onClick={() => setError(null)} style={{ border: 0, background: 'none', color: '#b44f35', fontWeight: 800 }}>×</button>
    </div>}
    {showCamera && <div className="modal-backdrop" onClick={closeCamera}>
      <div className="camera-modal" onClick={(e) => e.stopPropagation()}>
        <div className="form-modal-head">
          <h2>{showCamera === 'in' ? 'Foto de entrada' : 'Foto de salida'}</h2>
          <button className="modal-close" onClick={closeCamera}><Icon name="close" size={18} /></button>
        </div>
        <p className="camera-hint">Ubícate de frente a la cámara. La foto se envía automáticamente a la administración.</p>
        <div className="camera-preview"><video ref={videoRef} autoPlay playsInline muted /></div>
        <button className="attention-submit" disabled={busy} onClick={capture}>
          {busy ? 'Enviando…' : 'Tomar foto y registrar'}
        </button>
        <canvas ref={canvasRef} style={{ display: 'none' }} />
      </div>
    </div>}
  </div>
}
