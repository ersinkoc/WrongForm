import { stderr } from 'node:process'
import type { Writable } from 'node:stream'
import { COMMON_SENSITIVE_FIELDS, createLogger, REDACTED_VALUE } from '@oxog/log'
import type { LogLevelName } from '@oxog/log'
import { streamTransport } from '@oxog/log/transports'
import type { PluginLogger } from '@wrongform/plugin-sdk'
import type { RequestContextStore } from '../context/request-context.js'

function normalize(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/gu, '')
}

const privateFields = new Set([
  ...COMMON_SENSITIVE_FIELDS, 'email', 'emailAddress', 'phone', 'phoneNumber', 'mobile', 'nationalId', 'taxId',
  'tckn', 'tcKimlikNo', 'vkn', 'cookie', 'setCookie', 'accessToken', 'refreshToken', 'masterKey', 'privateKey', 'stack',
].map(normalize))
const credentialUrl = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/giu
const email = /[\w.!#%&'+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+/gu
const numericPii = /(?<![\p{L}\p{N}])\+?\d[\d ().-]{6,24}\d(?![\p{L}\p{N}])/gu

function redactText(value: string): string {
  return value.replace(credentialUrl, '$1' + REDACTED_VALUE + '@').replace(email, REDACTED_VALUE).replace(numericPii, REDACTED_VALUE)
}

function redactValue(value: unknown, seen: Set<object>, depth: number): unknown {
  if (typeof value === 'string') return redactText(value)
  if (typeof value === 'function' || value instanceof Error) return REDACTED_VALUE
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value) || depth >= 16 || Object.getOwnPropertyDescriptor(value, 'sensitive')?.value === true) return REDACTED_VALUE
  seen.add(value)
  try {
    const entries = redactEntries(value, seen, depth + 1)
    return Array.isArray(value) ? entries.map(([, child]) => child) : Object.fromEntries(entries)
  } finally { seen.delete(value) }
}

function redactEntries(fields: object, seen: Set<object>, depth: number): [string, unknown][] {
  return Object.entries(Object.getOwnPropertyDescriptors(fields)).filter(([, descriptor]) => descriptor.enumerable)
    .map(([key, descriptor]) => [redactText(key), privateFields.has(normalize(key)) || !('value' in descriptor)
      ? REDACTED_VALUE : redactValue(descriptor.value, seen, depth)])
}

export function createJsonLogWriter(stream: Writable = stderr, level: LogLevelName = 'info'): PluginLogger {
  return createLogger({ level, format: 'json', colors: false, transports: [streamTransport({ stream })],
    context: { pluginId: null, tenantId: null, requestId: null } })
}

export function createPluginLogger(writer: PluginLogger | undefined, requests: RequestContextStore | undefined,
  pluginId: string, requireActive: () => void): PluginLogger {
  function write(level: keyof PluginLogger, fields: Readonly<Record<string, unknown>>, message: string): void {
    requireActive()
    if (!writer) return
    const request = requests?.current()
    const data = redactValue(fields, new Set(), 0)
    const clean = typeof data === 'object' && data !== null ? data : { data: REDACTED_VALUE }
    writer[level]({ ...clean, pluginId, tenantId: request?.tenantId ?? null, requestId: request?.requestId ?? null }, redactText(message))
  }
  return Object.freeze<PluginLogger>({
    debug: (fields, message) => write('debug', fields, message),
    info: (fields, message) => write('info', fields, message),
    warn: (fields, message) => write('warn', fields, message),
    error: (fields, message) => write('error', fields, message),
  })
}
