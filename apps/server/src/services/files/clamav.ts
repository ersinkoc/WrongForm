import { createConnection, type Socket } from 'node:net'
import type { ClamAvScan } from '@wrongform/kernel'

const frameBytes = 1024 ** 2
const replyBytes = 1_024
const timeoutMs = 30_000
const command = 'zINSTREAM\0'

function write(socket: Socket, bytes: string | Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.write(bytes, error => {
      if (error) reject(error)
      else resolve()
    })
  })
}

async function send(socket: Socket, reader: ReadableStreamDefaultReader<Uint8Array>, finish: () => void): Promise<void> {
  await write(socket, command)
  const header = Buffer.alloc(4)
  for (;;) {
    const next = await reader.read()
    if (next.done) break
    const bytes = next.value
    for (let start = 0; start < bytes.byteLength; start += frameBytes) {
      const part = bytes.subarray(start, start + frameBytes)
      header.writeUInt32BE(part.byteLength)
      await write(socket, header)
      await write(socket, part)
    }
  }
  header.writeUInt32BE(0)
  finish()
  await write(socket, header)
}

async function receive(socket: Socket, ended: () => boolean): Promise<Awaited<ReturnType<ClamAvScan>>> {
  const reply = Buffer.alloc(replyBytes)
  let length = 0
  for await (const packet of socket.iterator({ destroyOnReturn: false })) {
    const bytes: unknown = packet
    if (!Buffer.isBuffer(bytes) || length + bytes.length > reply.length) throw new Error('Invalid ClamAV reply length')
    const terminator = bytes.indexOf(0)
    if (terminator !== -1 && terminator !== bytes.length - 1) throw new Error('Invalid ClamAV reply terminator')
    const piece = terminator === -1 ? bytes : bytes.subarray(0, terminator)
    length += piece.copy(reply, length)
    if (terminator === -1) continue
    const verdict = reply.toString('utf8', 0, length)
    const infection = /^stream: ([^\p{Cc}\ufffd]{1,256}) FOUND$/u.exec(verdict)
    if (verdict !== 'stream: OK' && !infection?.[1]) throw new Error('ClamAV did not return a scan verdict')
    if (!ended()) throw new Error('ClamAV replied before the upload ended')
    return infection?.[1] ? { clean: false, signature: infection[1] } : { clean: true }
  }
  throw new Error('ClamAV disconnected before returning a scan verdict')
}

export function createClamAvScan(deadlineMs = timeoutMs): ClamAvScan {
  return async (stream, endpoint) => {
    const signal = AbortSignal.timeout(deadlineMs)
    const reader = stream.getReader()
    let socket: Socket | undefined
    let ended = false
    try {
      socket = createConnection({ ...endpoint, signal })
      const [verdict] = await Promise.all([
        receive(socket, () => ended),
        send(socket, reader, () => { ended = true }),
      ])
      return verdict
    } catch (error) {
      if (signal.aborted) throw new Error('ClamAV scan timed out', { cause: error })
      throw error
    } finally {
      socket?.destroy()
      if (!ended) void reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
}
