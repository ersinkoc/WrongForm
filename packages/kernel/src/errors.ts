import { v } from '@oxog/vld'

export type ErrorCode = `${string}.${string}` | 'rate_limited'

export class WfError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
    cause?: unknown,
  ) {
    super(message, { cause })
    this.name = 'WfError'
  }
}

const pathSegmentSchema: v.Schema<string | number, unknown, unknown> = v.union([v.string(), v.number()])
const issuesSchema = v.array(v.object({
  path: v.array<string | number>(pathSegmentSchema),
  code: v.string(),
  message: v.string(),
}))

export const problemDetailsSchema = v.strictObject({
  type: v.string(),
  status: v.number().int().min(100).max(599),
  title: v.string(),
  detail: v.string(),
  code: v.string(),
  requestId: v.string(),
  issues: issuesSchema.exactOptional(),
})

export type ProblemDetails = Omit<Readonly<v.infer<typeof problemDetailsSchema>>, 'code'> & { readonly code: ErrorCode }

function problemStatus(code: ErrorCode): readonly [number, string] {
  if (code === 'http.invalid_json' || code === 'http.invalid_form') return [400, 'Bad Request']
  if (code === 'http.request_timeout' || code === 'ai.timed_out') return [408, 'Request Timeout']
  if (code === 'http.body_too_large') return [413, 'Content Too Large']
  if (code === 'http.unsupported_media_type') return [415, 'Unsupported Media Type']
  if (code === 'link.closed' || code === 'upload.expired') return [410, 'Gone']
  if (code.endsWith('.not_found')) return [404, 'Not Found']
  if (code === 'auth.unauthenticated' || code === 'auth.invalid_credentials' || code === 'auth.invalid_mfa' ||
      code === 'auth.invalid_magic_link' || code === 'auth.invalid_passkey_challenge' || code === 'auth.invalid_oidc_state' || code === 'auth.invalid_saml_state') {
    return [401, 'Unauthorized']
  }
  if (code === 'auth.forbidden' || code === 'auth.tenant_network_denied' || code === 'auth.tenant_sso_required' || code === 'auth.tenant_mfa_required' || code === 'auth.tenant_session_expired' || code === 'auth.csrf_invalid' || code === 'auth.invalid_setup_key' ||
      code === 'auth.passkey_reauthentication_required' || code === 'auth.session_reauthentication_required' || code === 'tenant.suspended') return [403, 'Forbidden']
  if (code.startsWith('validation.')) return [422, 'Validation failed']
  if (code.startsWith('conflict.')) return [409, 'Conflict']
  if (code === 'rate_limited' || code === 'ai.busy' || code === 'respondent.verification_attempts_exhausted') return [429, 'Too Many Requests']
  if (code.startsWith('quota.') || code === 'payment.required') return [402, 'Payment Required']
  if (code === 'ai.connection_failed') return [502, 'AI connection failed']
  if (code === 'plugin.unavailable' || code === 'db.tenant_target_unavailable') return [503, 'Service Unavailable']
  return [500, 'Internal Server Error']
}

export function toProblem(error: unknown, requestId: string): ProblemDetails {
  const wfError = error instanceof WfError ? error : new WfError('internal.unexpected', 'Internal Server Error')
  const { code } = wfError
  const [status, title] = problemStatus(code)
  const problem = {
    type: `https://wrongform.dev/errors/${encodeURIComponent(code)}`,
    status,
    title,
    detail: status >= 500 ? title : wfError.message,
    code,
    requestId,
  }
  if (status !== 422) return problem

  const issues = issuesSchema.safeParse(wfError.details?.issues)
  return issues.success ? { ...problem, issues: issues.data } : problem
}
