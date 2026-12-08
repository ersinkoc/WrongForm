import { resolveText } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import type { StoredRespondent } from '../respondent/session-access.js'
import type { PublishedTenantFunctions } from '../scripts/published-functions.js'
import type { RestoreSubmissionContributions } from './submission-contributions.js'
import { createSubmissionEngine } from './submission-engine.js'

const defaultThanks = { tr: 'Yanıtınız alındı', en: 'Response received' }

function fallbackMessage(locale: string) {
  return { kind: 'message' as const, title: locale.split('-')[0] === 'tr' ? defaultThanks.tr : defaultThanks.en,
    body: '', showEditLink: false, showPdfDownload: false }
}

function redirectAddress(value: unknown, publicUrl: URL): string | undefined {
  if (typeof value !== 'string') return
  const path = value.startsWith('/') && !value.startsWith('//')
  if (!path && !/^https?:\/\//iu.test(value)) return
  const url = URL.parse(value, publicUrl)
  if (!url || url.username || url.password || (url.protocol !== 'http:' && url.protocol !== 'https:')) return
  if (!path || url.origin === publicUrl.origin) return url.href
}

interface ConfirmationInput {
  readonly respondent: StoredRespondent
  readonly registries: WrongformKernel['registries']
  readonly enabled: ReadonlySet<string>
  readonly timezone: string
  readonly publicUrl: URL
  readonly saved: { readonly number: number; readonly status: string; readonly tags: readonly string[]; readonly createdAt: string }
  readonly values: Readonly<Record<string, unknown>>
  readonly restoreContributions: RestoreSubmissionContributions
  readonly pinned?: PublishedTenantFunctions
}

export function resolveSubmissionConfirmation({ respondent, registries, enabled, timezone, publicUrl, saved, values,
  restoreContributions, pinned }: ConfirmationInput) {
  const { submit } = respondent.form.schema
  const engine = createSubmissionEngine({ ...respondent, ...(pinned && { tenantFunctions: pinned.functions }) }, registries, enabled, timezone, values, {
    number: String(saved.number), status: saved.status, tags: saved.tags, createdAt: saved.createdAt,
  })
  restoreContributions(engine)
  const checked = <Result>(result: Result) => {
    pinned?.assertAvailable(engine.getState().diagnostics)
    return result
  }
  const index = (submit.rules ?? []).findIndex((_rule, index) => engine.evaluateInline(['submit', 'rules', index, 'when']) === true)
  const confirmation = submit.rules?.[index]?.confirmation ?? submit.confirmation
  if (confirmation.kind === 'redirect') {
    const path = index < 0 ? ['submit', 'confirmation', 'url'] : ['submit', 'rules', index, 'confirmation', 'url']
    const url = redirectAddress(engine.evaluateInline(path), publicUrl)
    if (url) return checked({ kind: 'redirect' as const, url })
  }
  const message = confirmation.kind === 'message' ? confirmation : submit.confirmation
  if (message.kind !== 'message') return checked(fallbackMessage(respondent.session.locale))
  return checked({ kind: message.kind, title: engine.interpolate(message.title), body: engine.interpolate(message.body),
    showEditLink: message.showEditLink, showPdfDownload: message.showPdfDownload })
}

export function discardedSubmissionConfirmation({ form, session }: StoredRespondent) {
  const { confirmation } = form.schema.submit
  const fallback = fallbackMessage(session.locale)
  if (confirmation.kind !== 'message') return fallback
  const { defaultLocale } = form.schema.settings
  const title = resolveText(confirmation.title, session.locale, defaultLocale)
  const body = resolveText(confirmation.body, session.locale, defaultLocale)
  return { ...fallback, title: title.includes('{{') ? fallback.title : title || fallback.title, body: body.includes('{{') ? '' : body }
}
