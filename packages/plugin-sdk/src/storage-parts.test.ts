import { expect, test, vi } from 'vitest'
import { readStorageParts } from './storage-parts.js'

function input(...chunks: number[][]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk))
      controller.close()
    },
  })
}

async function collect(parts: AsyncIterable<Uint8Array>) {
  const collected: number[][] = []
  for await (const part of parts) collected.push([...part])
  return collected
}

test('reads exact storage parts across the boundaries of incoming chunks', async () => {
  const size = 8
  const parts = readStorageParts(input([1], [], [2, 3, 4, 5], [6, 7, 8]), size, 3)
  expect(await collect(parts)).toEqual([[1, 2, 3], [4, 5, 6], [7, 8]])
  expect(await collect(readStorageParts(input(), 0, 3))).toEqual([[]])
  expect(await collect(readStorageParts(input([1, 2, 3]), 3, 3))).toEqual([[1, 2, 3]])
})

test('checks EOF before yielding the final part and cancels an abandoned input', async () => {
  const overlong = readStorageParts(input([1, 2], [3]), 2, 2)
  await expect(overlong.next()).rejects.toThrow('Storage stream exceeds its declared size')
  await expect(collect(readStorageParts(input([1, 2]), 3, 2))).rejects.toThrow('Storage stream is shorter than its declared size')
  const cancel = vi.fn()
  const source = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1, 2])) }, cancel })
  const parts = readStorageParts(source, 4, 2)
  await expect(parts.next()).resolves.toMatchObject({ done: false, value: new Uint8Array([1, 2]) })
  await parts.return(undefined)
  expect(cancel).toHaveBeenCalledOnce()
  expect(source.locked).toBe(false)
})
