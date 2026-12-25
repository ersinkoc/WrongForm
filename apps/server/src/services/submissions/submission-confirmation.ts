import { resolveText } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import type { FieldNode } from '@wrongform/builder-core'
import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import { fieldReceiptSchema } from '../../api/schemas/respondent.js'
import { enabledFields } from '../builder-catalog/contributions.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import type { PublishedTenantContributions } from '../scripts/published-functions.js'
import type { RestoreSubmissionContributions } from './submission-contributions.js'
import { createSubmissionEngine } from './submission-engine.js'

const defaultThanks = { tr: 'Yanıtınız alındı', en: 'Response received' }

export function defaultSubmissionConfirmation(locale: string) {
  return { kind: 'message' as const, title: locale.split('-')[0] === 'tr' ? defaultThanks.tr : defaultThanks.en,
    body: '', showEditLink: false, showPdfDownload: false }
}

interface SubmissionRedirectOrigins {
  readonly publicUrl: URL
  readonly customOrigin?: string
  readonly allowedOrigins: ReadonlySet<string>
}

export function submissionRedirectAddress(value: unknown, { publicUrl, customOrigin, allowedOrigins }: SubmissionRedirectOrigins): string | undefined {
  if (typeof value !== 'string') return
  const path = value.startsWith('/') && !value.startsWith('//')
  if (!path && !/^https?:\/\//iu.test(value)) return
  const url = URL.parse(value, publicUrl)
  if (!url || url.username || url.password || (url.protocol !== 'http:' && url.protocol !== 'https:')) return
  if (url.origin === publicUrl.origin) return url.href
  if (!path && url.protocol === 'https:' && (url.origin === customOrigin || allowedOrigins.has(url.origin))) return url.href
}

interface ConfirmationInput {
  readonly respondent: StoredRespondent
  readonly registries: WrongformKernel['registries']
  readonly enabled: ReadonlySet<string>
  readonly timezone: string
  readonly redirectOrigins: () => Promise<SubmissionRedirectOrigins>
  readonly saved: { readonly number: number; readonly status: string; readonly tags: readonly string[]; readonly createdAt: string }
  readonly values: Readonly<Record<string, unknown>>
  readonly restoreContributions: RestoreSubmissionContributions
  readonly pinned?: PublishedTenantContributions
}

const receiptReader = v.custom<(value: unknown, props: unknown, context: { readonly locale: string; readonly defaultLocale: string }) => unknown>(
  value => typeof value === 'function')

/** Results that field types show after submission, in form order. A field that fails is left out, because the response is already stored. */
function fieldReceipts({ respondent, registries, enabled, values }: Pick<ConfirmationInput, 'respondent' | 'registries' | 'enabled' | 'values'>,
  label: (node: FieldNode) => string) {
  const { schema } = respondent.form
  const definitions = new Map(enabledFields(registries, enabled).map(definition => [definition.entry.fullName, definition]))
  const context = { locale: respondent.session.locale, defaultLocale: schema.settings.defaultLocale }
  return Array.from(nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))).flatMap(node => {
    const definition = definitions.get(node.type)
    if (node.kind !== 'field' || definition?.version !== node.typeVersion || !('receipt' in definition.entry) || !Object.hasOwn(values, node.key)) return []
    const read = receiptReader.safeParse(definition.entry.receipt).data
    const props = definition.propsSchema.safeParse(node.props)
    if (!read || !props.success) return []
    try {
      const shown = fieldReceiptSchema.safeParse(read(values[node.key], props.data, context)).data
      return shown ? [{ label: label(node), ...shown }] : []
    } catch { return [] }
  })
}

export async function resolveSubmissionConfirmation({ respondent, registries, enabled, timezone, redirectOrigins, saved, values,
  restoreContributions, pinned }: ConfirmationInput) {
  const { submit } = respondent.form.schema
  const engine = createSubmissionEngine({ ...respondent, ...(pinned && { tenantScripts: pinned }) }, registries, enabled, timezone, values, {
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
    const url = submissionRedirectAddress(engine.evaluateInline(path), await redirectOrigins())
    if (url) return checked({ kind: 'redirect' as const, url })
  }
  const message = confirmation.kind === 'message' ? confirmation : submit.confirmation
  if (message.kind !== 'message') return checked(defaultSubmissionConfirmation(respondent.session.locale))
  const results = fieldReceipts({ respondent, registries, enabled, values }, node => node.label ? engine.interpolate(node.label) : '')
  return checked({ kind: message.kind, title: engine.interpolate(message.title), body: engine.interpolate(message.body),
    showEditLink: message.showEditLink, showPdfDownload: message.showPdfDownload,
    ...(results.length && { results }) })
}

export function discardedSubmissionConfirmation({ form, session }: StoredRespondent) {
  const { confirmation } = form.schema.submit
  const fallback = defaultSubmissionConfirmation(session.locale)
  if (confirmation.kind !== 'message') return fallback
  const { defaultLocale } = form.schema.settings
  const title = resolveText(confirmation.title, session.locale, defaultLocale)
  const body = resolveText(confirmation.body, session.locale, defaultLocale)
  return { ...fallback, title: title.includes('{{') ? fallback.title : title || fallback.title, body: body.includes('{{') ? '' : body }
}
