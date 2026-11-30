import { Writable } from 'node:stream'
import { expect, test } from 'vitest'
import { createJsonLogWriter } from './json-log-writer.js'
import { createPluginLogger } from './plugin-logger.js'

test('emits a masked plugin record and a server record to the configured JSON stream', () => {
  let output = ''
  const stream = new Writable({ write(chunk: Buffer, _encoding, done) { output += chunk.toString(); done() } })
  const writer = createJsonLogWriter(stream)
  const logger = createPluginLogger(writer, undefined, 'fixture-logger', () => {})
  logger.debug({}, 'Debug output')
  logger.info({ secret: 'private-content' }, 'Plugin output')
  writer.error({ stage: 'database' }, 'Server output')

  const entries = output.trim().split('\n').map(line => JSON.parse(line) as unknown)
  expect(entries).toEqual([
    expect.objectContaining({ pluginId: 'fixture-logger', tenantId: null, requestId: null,
      secret: '[REDACTED]', levelName: 'info', msg: 'Plugin output' }),
    expect.objectContaining({ pluginId: null, tenantId: null, requestId: null,
      stage: 'database', levelName: 'error', msg: 'Server output' }),
  ])
  expect(output).not.toContain('private-content')
})
