export async function* readStorageParts(body: ReadableStream<Uint8Array>, size: number, partSize: number): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(partSize) || partSize <= 0) {
    throw new RangeError('Invalid storage stream size')
  }
  let remaining = size
  let buffer = new Uint8Array(Math.min(partSize, remaining))
  let filled = 0
  let ended = false
  const reader = body.getReader()
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) {
        ended = true
        break
      }
      if (chunk.value.byteLength > remaining) throw new Error('Storage stream exceeds its declared size')
      let consumed = 0
      while (consumed < chunk.value.byteLength) {
        const amount = Math.min(buffer.byteLength - filled, chunk.value.byteLength - consumed)
        buffer.set(chunk.value.subarray(consumed, consumed + amount), filled)
        filled += amount
        consumed += amount
        remaining -= amount
        if (filled === buffer.byteLength && remaining > 0) {
          yield buffer
          buffer = new Uint8Array(Math.min(partSize, remaining))
          filled = 0
        }
      }
    }
    if (remaining !== 0) throw new Error('Storage stream is shorter than its declared size')
    yield buffer
  } finally {
    if (!ended) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
