import { stderr } from 'node:process'
import type { Writable } from 'node:stream'
import { createLogger } from '@oxog/log'
import type { LogLevelName } from '@oxog/log'
import { streamTransport } from '@oxog/log/transports'
import type { PluginLogger } from '@wrongform/plugin-sdk'

export function createJsonLogWriter(stream: Writable = stderr, level: LogLevelName = 'info'): PluginLogger {
  return createLogger({ level, format: 'json', colors: false, transports: [streamTransport({ stream })],
    context: { pluginId: null, tenantId: null, requestId: null } })
}
