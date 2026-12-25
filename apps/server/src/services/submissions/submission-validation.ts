import { v } from '@oxog/vld'
import type { FormIssue } from '@wrongform/engine'
import { resolveText, WfError } from '@wrongform/kernel'
import type { Actor, DatabasePools, FormSubmissionGuard, WrongformKernel } from '@wrongform/kernel'
import { maxRespondentSubmissionBytes, rawRespondentValuesSchema } from '../../api/schemas/respondent.js'
import type { RespondentSubmission } from '../../api/schemas/respondent.js'
import type { DatasetRevision } from '../datasets/respondent-options.js'
import { unavailableContribution } from '../respondent/published-contributions.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { submissionTiming } from '../respondent/time-limits.js'
import { publishedTenantContributions } from '../scripts/published-functions.js'
import { createSubmissionContributionResolver } from './submission-contributions.js'
import { createSubmissionEngine } from './submission-engine.js'

const maxIssues = 1_000
const hookIssues = v.array(v.strictObject({
  code: v.string().min(1).max(160),
  path: v.array(v.union([v.string().max(255), v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)])).max(16),
  message: v.string().max(4_000).exactOptional(),
  messageKey: v.string().min(1).max(160).exactOptional(),
  severity: v.enum(['error', 'warning']).exactOptional(),
})).max(maxIssues)

const verificationMessages = {
  email: { tr: 'E-posta adresinizi doğrulayın.', en: 'Verify your email address.' },
  phone: { tr: 'Telefon numaranızı doğrulayın.', en: 'Verify your phone number.' },
}

function changedValues(values: unknown) {
  try {
    const parsed = rawRespondentValuesSchema.parse(values)
    if (new TextEncoder().encode(JSON.stringify(parsed)).length <= maxRespondentSubmissionBytes) return parsed
  } catch {
    // Invalid hook data is reported separately from participant validation issues.
  }
  throw new WfError('hook.invalid_result', 'The submission hook did not return valid form values')
}

function rejectIssues(issues: readonly FormIssue[], locale: string, defaultLocale: string): never {
  throw new WfError('validation.failed', 'The form response failed validation', {
    issues: issues.slice(0, maxIssues).map(({ path, code, message }) => ({
      path, code, message: typeof message === 'string' ? message : resolveText(message, locale, defaultLocale) || code,
    })),
  })
}

function requiredVerificationIssues({ form, verified }: StoredRespondent): FormIssue[] {
  return (['email', 'phone'] as const).flatMap(channel => {
    const settings = form.schema.settings.verification?.[channel]
    return settings?.requiredBeforeSubmit && !verified[channel]
      ? [{ path: [settings.nodeKey], code: 'respondent.verify_' + channel, message: verificationMessages[channel] }] : []
  })
}

type ValidationKernel = Pick<WrongformKernel, 'hooks' | 'registries' | 'requests'>

export function createSubmissionValidation(kernel: ValidationKernel, guard?: FormSubmissionGuard, database?: Pick<DatabasePools, 'withTenant'>) {
  const validate = createSubmissionValueValidation(kernel, database)
  return async (input: RespondentSubmission, respondent: StoredRespondent, timezone: string, enabled: ReadonlySet<string>, signal: AbortSignal,
    datasetRevisions: readonly DatasetRevision[] = []) => {
    const { form, session } = respondent
    const elapsedMs = Math.max(0, kernel.requests.require().now.getTime() - session.nowAnchor.getTime())
    const { honeypot, minFillSeconds } = form.schema.settings.antiAbuse
    if (signal.aborted) return unavailableContribution()
    if (honeypot || minFillSeconds > 0) {
      if (!guard) return unavailableContribution()
      const decision = guard({ honeypotEnabled: honeypot, honeypotValue: input.honeypot ?? '', minFillSeconds, elapsedMs })
      if (decision === 'reject') return { kind: 'discarded' } as const
      if (decision !== 'allow') return unavailableContribution()
    }
    const startedAt = session.nowAnchor.getTime()
    const timing = submissionTiming(form.schema, { startedAt, pageClock: session.pageClock, initialValues: session.initialValues }, startedAt + elapsedMs, input)
    return { ...await validate(input.values, respondent, timezone, enabled, signal, datasetRevisions, { kind: 'respondent', id: session.id }), timing }
  }
}

export function createSubmissionValueValidation(kernel: ValidationKernel, database?: Pick<DatabasePools, 'withTenant'>) {
  const resolveContributions = createSubmissionContributionResolver(kernel, database)
  return async (source: Readonly<Record<string, unknown>>, respondent: StoredRespondent, timezone: string,
    enabled: ReadonlySet<string>, signal: AbortSignal, datasetRevisions: readonly DatasetRevision[], actor: Actor) => {
    const { link, form, session, verified } = respondent
    const { schema } = form
    const { locale, nowAnchor, id } = session
    const { tenantId } = link
    const current = kernel.requests.require()
    const elapsedMs = Math.max(0, current.now.getTime() - nowAnchor.getTime())
    if (signal.aborted) return unavailableContribution()
    const invocation = { tenantId, requestId: current.requestId }
    const hookSession = { id, locale, verified, nowAnchor: nowAnchor.toISOString(), elapsedMs }
    return kernel.requests.run({ ...current, tenantId, locale, actor }, async () => {
      const prepared = await kernel.hooks.run('submission.beforeValidate', { schema, session: hookSession, values: source }, invocation)
      const values = prepared.values === source ? source : changedValues(prepared.values)
      const pinned = respondent.scriptLock && await publishedTenantContributions(database, tenantId, respondent.scriptLock)
      const engine = createSubmissionEngine({ ...respondent, ...(pinned && { tenantScripts: pinned }) },
        kernel.registries, enabled, timezone, values)
      pinned?.assertAvailable(engine.getState().diagnostics)
      const restoreContributions = await resolveContributions(engine, respondent, enabled, signal, datasetRevisions, actor)
      const projected = engine.collectSubmission()
      pinned?.assertAvailable(engine.getState().diagnostics)
      const required = requiredVerificationIssues(respondent)
      if (!projected.success) return rejectIssues([...projected.error, ...required], locale, schema.settings.defaultLocale)
      if (required.length) return rejectIssues(required, locale, schema.settings.defaultLocale)

      const checked = await kernel.hooks.run('submission.validate', { schema, session: hookSession, values: projected.data, issues: [] }, invocation)
      const issues = hookIssues.safeParse(checked.issues)
      if (!issues.success) throw new WfError('hook.invalid_result', 'The submission hook did not return valid issues')
      const errors = issues.data.filter(issue => issue.severity !== 'warning')
        .map(({ code, path, message, messageKey }) => ({ code, path, message: message ?? messageKey ?? code }))
      if (errors.length) return rejectIssues(errors, locale, schema.settings.defaultLocale)
      if (signal.aborted) return unavailableContribution()
      return { kind: 'validated', values: projected.data, elapsedMs, restoreContributions, ...(pinned && { pinned }) } as const
    })
  }
}
