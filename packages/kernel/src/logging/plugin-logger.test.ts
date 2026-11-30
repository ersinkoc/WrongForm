import { expect, test, vi } from 'vitest'
import { RequestContextStore } from '../context/request-context.js'
import { createPluginLogger } from './plugin-logger.js'

test('uses the kernel scope and masks private fields in concurrent plugin logs', async () => {
  const requests = new RequestContextStore()
  const info = vi.fn()
  const logger = createPluginLogger({ info, debug: vi.fn(), warn: vi.fn(), error: vi.fn() }, requests, 'fixture-logger', () => {})
  const fields = {
    pluginId: 'caller-value', tenantId: 'caller-value', requestId: 'caller-value', status: 'ok',
    detail: { 'Email-Address': 'private@example.test', nationalId: 'private-id', phone: '+1 555 010 9999',
      entries: [{ token: 'private-token', value: { sensitive: true, value: 'private-answer' } }] },
    error: new Error('private-stack'), bytes: Buffer.from('private-binary'),
  }
  logger.info({}, 'Startup')
  await Promise.all(['a', 'b'].map(id => requests.run({
    tenantId: 'tenant-' + id, requestId: 'request-' + id, actor: null, locale: 'en', now: new Date(),
    permissions: { tenant: new Set(), workspaces: new Map() },
  }, async () => {
    await Promise.resolve()
    logger.info(fields, 'Processed private@example.test')
  })))

  expect(info.mock.calls[0]).toEqual([{ pluginId: 'fixture-logger', tenantId: null, requestId: null }, 'Startup'])
  expect(info.mock.calls.slice(1)).toEqual(expect.arrayContaining(['a', 'b'].map(id => [{
    pluginId: 'fixture-logger', requestId: 'request-' + id, tenantId: 'tenant-' + id, status: 'ok',
    detail: { 'Email-Address': '[REDACTED]', nationalId: '[REDACTED]', phone: '[REDACTED]',
      entries: [{ token: '[REDACTED]', value: '[REDACTED]' }] },
    error: '[REDACTED]', bytes: '[REDACTED]',
  }, 'Processed [REDACTED]'])))
})

test('avoids interpreting accessors and rejects calls from closed plugin contexts', () => {
  const write = vi.fn()
  let active = true
  const logger = createPluginLogger({ info: write, debug: write, warn: write, error: write }, undefined, 'fixture-logger', () => {
    if (!active) throw new Error('Context closed')
  })
  const cyclic: Record<string, unknown> = {}
  cyclic['self'] = cyclic
  const field = { cyclic, get unsafe(): never { throw new Error('Accessors must not run') } }
  logger.debug(field, 'postgres://user:pass@db.example.test')
  logger.warn({}, 'Warning')
  logger.error({ sensitive: true, value: 'private-root' }, 'Error')
  expect(write.mock.calls).toEqual([
    [{ cyclic: { self: '[REDACTED]' }, unsafe: '[REDACTED]', pluginId: 'fixture-logger', tenantId: null, requestId: null },
      'postgres://[REDACTED]@db.example.test'],
    [{ pluginId: 'fixture-logger', tenantId: null, requestId: null }, 'Warning'],
    [{ data: '[REDACTED]', pluginId: 'fixture-logger', tenantId: null, requestId: null }, 'Error'],
  ])
  active = false
  expect(() => logger.info({}, 'Stale')).toThrow('Context closed')
  expect(write).toHaveBeenCalledTimes(3)
})

test('accepts plugin logging when there is no configured writer', () => {
  const requireActive = vi.fn()
  const logger = createPluginLogger(undefined, undefined, 'fixture-logger', requireActive)
  logger.debug({}, 'Startup')
  expect(requireActive).toHaveBeenCalledOnce()
})
