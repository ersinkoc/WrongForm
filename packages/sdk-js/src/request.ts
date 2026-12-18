import type { v } from '@oxog/vld'
import { privateFileLinkSchema, problemIssuesSchema, problemSchema } from './wire-schemas.js'
import type { WrongformFieldIssue } from './wire-schemas.js'

export class WrongformApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly requestId?: string,
    readonly issues: readonly WrongformFieldIssue[] = [], readonly retryAfterSeconds?: number) {
    super(code)
    this.name = 'WrongformApiError'
  }
}

export interface WrongformClientOptions {
  readonly baseUrl?: string
  readonly apiKey?: string
  readonly fetch?: typeof globalThis.fetch
  readonly csrfToken?: () => string | undefined
  readonly tenantId?: string
}

export interface Revision<T> { readonly value: T; readonly etag: string }
interface SendOptions {
  readonly headers?: Record<string, string>
  readonly bearer?: string
  readonly acceptStatus?: number
  readonly keepalive?: boolean
  readonly body?: Blob
}

export function createWrongformRequest(options: WrongformClientOptions = {}) {
  const base = options.baseUrl === undefined ? undefined : new URL(options.baseUrl)
  if (base && (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)) {
    throw new TypeError('WrongForm baseUrl must be an HTTP(S) URL without credentials')
  }
  const { apiKey } = options
  return async function send(path: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', input?: object, signal?: AbortSignal,
    { headers: extra, bearer, acceptStatus, keepalive, body }: SendOptions = {}): Promise<Response> {
    const headers = new Headers({ Accept: 'application/json' })
    const respondent = path.startsWith('/api/public/v1/')
    const platform = path.startsWith('/api/platform/v1/')
    const useSession = !respondent && !apiKey && bearer === undefined
    if (bearer !== undefined) headers.set('Authorization', 'Bearer ' + bearer)
    else if (apiKey && !respondent && !platform) headers.set('Authorization', 'Bearer ' + apiKey)
    const csrf = method !== 'GET' && useSession ? options.csrfToken?.() : undefined
    if (csrf) headers.set('X-WF-CSRF', csrf)
    if (input) headers.set('Content-Type', 'application/json')
    if (options.tenantId && /^\/(?:tenant|members|roles|workspaces|api-keys|plugins|audit|forms|submissions|tasks|workflows|workflow-runs|documents|document-batches|exports|files|registry|ai|themes|webhooks|domains|datasets|gdpr-requests|dashboards)(?:[/?]|$)/u.test(path)) headers.set('X-WF-Tenant', options.tenantId)
    for (const [name, value] of Object.entries(extra ?? {})) headers.set(name, value)
    const request = options.fetch ?? globalThis.fetch
    const target = respondent || platform ? path : `/api/v1${path}`
    const response = await request(base ? new URL(target, base).href : target, {
      method, headers, credentials: useSession ? 'same-origin' : 'omit', cache: 'no-store', redirect: 'error',
      ...(signal && { signal }), ...(keepalive && { keepalive: true }), ...(body ? { body } : input && { body: JSON.stringify(input) }),
    })
    if (response.ok || response.status === acceptStatus) return response
    const failure: unknown = await response.json().catch(() => null)
    const problem = problemSchema.safeParse(failure)
    const issues = problemIssuesSchema.safeParse(failure).data?.issues
    const retryAfter = response.status === 429 ? response.headers.get('Retry-After') : null
    const seconds = retryAfter !== null && /^\d+$/u.test(retryAfter) ? Number(retryAfter) : undefined
    throw new WrongformApiError(response.status, problem.success ? problem.data.code : 'http.failed',
      problem.success ? problem.data.requestId : undefined, issues,
      seconds !== undefined && Number.isSafeInteger(seconds) ? seconds : undefined)
  }
}

export async function openPrivateFile(grant: Promise<Response>, request: typeof globalThis.fetch, signal?: AbortSignal): Promise<Blob> {
  const reply = await grant
  const link = privateFileLinkSchema.safeParse(await reply.json().catch(() => null))
  if (!link.success) throw new WrongformApiError(reply.status, 'http.invalid_response')
  const response = await request(link.data.url, { credentials: 'omit', cache: 'no-store', redirect: 'error', ...(signal && { signal }) })
  if (!response.ok) throw new WrongformApiError(response.status, 'file.not_found')
  return response.blob()
}

export async function openImagePreview(result: Promise<Response>, request: typeof globalThis.fetch, signal?: AbortSignal): Promise<Blob> {
  const response = await result
  const mime = response.headers.get('content-type')?.split(';')[0]
  if (mime === 'application/json') return openPrivateFile(Promise.resolve(response), request, signal)
  if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') throw new WrongformApiError(response.status, 'http.invalid_response')
  return response.blob()
}

export async function json<T>(response: Promise<Response>, schema: v.Schema<T, unknown, unknown>): Promise<T> {
  const reply = await response
  const parsed = schema.safeParse(await reply.json().catch(() => null))
  if (!parsed.success) throw new WrongformApiError(reply.status, 'http.invalid_response')
  return parsed.data
}

export async function revision<T>(response: Promise<Response>, schema: v.Schema<T, unknown, unknown>): Promise<Revision<T>> {
  const reply = await response
  const etag = reply.headers.get('etag')
  if (!etag) throw new WrongformApiError(reply.status, 'http.invalid_response')
  return { value: await json(Promise.resolve(reply), schema), etag }
}
