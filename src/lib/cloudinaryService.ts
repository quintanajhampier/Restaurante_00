const CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || 'restaurante00'
const UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || 'restaurante_00'

const IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
const IMAGE_MAX = 5 * 1024 * 1024
const VIDEO_TYPES = ['video/mp4']
const VIDEO_MAX = 20 * 1024 * 1024

interface CloudinaryResponse {
  secure_url: string
  public_id: string
  resource_type: string
}

export interface CloudinaryUploadResult {
  url: string
  publicId: string
  resourceType: string
}

function validateFile(file: File, kind: 'image' | 'video'): void {
  const types = kind === 'image' ? IMAGE_TYPES : VIDEO_TYPES
  const max = kind === 'image' ? IMAGE_MAX : VIDEO_MAX
  const label = kind === 'image' ? 'JPG, PNG o WebP (máx. 5 MB)' : 'MP4 (máx. 20 MB)'

  const mime = file.type.toLowerCase()
  if (!types.includes(mime)) {
    throw new Error(`Formato no permitido. Usa ${label}.`)
  }
  if (file.size > max) {
    throw new Error(kind === 'image'
      ? 'La imagen supera el límite de 5 MB.'
      : 'El video supera el límite de 20 MB.')
  }
}

async function validateBinarySignature(file: File, kind: 'image' | 'video'): Promise<void> {
  const buffer = await file.slice(0, 12).arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let valid = false
  if (kind === 'image') {
    // JPEG: FF D8 FF — PNG: 89 50 4E 47 — WEBP: RIFF....WEBP
    valid =
      (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
      (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) ||
      (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50)
  } else {
    // MP4: 'ftyp' at offset 4
    valid = bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
  }
  if (!valid) {
    throw new Error('El archivo parece estar dañado o su contenido no coincide con el formato.')
  }
}

function validateResponse(res: CloudinaryResponse): void {
  if (!res.secure_url || !res.public_id || !res.resource_type) {
    throw new Error('La respuesta de Cloudinary no es válida.')
  }
  try {
    const url = new URL(res.secure_url)
    if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com') {
      throw new Error()
    }
  } catch {
    throw new Error('La URL devuelta por Cloudinary no es segura.')
  }
}

export async function uploadImage(file: File, folder: string): Promise<CloudinaryUploadResult> {
  validateFile(file, 'image')
  await validateBinarySignature(file, 'image')
  return await performUpload(file, 'image', folder)
}

export async function uploadVideo(file: File, folder: string): Promise<CloudinaryUploadResult> {
  validateFile(file, 'video')
  await validateBinarySignature(file, 'video')
  return await performUpload(file, 'video', folder)
}

async function performUpload(file: File, kind: 'image' | 'video', folder: string): Promise<CloudinaryUploadResult> {
  const endpoint = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${kind}/upload`
  const formData = new FormData()
  formData.append('file', file)
  formData.append('upload_preset', UPLOAD_PRESET)
  formData.append('folder', folder)

  let response: Response
  try {
    response = await fetch(endpoint, { method: 'POST', body: formData })
  } catch {
    throw new Error('Sin conexión. No se pudo subir el archivo.')
  }

  if (!response.ok) {
    throw new Error('No se pudo subir el archivo. Intenta nuevamente.')
  }

  const data = (await response.json()) as CloudinaryResponse
  validateResponse(data)
  return { url: data.secure_url, publicId: data.public_id, resourceType: data.resource_type }
}
