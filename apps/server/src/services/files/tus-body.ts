import { maxUploadChunk, requireTusChunkType, TusProtocolError } from './tus-protocol.js'

const bodyDeadlineMs = 120_000

function invalidLength(): never {
  throw new TusProtocolError(400, 'upload.content_length', 'Upload data does not match Content-Length')
}

export function readUploadChunk(request: Request, expected?: number, remaining = maxUploadChunk) {
  return readBoundedUpload(request, Math.min(maxUploadChunk, remaining), expected, () => requireTusChunkType(request.headers))
}

export async function readBoundedUpload(request: Request, maximum: number, expected?: number, checkChunk?: () => void): Promise<Uint8Array> {
  if (expected !== undefined && expected > maximum) throw new TusProtocolError(413, 'upload.size', 'Upload data exceeds the available size')
  if (!request.body) {
    if (expected !== undefined && expected !== 0) return invalidLength()
    return new Uint8Array(0)
  }
  const reader = request.body.getReader()
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(bodyDeadlineMs)])
  const cancel = () => { void reader.cancel(signal.reason).catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const bytes = new Uint8Array(expected ?? maximum)
    let received = 0
    for (;;) {
      signal.throwIfAborted()
      const chunk = await reader.read()
      signal.throwIfAborted()
      if (chunk.done) break
      if (chunk.value.byteLength === 0) continue
      checkChunk?.()
      const end = received + chunk.value.byteLength
      if (end > maximum) throw new TusProtocolError(413, 'upload.size', 'Upload data exceeds the available size')
      if (end > bytes.byteLength) return invalidLength()
      bytes.set(chunk.value, received)
      received = end
    }
    if (expected !== undefined && received !== expected) return invalidLength()
    return bytes.subarray(0, received)
  } catch (error) {
    void reader.cancel(error).catch(() => {})
    if (signal.aborted) throw new TusProtocolError(408, 'upload.interrupted', 'Upload data was interrupted')
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
