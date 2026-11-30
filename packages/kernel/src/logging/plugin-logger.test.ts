import { Writable } from 'node:stream'
import { expect, test } from 'vitest'
import { RequestContextStore } from '../context/request-context.js'
import { createJsonLogWriter, createPluginLogger } from './plugin-logger.js'

test('binds concurrent request scopes and masks private values before emitting JSON', async () => {
  let output = ''
  const stream = new Writable({ write(chunk: Buffer, _encoding, done) { output += chunk.toString(); done() } })
  const requests = new RequestContextStore()
  const logger = createPluginLogger(createJsonLogWriter(stream), requests, 'fixture-logger', () => {})
  const fields = { pluginId: 'caller-value', tenantId: 'caller-value', requestId: 'caller-value',
    detail: { email: 'private@example.test', phone: '+1 555 010 9999', nationalId: 'private-id',
      nested: [{ token: 'private-token' }], answer: { sensitive: true, value: 'private-answer' } },
    diagnostic: new Error('private-stack'), status: 'ok' }
  logger.info({}, 'Startup')
  await Promise.all(['a', 'b'].map(id => requests.run({
    tenantId: 'tenant-' + id, requestId: 'request-' + id, actor: null, locale: 'en', now: new Date(),
    permissions: { tenant: new Set(), workspaces: new Map() },
  }, async () => {
    await Promise.resolve()
    logger.info(fields, 'Processed private@example.test')
  })))
  const entries: unknown[] = output.trim().split('\n').map(line => JSON.parse(line) as unknown)
  expect(entries[0]).toMatchObject({ pluginId: 'fixture-logger', tenantId: null, requestId: null, msg: 'Startup' })
  expect(entries.slice(1)).toEqual(expect.arrayContaining(['a', 'b'].map(id => expect.objectContaining({
    pluginId: 'fixture-logger', requestId: 'request-' + id, tenantId: 'tenant-' + id, msg: 'Processed [REDACTED]',
    detail: { email: '[REDACTED]', phone: '[REDACTED]', nationalId: '[REDACTED]',
      nested: [{ token: '[REDACTED]' }], answer: '[REDACTED]' },
    diagnostic: '[REDACTED]', status: 'ok',
  }))))
  expect(output).not.toMatch(/private|caller-value/u)
})

test('masks circular and accessor fields and respects context revocation', () => {
  let output = ''
  const sink = new Writable({ write(chunk: Buffer, _encoding, done) { output += chunk.toString(); done() } })
  let active = true
  const logger = createPluginLogger(createJsonLogWriter(sink, 'debug'), undefined, 'fixture-logger', () => {
    if (!active) throw new Error('Context closed')
  })
  const cyclic: Record<string, unknown> = {}
  cyclic['self'] = cyclic
  const fields = { cyclic, get unsafe() { throw new Error('Must not read an accessor') } }
  logger.debug(fields, 'postgres://user:pass@db.example.test')
  logger.warn({}, 'Warning')
  logger.error({ sensitive: true, value: 'private-root' }, 'Error')
  expect(output).toContain('"self":"[REDACTED]"')
  expect(output).toContain('"unsafe":"[REDACTED]"')
  expect(output).not.toContain('user:pass')
  expect(output).toContain('"msg":"Warning"')
  expect(output).toContain('"msg":"Error"')
  expect(output).not.toContain('private-root')
  active = false
  expect(() => logger.info({}, 'Stale')).toThrow('Context closed')
})
