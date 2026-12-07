export interface StoredFileSource {
  readonly size: number
  read(start: number, length: number): Promise<Uint8Array>
}

export async function readStoredRange(source: StoredFileSource, start: number, length: number): Promise<Uint8Array> {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0 || start + length > source.size) {
    throw new RangeError('Invalid stored file range')
  }
  if (length === 0) return new Uint8Array(0)
  const bytes = await source.read(start, length)
  if (bytes.byteLength !== length) throw new Error('Incomplete stored file range')
  return bytes
}
