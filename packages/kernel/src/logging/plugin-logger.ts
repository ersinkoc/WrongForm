import type { PluginLogger } from '@wrongform/plugin-sdk'
import type { RequestContextStore } from '../context/request-context.js'

const redacted = '[REDACTED]'
const sensitiveFields = new Set([
  'password', 'passphrase', 'token', 'accesstoken', 'refreshtoken', 'secret', 'apikey',
  'authorization', 'auth', 'credential', 'credentials', 'cookie', 'setcookie', 'masterkey', 'privatekey', 'stack',
  'ssn', 'creditcard', 'cvv', 'pin', 'email', 'emailaddress', 'phone', 'phonenumber', 'mobile',
  'nationalid', 'taxid', 'tckn', 'tckimlikno', 'vkn',
])
const credentialUrl = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/giu
const email = /[\w.!#%&'+/=?^\x60{|}~-]+@[\w-]+(?:\.[\w-]+)+/gu
const numericPii = /(?<![\p{L}\p{N}])\+?\d[\d ().-]{6,24}\d(?![\p{L}\p{N}])/gu

function redactText(value: string): string {
  return value.replace(credentialUrl, '$1' + redacted + '@').replace(email, redacted).replace(numericPii, redacted)
}

function redactValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === 'string') return redactText(value)
  if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value
  if (typeof value !== 'object' || seen.has(value) || depth >= 16) return redacted
  try {
    const array = Array.isArray(value)
    const prototype = Object.getPrototypeOf(value)
    if ((!array && prototype !== null && prototype !== Object.prototype) ||
      Object.getOwnPropertyDescriptor(value, 'sensitive')?.value === true) return redacted
    seen.add(value)
    const entries = Object.entries(Object.getOwnPropertyDescriptors(value))
      .filter(([, descriptor]) => descriptor.enumerable)
      .map(([key, descriptor]) => {
        const normalized = key.toLowerCase().replace(/[^a-z0-9]/gu, '')
        return [redactText(key), sensitiveFields.has(normalized) || !('value' in descriptor)
          ? redacted : redactValue(descriptor.value, seen, depth + 1)] as const
      })
    return array ? entries.map(([, item]) => item) : Object.fromEntries(entries)
  } catch {
    return redacted
  } finally {
    seen.delete(value)
  }
}

export function createPluginLogger(writer: PluginLogger | undefined, requests: RequestContextStore | undefined,
  pluginId: string, requireActive: () => void): PluginLogger {
  function write(level: keyof PluginLogger, fields: Readonly<Record<string, unknown>>, message: string): void {
    requireActive()
    if (!writer) return
    const request = requests?.current()
    const data = redactValue(fields, new WeakSet(), 0)
    const clean = typeof data === 'object' && data !== null ? data : { data: redacted }
    writer[level]({ ...clean, pluginId, tenantId: request?.tenantId ?? null, requestId: request?.requestId ?? null }, redactText(message))
  }
  return Object.freeze<PluginLogger>({
    debug: (fields, message) => write('debug', fields, message),
    info: (fields, message) => write('info', fields, message),
    warn: (fields, message) => write('warn', fields, message),
    error: (fields, message) => write('error', fields, message),
  })
}
