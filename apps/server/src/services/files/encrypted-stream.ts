import { createCipheriv, createDecipheriv, createSecretKey, hkdfSync, randomBytes } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { v } from '@oxog/vld'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import { respondentFileIdSchema } from './tus-protocol.js'

const blockSize = 64 * 1024
const tagSize = 16
const saltSize = 16
const headerSize = 1 + saltSize
const format = 1
const byteCount = v.number().int().min(0).max(blockSize * 2 ** 32)
const scopeSchema = v.strictObject({
  tenantId: tenantIdSchema, fileId: respondentFileIdSchema, keyVersion: v.number().int().min(1).max(2_147_483_647), size: byteCount,
})
type FileScope = v.infer<typeof scopeSchema>

const blocks = (size: number) => Math.max(1, Math.ceil(size / blockSize))

export function encryptedFileSize(size: number): number {
  const checked = byteCount.parse(size)
  return headerSize + checked + blocks(checked) * tagSize
}

class FileInput {
  #pending: Uint8Array = Buffer.alloc(0)
  #done = false
  #closed = false
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>

  constructor(source: ReadableStream<Uint8Array>, private readonly invalid: WfError) {
    this.reader = source.getReader()
  }

  async #next(): Promise<void> {
    while (!this.#pending.length && !this.#done) {
      const part = await this.reader.read()
      if (part.done) this.#done = true
      else this.#pending = part.value
    }
  }

  async read(size: number): Promise<Buffer> {
    const output = Buffer.alloc(size)
    let offset = 0
    while (offset < size) {
      await this.#next()
      if (this.#done) throw this.invalid
      const length = Math.min(size - offset, this.#pending.length)
      output.set(this.#pending.subarray(0, length), offset)
      this.#pending = this.#pending.subarray(length)
      offset += length
    }
    return output
  }

  async expectEnd(): Promise<void> {
    await this.#next()
    if (!this.#done) throw this.invalid
  }

  close(reason?: unknown): void {
    if (this.#closed) return
    this.#closed = true
    if (!this.#done) void this.reader.cancel(reason).catch(() => {})
    this.reader.releaseLock()
    this.#pending = Buffer.alloc(0)
  }
}

function nonceFor(index: number) {
  const nonce = Buffer.alloc(12)
  nonce.writeUInt32BE(index, 8)
  return nonce
}

function sealBlock(key: KeyObject, context: Buffer, index: number, block: Buffer) {
  const nonce = nonceFor(index)
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: tagSize })
  cipher.setAAD(Buffer.concat([context, nonce.subarray(8)]))
  try { return Buffer.concat([cipher.update(block), cipher.final(), cipher.getAuthTag()]) }
  finally { block.fill(0) }
}

function openBlock(key: KeyObject, context: Buffer, index: number, block: Buffer, invalid: WfError) {
  const nonce = nonceFor(index)
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: tagSize })
  decipher.setAAD(Buffer.concat([context, nonce.subarray(8)]))
  decipher.setAuthTag(block.subarray(block.length - tagSize))
  const output = decipher.update(block.subarray(0, block.length - tagSize))
  try {
    decipher.final()
    return output
  } catch {
    output.fill(0)
    throw invalid
  }
}

function fileKey(key: KeyObject, header: Buffer, context: Buffer): KeyObject {
  const derived = Buffer.from(hkdfSync('sha256', key, header.subarray(1), context, 32))
  try { return createSecretKey(derived) }
  finally { derived.fill(0) }
}

function processFile(source: ReadableStream<Uint8Array>, dataKey: Uint8Array, scope: FileScope, decode: boolean) {
  const { tenantId, fileId, keyVersion, size } = scopeSchema.parse(scope)
  if (dataKey.byteLength !== 32) throw new WfError('encryption.invalid_key', 'The response data key must contain 32 bytes')
  const master = createSecretKey(dataKey)
  const context = Buffer.from(JSON.stringify(['wrongform.file-content', format, tenantId, fileId, keyVersion, size]))
  const invalid = decode
    ? new WfError('encryption.invalid_file_ciphertext', 'The encrypted file could not be authenticated')
    : new WfError('encryption.invalid_file_size', 'The file content does not match its stored size')
  const input = new FileInput(source, invalid)
  const count = blocks(size)
  let key: KeyObject | undefined
  let index = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!key) {
          const header = decode ? await input.read(headerSize) : Buffer.concat([Buffer.of(format), randomBytes(saltSize)])
          if (header[0] !== format) throw invalid
          key = fileKey(master, header, context)
          if (!decode) { controller.enqueue(header); return }
        }
        const last = index === count - 1
        const length = Math.min(size - index * blockSize, blockSize)
        const frame = await input.read(length + (decode ? tagSize : 0))
        if (last) await input.expectEnd()
        const output = decode ? openBlock(key, context, index, frame, invalid) : sealBlock(key, context, index, frame)
        if (output.length) controller.enqueue(output)
        index += 1
        if (last) { input.close(); controller.close() }
      } catch (error) {
        input.close(error)
        throw error
      }
    },
    cancel(reason) { input.close(reason) },
  }, { highWaterMark: 0 })
}

export const encryptFileStream = (source: ReadableStream<Uint8Array>, key: Uint8Array, file: FileScope) => processFile(source, key, file, false)
export const decryptFileStream = (source: ReadableStream<Uint8Array>, key: Uint8Array, file: FileScope) => processFile(source, key, file, true)
