import { once } from 'node:events'
import { createServer, type Socket } from 'node:net'
import { expect, test, vi } from 'vitest'
import { createClamAvScan } from './clamav.js'

const maximumFrame = 1024 ** 2

async function withDaemon(handle: (socket: Socket) => void, check: (endpoint: { host: string; port: number }) => Promise<void>) {
  const sockets = new Set<Socket>()
  await using daemon = createServer(socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    handle(socket)
  }).listen(0, '127.0.0.1')
  await once(daemon, 'listening')
  const address = daemon.address()
  if (!address || typeof address === 'string') expect.unreachable('Missing ClamAV fixture listener')
  try {
    await check({ host: address.address, port: address.port })
  } finally {
    for (const socket of sockets) socket.destroy()
  }
}

function frameHeader(length: number) {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(length)
  return header
}

function body(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

test.each([
  ['stream: OK', { clean: true }],
  ['stream: Eicar-Signature FOUND', { clean: false, signature: 'Eicar-Signature' }],
])('writes bounded frames and accepts complete %s replies', async (reply, result) => {
  const bytes = new Uint8Array(maximumFrame + 2).fill(0x7d)
  const tail = new Uint8Array([0x78])
  const expected = Buffer.concat([
    Buffer.from('zINSTREAM\0'), frameHeader(maximumFrame), bytes.subarray(0, maximumFrame),
    frameHeader(2), bytes.subarray(maximumFrame), frameHeader(1), tail, frameHeader(0),
  ])
  const received: Buffer[] = []
  let length = 0
  await withDaemon(socket => socket.on('data', chunk => {
    if (!Buffer.isBuffer(chunk)) return expect.unreachable('Expected binary ClamAV protocol')
    received.push(chunk)
    length += chunk.byteLength
    if (length >= expected.byteLength) {
      socket.write(reply.slice(0, 7))
      socket.end(reply.slice(7) + '\0')
    }
  }), async endpoint => {
    const scan = createClamAvScan()
    expect(await scan(body(bytes, new Uint8Array(), tail), endpoint)).toEqual(result)
    expect(Buffer.concat(received)).toEqual(expected)
  })
})

test.each(['stream: ERROR\0', 'stream: OK', 'stream: OK\0extra', 'x'.repeat(1_025)])('rejects invalid daemon replies', async reply => {
  let received = 0
  await withDaemon(socket => socket.on('data', chunk => {
    received += chunk.length
    if (received >= Buffer.byteLength('zINSTREAM\0') + 4) socket.end(reply)
  }), async endpoint => {
    await expect(createClamAvScan()(body(), endpoint)).rejects.toThrow('ClamAV')
  })
})

test('cancels the unresolved source on premature success and deadline', async () => {
  for (const respond of [true, false]) {
    const cancel = vi.fn()
    const source = new ReadableStream<Uint8Array>({ cancel })
    await withDaemon(socket => {
      if (respond) socket.once('data', () => { socket.end('stream: OK\0') })
    }, async endpoint => {
      const expected = respond ? 'ClamAV replied before the upload ended' : 'ClamAV scan timed out'
      await expect(createClamAvScan(100)(source, endpoint)).rejects.toThrow(expected)
      expect(cancel).toHaveBeenCalledOnce()
      expect(source.locked).toBe(false)
    })
  }
})
