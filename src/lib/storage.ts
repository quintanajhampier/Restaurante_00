import { uploadImage, uploadVideo, type CloudinaryUploadResult } from './cloudinaryService'

export { uploadVideo }

export async function uploadProductImage(file: File): Promise<CloudinaryUploadResult> {
  return await uploadImage(file, 'casa-misti/products')
}

export async function uploadAttendancePhoto(file: File): Promise<CloudinaryUploadResult> {
  return await uploadImage(file, 'casa-misti/attendance')
}
