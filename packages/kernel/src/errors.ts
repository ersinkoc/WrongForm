import { v } from '@oxog/vld'

export type ErrorCode =
  | `${string}.not_found`
  | `validation.${string}`
  | `conflict.${string}`
  | `quota.${string}`
  | `plugin.${string}`
  | 'auth.unauthenticated'
  | 'auth.invalid_credentials'
  | 'auth.forbidden'
  | 'rate_limited'
  | 'internal.unexpected'
  | 'request.no_context'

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

export interface ProblemDetails {
  readonly type: string
  readonly status: number
  readonly title: string
  readonly detail: string
  readonly code: ErrorCode
  readonly requestId: string
  readonly issues?: v.infer<typeof issuesSchema>
}

function problemStatus(code: ErrorCode): readonly [number, string] {
  if (code.endsWith('.not_found')) return [404, 'Not Found']
  if (code === 'auth.unauthenticated' || code === 'auth.invalid_credentials') return [401, 'Unauthorized']
  if (code === 'auth.forbidden') return [403, 'Forbidden']
  if (code.startsWith('validation.')) return [422, 'Validation failed']
  if (code.startsWith('conflict.')) return [409, 'Conflict']
  if (code === 'rate_limited') return [429, 'Too Many Requests']
  if (code.startsWith('quota.')) return [402, 'Payment Required']
  if (code === 'plugin.unavailable') return [503, 'Service Unavailable']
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
