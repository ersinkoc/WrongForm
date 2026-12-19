import { WfError } from '@wrongform/kernel'
import { readLimitedText } from './json.js'
import type { HttpRequest } from './route.js'

export const invalidFormResponse = { description: 'Malformed URL-encoded form' }

export async function readFormPayload(request: Request, maxBytes: number): Promise<URLSearchParams> {
  try {
    const body = await readLimitedText(request, maxBytes, new TextDecoder('utf-8', { fatal: true }))
    const fields = new URLSearchParams()
    for (const field of body.split('&')) {
      if (field === '') continue
      const equals = field.indexOf('=')
      const name = equals < 0 ? field : field.slice(0, equals)
      const value = equals < 0 ? '' : field.slice(equals + 1)
      fields.append(decodeURIComponent(name.replaceAll('+', ' ')), decodeURIComponent(value.replaceAll('+', ' ')))
    }
    return fields
  } catch (error) {
    if (error instanceof WfError) throw error
    throw new WfError('http.invalid_form', 'The URL-encoded form body is malformed')
  }
}

export async function readSameOriginForm({ request, customDomain }: HttpRequest,
  resolveInstallationOrigin?: () => Promise<URL>): Promise<URLSearchParams | undefined> {
  const url = new URL(request.url)
  const origin = customDomain?.origin ?? url.origin
  const requestOrigin = request.headers.get('origin')
  // The document's no-referrer policy can hide Origin on a native form navigation.
  const sameOrigin = requestOrigin === origin ||
    (requestOrigin === 'null' && request.headers.get('sec-fetch-site') === 'same-origin')
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== 'application/x-www-form-urlencoded') return
  if (!sameOrigin) {
    const claimedOrigin = requestOrigin && URL.parse(requestOrigin)
    if (!resolveInstallationOrigin || customDomain || !claimedOrigin || claimedOrigin.host !== url.host ||
      requestOrigin !== (await resolveInstallationOrigin()).origin) return
  }
  return readFormPayload(request, 512)
}

export function uniqueFormField(form: URLSearchParams, name: string): string | undefined {
  const [value, duplicate] = form.getAll(name)
  if (value && duplicate === undefined) return value
}

export async function readSameOriginFormProof(event: HttpRequest): Promise<string | undefined> {
  const form = await readSameOriginForm(event)
  return form && uniqueFormField(form, 'proof')
}
