interface Dimensions { readonly width: number; readonly height: number }
export interface CropWindow extends Dimensions { readonly x: number; readonly y: number }
export interface CropPosition { readonly aspect: number; readonly zoom: number; readonly horizontal: number; readonly vertical: number }

export function fitImageDimensions(source: Dimensions, limit: number): Dimensions {
  const scale = Math.min(1, limit / Math.max(source.width, source.height))
  return { width: Math.max(1, Math.round(source.width * scale)), height: Math.max(1, Math.round(source.height * scale)) }
}

export function cropWindow(source: Dimensions, position: CropPosition): CropWindow {
  const { aspect, zoom, horizontal, vertical } = position
  const availableWidth = Math.min(source.width, source.height * aspect) / zoom
  const width = Math.max(1, Math.round(availableWidth))
  const height = Math.max(1, Math.round(availableWidth / aspect))
  return { width, height, x: Math.round((source.width - width) * horizontal / 100), y: Math.round((source.height - height) * vertical / 100) }
}

export async function encodeImage(file: File, bitmap: ImageBitmap, source: CropWindow, limit: number): Promise<File> {
  const size = fitImageDimensions(source, limit)
  if (size.width === bitmap.width && size.height === bitmap.height) return file
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas is unavailable')
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, source.x, source.y, source.width, source.height, 0, 0, size.width, size.height)
  const result = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, file.type, 0.9))
  if (!result) throw new Error('Image encoding failed')
  const name = result.type === file.type ? file.name : `${file.name.replace(/\.[^.]+$/u, '')}.png`
  return new File([result], name, { type: result.type, lastModified: file.lastModified })
}
