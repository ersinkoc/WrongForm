import { statfs, writeFile } from 'node:fs/promises'
import type { SqlExecutor } from '@wrongform/kernel'
import { afterEach, expect, test, vi } from 'vitest'
import { seedInstallCapacity } from './install-capacity-fixture.js'

vi.mock('node:fs/promises', () => ({ statfs: vi.fn(), writeFile: vi.fn() }))

const GiB = 1024 ** 3
const scope = { tenantId: 'tenant', formId: 'form' }
const report = '/capacity.json'

function availableSpace(bytes: number) {
  vi.mocked(statfs).mockResolvedValue({ type: 0, bsize: 1, frsize: 1, blocks: bytes, bfree: bytes, bavail: bytes, files: 0, ffree: 0 })
}

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

test('stops when the multi-organization forecast no longer leaves the configured reserve', async () => {
  vi.stubEnv('WRONGFORM_CAPACITY_RESERVE_GIB', '12')
  availableSpace(108 * GiB)
  let inserted = 0
  const query: SqlExecutor['query'] = async (statement, parameters) => {
    if (statement.includes('INSERT INTO core.submissions')) {
      inserted += Number(parameters?.[4]) - Number(parameters?.[3]) + 1
    }
    if (statement.includes('pg_database_size')) {
      let bytesPerResponse = 1_800
      if (inserted >= 3_000_000) bytesPerResponse = 2_350
      else if (inserted >= 2_000_000) bytesPerResponse = 2_100
      return [{ databaseBytes: GiB + inserted * bytesPerResponse, postgres: '19.0' }]
    }
    return []
  }

  await expect(seedInstallCapacity({ query }, scope, 'full', report)).rejects.toThrow('disk forecast exceeds available space')
  const reports = vi.mocked(writeFile).mock.calls.map(([, data]) => JSON.parse(String(data)) as unknown)
  expect(reports).toEqual([
    expect.objectContaining({ status: 'seeding', sampleResponses: 500_000, reserveBytes: 12 * GiB }),
    expect.objectContaining({ status: 'seeding', sampleResponses: 2_030_050, reserveBytes: 12 * GiB }),
    expect.objectContaining({ status: 'insufficient-disk', sampleResponses: inserted, reserveBytes: 12 * GiB }),
  ])
  expect(inserted).toBeGreaterThanOrEqual(3_000_000)
  expect(inserted).toBeLessThan(3_050_000)
})

test.each([
  { configured: undefined, minimum: 8 },
  { configured: '12', minimum: 12 },
])('checks the $minimum GiB reserve before the first database write', async ({ configured, minimum }) => {
  vi.stubEnv('WRONGFORM_CAPACITY_RESERVE_GIB', configured)
  availableSpace(minimum * GiB - 1)
  const query = vi.fn<SqlExecutor['query']>()

  await expect(seedInstallCapacity({ query }, scope, 'full', report)).rejects.toThrow(`less than ${minimum} GiB available`)
  expect(query).not.toHaveBeenCalled()
  expect(vi.mocked(writeFile).mock.calls.map(([path, data]) => [path, JSON.parse(String(data))])).toEqual([[report, {
    mode: 'full', status: 'insufficient-disk', sampleResponses: 0, targetResponses: 50_000_000,
    availableBytes: minimum * GiB - 1, reserveBytes: minimum * GiB,
  }]])
})

test('records the inserted count and stops before the next batch below reserve', async () => {
  vi.stubEnv('WRONGFORM_CAPACITY_RESERVE_GIB', '8')
  availableSpace(12 * GiB)
  let inserted = 0
  const query: SqlExecutor['query'] = async (statement, parameters) => {
    if (statement.includes('INSERT INTO core.submissions')) {
      inserted += Number(parameters?.[4]) - Number(parameters?.[3]) + 1
      availableSpace(7 * GiB)
    }
    if (statement.includes('pg_database_size')) return [{ databaseBytes: GiB, postgres: '19.0' }]
    return []
  }

  await expect(seedInstallCapacity({ query }, scope, 'smoke', report)).rejects.toThrow('less than 8 GiB available')
  expect(inserted).toBe(10_000)
  expect(vi.mocked(writeFile).mock.calls.map(([, data]) => JSON.parse(String(data)))).toEqual([{
    mode: 'smoke', status: 'insufficient-disk', sampleResponses: 10_000, targetResponses: 40_000,
    availableBytes: 7 * GiB, reserveBytes: 8 * GiB,
  }])
})

test('rejects a reserve below the minimum before accessing storage', async () => {
  vi.stubEnv('WRONGFORM_CAPACITY_RESERVE_GIB', '7')
  const query = vi.fn<SqlExecutor['query']>()

  await expect(seedInstallCapacity({ query }, scope, 'full', report)).rejects.toThrow()
  expect(statfs).not.toHaveBeenCalled()
  expect(query).not.toHaveBeenCalled()
})
