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
  return jsonRequestOptions({ Authorization: 'Bearer ' + apiKey })
}

export function jsonRequestOptions(headers: IDataObject) {
  const requestHeaders: IDataObject = { Accept: 'application/json', ...headers }
  return { headers: requestHeaders, json: true, disableFollowRedirect: true, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 30_000 }
}

export function installationOrigin(raw: unknown, allowLoopbackHttp = true) {
  const url = typeof raw === 'string' ? URL.parse(raw.trim()) : null
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || (url.protocol !== 'https:' && !(allowLoopbackHttp && url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.pathname !== '/' || url.href !== url.origin + '/') {
    throw new Error(allowLoopbackHttp ? 'Enter a WrongForm installation origin using HTTPS or loopback HTTP' : 'Enter a WrongForm installation origin using HTTPS')
  }
  return url.origin
}

export function object(value: unknown): value is IDataObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function send(context: Pick<IExecuteFunctions, 'helpers'> | Pick<IHookFunctions, 'helpers'>, options: IHttpRequestOptions) {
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
  return { statusCode: result.statusCode, body: result.body, headers: result.headers }
}

export async function request(context: Parameters<typeof send>[0], options: IHttpRequestOptions): Promise<IDataObject> {
  const result = await send(context, options)
  if (!object(result.body)) throw new Error('WrongForm returned an invalid response')
  const tag = object(result.headers) ? result.headers.etag : undefined
  const revisionTag = optionalRevisionTag(tag)
  return revisionTag ? { ...result.body, revisionTag } : result.body
}
