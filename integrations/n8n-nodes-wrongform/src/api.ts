import type { IDataObject, IExecuteFunctions, IHookFunctions, IHttpRequestOptions } from 'n8n-workflow'

export const wrongFormCredential = 'wrongFormApi'

export function optionalRevisionTag(value: unknown) {
  return typeof value === 'string' && /^"[0-9a-f]{64}"$/u.test(value) ? value : undefined
}

export async function connection(context: Pick<IExecuteFunctions, 'getCredentials'> | Pick<IHookFunctions, 'getCredentials'>) {
  const { baseUrl, apiKey } = await context.getCredentials(wrongFormCredential)
  const origin = installationOrigin(baseUrl)
  if (typeof apiKey !== 'string' || !/^wf_live_[A-Za-z0-9_.-]+$/u.test(apiKey)) throw new Error('Enter a WrongForm organization API key')
  return { origin, apiKey }
}

export function requestOptions(apiKey: string) {
  const headers: IDataObject = { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' }
  return { headers, json: true, disableFollowRedirect: true, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 30_000 }
}

function installationOrigin(raw: unknown) {
  const url = typeof raw === 'string' ? URL.parse(raw.trim()) : null
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.pathname !== '/' || url.href !== url.origin + '/') {
    throw new Error('Enter a WrongForm installation origin using HTTPS or loopback HTTP')
  }
  return url.origin
}

export function object(value: unknown): value is IDataObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function request(context: Pick<IExecuteFunctions, 'helpers'> | Pick<IHookFunctions, 'helpers'>, options: IHttpRequestOptions): Promise<IDataObject> {
  let result: unknown
  try {
    result = await context.helpers.httpRequest(options)
  } catch {
    throw new Error('Could not connect to WrongForm')
  }
  if (!object(result) || typeof result.statusCode !== 'number') throw new Error('WrongForm returned an invalid response')
  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error('WrongForm request failed (HTTP ' + result.statusCode + ')')
  }
  if (!object(result.body)) throw new Error('WrongForm returned an invalid response')
  const tag = object(result.headers) ? result.headers.etag : undefined
  const revisionTag = optionalRevisionTag(tag)
  return revisionTag ? { ...result.body, revisionTag } : result.body
}
