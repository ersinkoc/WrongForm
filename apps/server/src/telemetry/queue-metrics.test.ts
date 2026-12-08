import { createHash, randomBytes } from 'node:crypto'
import type { QueueStatus } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createQueueMetrics } from './queue-metrics.js'

const token = randomBytes(32).toString('base64url')
const digest = createHash('sha256').update(token).digest()
const url = 'http://metrics.example.test/metrics'

function status(id: string, ready: number, paused = false): QueueStatus {
  return { id, ready, paused, queued: ready, deferred: 0, blocked: 0, active: 0, failed: 0, total: ready }
}

test('requires a valid bearer before inspecting any queue', async () => {
  const listQueueStatus = vi.fn(async () => [])
  const app = createQueueMetrics({ listQueueStatus }, digest)
  expect((await app.fetch(new Request(url))).status).toBe(401)
  expect((await app.fetch(new Request(url, { headers: { authorization: 'Bearer ' + randomBytes(32).toString('base64url') } }))).status).toBe(401)
  expect((await app.fetch(new Request(url, { method: 'POST' }))).status).toBe(404)
  expect(listQueueStatus).not.toHaveBeenCalled()
})

test('returns only the aggregate active queue backlog over multiple pages', async () => {
  const listQueueStatus = vi.fn(async () => [status('last-page-private-id', 3)])
  listQueueStatus.mockResolvedValueOnce(Array.from({ length: 200 }, (_, index) => status('private-' + index, 1, index === 0)))
  const app = createQueueMetrics({ listQueueStatus }, digest)
  const response = await app.fetch(new Request(url, { headers: { authorization: 'Bearer ' + token } }))
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.text()).toBe('# TYPE wrongform_jobs_ready gauge\nwrongform_jobs_ready 202\n')
  expect(listQueueStatus.mock.calls).toEqual([[null, 200], ['private-199', 200]])
})

test('returns unavailable without exposing queue errors or partial metrics', async () => {
  const listQueueStatus = vi.fn(async () => { throw new Error('private queue error') })
  const app = createQueueMetrics({ listQueueStatus }, digest)
  const response = await app.fetch(new Request(url, { headers: { authorization: 'Bearer ' + token } }))
  expect(response.status).toBe(503)
  expect(await response.text()).toBe('')
})
