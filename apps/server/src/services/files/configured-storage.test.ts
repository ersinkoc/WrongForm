import { v } from '@oxog/vld'
import type { StorageDriver } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { configuredUploadStorage } from './configured-storage.js'
import { createLocalStorage } from './local-driver.js'

test('selects the installed primary and keeps the configured local driver available', async () => {
  const local = createLocalStorage('/private/files')
  const put = vi.fn<StorageDriver['put']>()
  const connection = { bucket: 'fixtures', region: 'us-east-1', forcePathStyle: true }
  const describe = vi.fn((name: string) => {
    const configSchema = v.record(v.unknown())
    if (name === 'local') return { create: () => local, configSchema }
    if (name === 's3') return {
      create: (input: unknown) => {
        expect(input).toEqual(connection)
        return { put, get: local.get, head: local.head, delete: local.delete, async *list() {} }
      },
      configSchema,
    }
  })
  const storage = configuredUploadStorage({ default: 's3', localRoot: '/private/files', s3: connection }, describe)
  expect(describe.mock.calls).toEqual([['local'], ['s3']])
  expect(storage?.additional?.get('local')?.name).toBe('local')
  expect(storage?.name).toBe('s3')
  const key = 't/tnt_01ARZ3NDEKTSV4RRFFQ69G5FAV/2026/12/upl_01ARZ3NDEKTSV4RRFFQ69G5FAV'
  await storage?.driver.append(key, new Response('foo').body ?? expect.unreachable(), 0)
  expect(put).toHaveBeenCalledWith(`${key}/parts/0000000000`, expect.any(ReadableStream), { size: 3, mime: 'application/octet-stream' })
})

test('leaves cloud providers unconfigured until selected and rejects an unavailable chosen cloud driver', () => {
  const describe = vi.fn(() => undefined)
  expect(configuredUploadStorage({ default: 'local' }, describe)).toBeUndefined()
  expect(describe).not.toHaveBeenCalled()
  expect(() => configuredUploadStorage({ default: 'azure' }, describe)).toThrow(expect.objectContaining({
    code: 'validation.wrongform_storage',
  }))
  expect(() => configuredUploadStorage({ default: 'azure', azure: { container: 'fixtures', connectionString: 'fixture' } }, describe))
    .toThrow(expect.objectContaining({ code: 'validation.wrongform_storage' }))
})
