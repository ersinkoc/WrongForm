import { afterEach, expect, test, vi } from 'vitest'
import { emptySchema } from '@wrongform/schema'
import { HookPipeline } from './pipeline.js'

const alpha = { id: 'alpha', trust: 'platform' } as const
const beta = { id: 'beta', trust: 'platform' } as const
const gamma = { id: 'gamma', trust: 'core' } as const
const request = { tenantId: 'tenant-a', requestId: 'req_test' }
const input = { entry: { count: 0 } }

function fixture() {
  const log = { warn: vi.fn(), error: vi.fn() }
  const pipeline = new HookPipeline(async tenant => new Set(tenant === 'tenant-a' ? [alpha.id, beta.id, gamma.id] : []), log)
  return { pipeline, log }
}

afterEach(() => { vi.useRealTimers() })

test('chains patches in stable priority order and filters by tenant and owner', async () => {
  const { pipeline } = fixture()
  const calls: string[] = []
  pipeline.on(alpha, 'audit.redact', ({ entry }) => {
    calls.push(`first:${entry.count}`)
    return { entry: { count: 1 } }
  }, { priority: 10 })
  pipeline.on(beta, 'audit.redact', ({ entry }) => {
    calls.push(`second:${entry.count}`)
  }, { priority: 10 })
  pipeline.on(gamma, 'audit.redact', ({ entry }, context) => {
    calls.push(`third:${entry.count}`)
    if (context.tenantId === 'tenant-a') expect(context.requestId).toBe(request.requestId)
    return { entry: { count: 2 } }
  })
  await expect(pipeline.run('audit.redact', input, request)).resolves.toEqual({ entry: { count: 2 } })
  expect(calls).toEqual(['first:0', 'second:1', 'third:1'])
  await expect(pipeline.run('audit.redact', input, { tenantId: 'tenant-b' })).resolves.toBe(input)
  await expect(pipeline.run('audit.redact', input, { tenantId: null })).resolves.toEqual({ entry: { count: 2 } })
  expect(calls).toEqual(['first:0', 'second:1', 'third:1', 'third:0'])
  pipeline.unregisterPlugin(gamma.id)
  await expect(pipeline.run('audit.redact', input, { tenantId: null })).resolves.toBe(input)
})

test('applies allowed keys only and accumulates submitted issues', async () => {
  const { pipeline } = fixture()
  const issue = { code: 'validator.example', path: ['name'], message: 'Required' }
  pipeline.on(alpha, 'form.beforePublish', ({ form }) => ({
    ...{ form: { ...form, replaced: true } },
    issues: [issue],
  }))
  pipeline.on(beta, 'form.beforePublish', ({ issues }) => {
    expect(issues).toEqual([issue, issue])
    return { issues: [issue] }
  })
  const payload = { form: { id: 'one' }, schema: emptySchema('en'), issues: [issue] }
  await expect(pipeline.run('form.beforePublish', payload, request)).resolves.toEqual({
    ...payload, issues: [issue, issue, issue],
  })
})

test.each(['audit.redact', 'submission.beforeSave'] as const)('propagates veto through %s even when caught by the handler', async name => {
  const { pipeline, log } = fixture()
  pipeline.on(alpha, name, (_input, context) => {
    try { context.veto('alpha.rejected', 'Rejected') } catch { /* Plugin caught its own veto. */ }
  })
  const later = vi.fn()
  pipeline.on(beta, name, later)
  const payload = name === 'audit.redact' ? input : { submission: {} }
  await expect(pipeline.run(name, payload, request)).rejects.toMatchObject({ code: 'alpha.rejected', message: 'Rejected' })
  expect(later).not.toHaveBeenCalled()
  expect(log.error).not.toHaveBeenCalled()
})

test('skips open exceptions and fails closed with the original cause', async () => {
  const { pipeline, log } = fixture()
  const error = new Error('private exception')
  const fail = () => { throw error }
  pipeline.on(alpha, 'audit.redact', fail)
  pipeline.on(beta, 'audit.redact', () => ({ entry: { filtered: true } }))
  pipeline.on(alpha, 'submission.beforeSave', fail)
  await expect(pipeline.run('audit.redact', input, request)).resolves.toMatchObject({ entry: { filtered: true } })
  await expect(pipeline.run('submission.beforeSave', { submission: {} }, request)).rejects.toMatchObject({
    code: 'hook.failed', cause: error,
  })
  expect(log.error).toHaveBeenCalledTimes(2)
  expect(log.error.mock.calls[0]?.[0]).toEqual({ ...request, pluginId: alpha.id, hook: 'audit.redact', code: 'hook.failed' })
  expect(JSON.stringify(log.error.mock.calls)).not.toContain('private exception')
})

test('isolates nested input mutations and later changes to a returned patch', async () => {
  const { pipeline } = fixture()
  const nested = { count: 0 }
  const patch = { entry: { count: 1 } }
  const payload = { entry: { nested } }
  pipeline.on(alpha, 'audit.redact', ({ entry }) => {
    if (typeof entry.nested === 'object' && entry.nested !== null) Object.assign(entry.nested, { count: 8 })
    throw new Error('fail open')
  })
  pipeline.on(beta, 'audit.redact', ({ entry }) => {
    expect(entry.nested).toEqual({ count: 0 })
    return patch
  })
  const result = await pipeline.run('audit.redact', payload, request)
  patch.entry.count = 45
  expect(result.entry).toEqual({ count: 1 })
  expect(nested.count).toBe(0)
})

test.each(['audit.redact', 'submission.beforeSave'] as const)('warns, aborts and handles a timed out %s handler', async name => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const { pipeline, log } = fixture()
  let signal: AbortSignal | undefined
  pipeline.on(alpha, name, (_input, context) => {
    signal = context.signal
    return new Promise(() => {})
  })
  const next = vi.fn()
  pipeline.on(beta, name, next)
  const payload = name === 'audit.redact' ? input : { submission: {} }
  const result = pipeline.run(name, payload, request)
  const verification = name === 'audit.redact'
    ? expect(result).resolves.toBe(payload)
    : expect(result).rejects.toMatchObject({ code: 'hook.timeout' })
  await vi.advanceTimersByTimeAsync(200)
  expect(log.warn).toHaveBeenCalledTimes(1)
  expect(signal?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1_800)
  await verification
  expect(signal?.aborted).toBe(true)
  expect(log.error).toHaveBeenCalledTimes(1)
  expect(next).toHaveBeenCalledTimes(name === 'audit.redact' ? 1 : 0)
  expect(vi.getTimerCount()).toBe(0)
})
