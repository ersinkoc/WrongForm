import type { FormViewProps } from '@wrongform/renderer'

export function createPreviewUploads(): FormViewProps['uploads'] {
  const images = new Map<string, Blob>()
  return {
    async upload(file, options) {
      options?.signal?.throwIfAborted()
      const fileId = `preview-${crypto.randomUUID()}`
      if (options?.retainLocalPreview) images.set(fileId, file)
      return { fileId, name: file.name, size: file.size, mime: file.type || 'application/octet-stream' }
    },
    localPreview: id => images.get(id),
    discardLocalPreview: id => { images.delete(id) },
  }
}
