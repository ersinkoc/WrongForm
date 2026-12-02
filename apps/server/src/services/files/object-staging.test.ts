import { expect, test, vi } from 'vitest'
import { createObjectStagingStorage } from './object-staging.js'
import { maxUploadChunk } from './tus-protocol.js'

const datePrefix = 't/tnt_01ARZ3NDEKTSV4RRFFQ69G5FAV/2026/12/'
const staging = `${datePrefix}upl_01ARZ3NDEKTSV4RRFFQ69G5FAV`
const other = `${datePrefix}upl_01ARZ3NDEKTSV4RRFFQ69G5FAW`
const canonical = `${datePrefix}fil_01ARZ3NDEKTSV4RRFFQ69G5FAV`
const encoder = new TextEncoder()

function stream(bytes: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

function store() {
  const data = new Map<string, Uint8Array>()
  const calls: { key: string; range: { start: number; end: number } | undefined }[] = []
  class Provider {
    async put(key: string, value: ReadableStream<Uint8Array>, { size }: { size: number; mime: string }) {
      const bytes = new Uint8Array(await new Response(value).arrayBuffer())
      expect(bytes.byteLength).toBe(size)
      data.set(key, bytes)
    }

    async get(key: string, range?: { start: number; end: number }) {
      calls.push({ key, range })
      const bytes = data.get(key)
      if (!bytes) throw new Error('Part not found')
      return stream(range ? bytes.slice(range.start, range.end + 1) : bytes)
    }

    async head(key: string) {
      const bytes = data.get(key)
      return bytes ? { size: bytes.length } : null
    }

    async *list(prefix: string) {
      for (const key of [...data.keys()].sort()) {
        const bytes = data.get(key)
        if (key.startsWith(prefix) && bytes) yield { key, size: bytes.length }
      }
    }

    async delete(key: string) {
      data.delete(key)
    }
  }
  const provider = new Provider()
  return { data, calls, provider, driver: createObjectStagingStorage(provider, provider.list.bind(provider)) }
}

test('overwrites only the retried offset and streams contiguous ranges through private parts', async () => {
  const { driver, data, calls } = store()
  await driver.append(staging, stream(encoder.encode('abcd')), 0)
  await driver.append(staging, stream(encoder.encode('NOPE')), 4)
  await driver.append(staging, stream(encoder.encode('EF')), 4)
  await driver.append(staging, stream(encoder.encode('ghi')), 6)
  expect([...data.keys()]).toEqual([`${staging}/parts/0000000000`, `${staging}/parts/0000000004`, `${staging}/parts/0000000006`])
  expect(await driver.head(staging)).toEqual({ size: 9 })
  expect(await new Response(await driver.get(staging, { start: 2, end: 6 })).text()).toBe('cdEFg')
  expect(calls.map(({ key, range }) => [key.slice(-10), range])).toEqual([
    ['0000000000', { start: 2, end: 3 }], ['0000000004', undefined], ['0000000006', { start: 0, end: 0 }],
  ])
  expect(await new Response(await driver.get(staging)).text()).toBe('abcdEFghi')
})

test('fails on staging gaps and keeps oversized chunks out of storage', async () => {
  const { driver, data } = store()
  await expect(driver.append(staging, stream(new Uint8Array(maxUploadChunk + 1)), 0)).rejects.toThrow('Upload part exceeds its limit')
  expect(data.size).toBe(0)
  await driver.append(staging, stream(encoder.encode('one')), 0)
  await driver.append(staging, stream(encoder.encode('gap')), 5)
  await expect(driver.head(staging)).rejects.toThrow('Upload parts are not contiguous')
  await expect(new Response(await driver.get(staging, { start: 0, end: 7 })).arrayBuffer()).rejects.toThrow('Upload parts are not contiguous')
  await expect(driver.append(canonical, stream(encoder.encode('no')), 0)).rejects.toThrow('Invalid staging offset')
})

test('checks listed sizes and cancels the provider stream when reading stops', async () => {
  const { driver, provider } = store()
  await driver.append(staging, stream(encoder.encode('four')), 0)
  const get = vi.spyOn(provider, 'get').mockResolvedValueOnce(stream(encoder.encode('two')))
  await expect(new Response(await driver.get(staging)).arrayBuffer()).rejects.toThrow('Stored upload part was incomplete')

  const cancel = vi.fn()
  get.mockResolvedValueOnce(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(encoder.encode('fo')) },
    cancel,
  }))
  const reader = (await driver.get(staging)).getReader()
  expect(await reader.read()).toEqual({ value: encoder.encode('fo'), done: false })
  await reader.cancel()
  expect(cancel).toHaveBeenCalledOnce()
})

test('removes only the specified staging prefix and leaves canonical objects readable', async () => {
  const { driver } = store()
  const bytes = encoder.encode('safe')
  await driver.put(canonical, stream(bytes), { size: bytes.length, mime: 'text/plain' })
  for (let offset = 0; offset < 103; offset++) await driver.append(staging, stream(new Uint8Array([offset])), offset)
  await driver.append(other, stream(bytes), 0)
  await driver.delete(staging)
  await driver.delete(staging)
  expect(await driver.head(staging)).toBeNull()
  expect(await new Response(await driver.get(canonical)).text()).toBe('safe')
  expect(await new Response(await driver.get(other)).text()).toBe('safe')
})
