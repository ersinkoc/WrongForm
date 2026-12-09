import { Writable } from 'node:stream'
import { expect, test } from 'vitest'
import { createJsonLogWriter } from './json-log-writer.js'
import { createPluginLogger } from './plugin-logger.js'

test('emits each masked plugin and server record on one JSON line', () => {
  let output = ''
  const stream = new Writable({ write(chunk: Buffer, _encoding, done) { output += chunk.toString(); done() } })
  const writer = createJsonLogWriter(stream)
  const logger = createPluginLogger(writer, undefined, 'fixture-logger', () => {})
  logger.debug({}, 'Debug output')
  const message = 'Plugin output\nSecond line: İş akışı'
  logger.info({ secret: 'private-content' }, message)
  writer.error({ stage: 'database' }, 'Server output')

  const entries = output.trim().split('\n').map(line => JSON.parse(line) as unknown)
  expect(entries).toEqual([
    expect.objectContaining({ pluginId: 'fixture-logger', tenantId: null, requestId: null,
      secret: '[REDACTED]', levelName: 'info', msg: message }),
    expect.objectContaining({ pluginId: null, tenantId: null, requestId: null,
      stage: 'database', levelName: 'error', msg: 'Server output' }),
  ])
  expect(output).not.toContain('private-content')
})
