import { v } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import { createRegistryCatalog } from '../registry/catalog.js'
import { createJobDefinition } from './definition.js'

const scope = {
  id: 'job_fixture', tenantId: null, now: new Date('2026-11-30T03:00:00Z'), signal: new AbortController().signal,
}

test('uses plugin-qualified queue names and retains typed definitions in the existing registry', () => {
  const { jobs } = createRegistryCatalog(() => new Set(['first-plugin']))
  const input = v.strictObject({ limit: v.number().default(5) })
  const first = createJobDefinition({ id: 'first-plugin', trust: 'platform' }, 'reconcile', input, async () => {},
    { cron: '0 6 * * *', retryLimit: 0, expireInSeconds: 30 })
  const second = createJobDefinition({ id: 'other-plugin', trust: 'core' }, 'reconcile', input, async () => {})
  jobs.register('first-plugin', first)
  jobs.register('other-plugin', second)
  expect(jobs.get('first-plugin/reconcile')).toMatchObject({
    queueName: 'first-plugin.reconcile', options: { cron: '0 6 * * *', retryLimit: 0, expireInSeconds: 30 },
  })
  expect(jobs.get('other-plugin/reconcile')?.queueName).toBe('other-plugin.reconcile')
  expect(first.checkInput({})).toEqual({})
  expect(jobs.list().map(job => job.queueName)).toEqual(['first-plugin.reconcile', 'other-plugin.reconcile'])
})

test('stores a JSON input snapshot and provides transformed vld output only to the handler', async () => {
  const input = v.strictObject({ value: v.string().transform(value => Number(value)) })
  const handle = vi.fn<(value: { value: number }, context: typeof scope) => Promise<void>>(async () => {})
  const definition = createJobDefinition({ id: 'test-plugin', trust: 'platform' }, 'convert', input, (value, context) => {
    expect(context).toBe(scope)
    return handle(value, scope)
  })
  const original = { value: '42' }
  const snapshot = definition.checkInput(original)
  original.value = '0'
  expect(snapshot).toEqual({ value: '42' })
  await definition.execute(snapshot, scope)
  expect(handle).toHaveBeenCalledExactlyOnceWith({ value: 42 }, scope)
  expect(() => definition.checkInput(new Date())).toThrow(expect.objectContaining({ code: 'job.invalid_payload' }))
  await expect(definition.execute({ value: 42 }, scope)).rejects.toMatchObject({ code: 'job.invalid_payload' })
})

test('rejects invalid names, queue options and cron definitions with required input', () => {
  const owner = { id: 'test-plugin', trust: 'platform' } as const
  const schema = v.strictObject({ id: v.string() })
  const handler = async () => {}
  const invalid = expect.objectContaining({ code: 'job.invalid_definition' })
  expect(() => createJobDefinition(owner, 'other.queue', schema, handler)).toThrow(invalid)
  expect(() => createJobDefinition(owner, 'reconcile', schema, handler, { retryLimit: -1 })).toThrow(invalid)
  expect(() => createJobDefinition(owner, 'reconcile', schema, handler, { expireInSeconds: 0 })).toThrow(invalid)
  expect(() => createJobDefinition(owner, 'reconcile', schema, handler, { cron: '  ' })).toThrow(invalid)
  expect(() => createJobDefinition(owner, 'reconcile', schema, handler, { cron: '0 6 * * *' }))
    .toThrow(expect.objectContaining({ code: 'job.invalid_cron_payload' }))
})
