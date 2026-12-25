import { createOpaqueToken, digestOpaqueToken, newId } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, TenantContentRouter } from '@wrongform/kernel'
import type { RespondentLinkContext } from '../../api/schemas/respondent.js'
import { lockPublishedLinkForm, resolveIdentifiedAccessLink } from '../links/access-link.js'
import type { AccessLinkLocation, AccessLinkResolution } from '../links/access-link.js'
import { encodeLinkPrefill } from '../links/link-records.js'
import { selectRuntimeLocale } from '../links/runtime-locale.js'
import { prepareRespondentValues } from './link-context.js'
import type { PageClock } from './time-limits.js'

const dayMs = 86_400_000
const lastIsoTime = Date.parse('9999-12-31T23:59:59.999Z')

type OpenLink = Extract<AccessLinkResolution, { kind: 'open' }>
export interface PreparedRespondent {
  readonly link: Pick<OpenLink['link'], 'id' | 'tenantId' | 'kind'>
  readonly form: OpenLink['form']
  readonly scriptLock?: Readonly<Record<string, unknown>>
  readonly session: {
    readonly id: string
    readonly locale: string
    readonly nowAnchor: Date
    readonly expiresAt: Date
    readonly initialValues: OpenLink['link']['prefill']
    readonly lockedKeys: readonly string[]
    readonly linkContext: RespondentLinkContext
    readonly pageClock?: PageClock
  }
}

export type RespondentStart =
  | Exclude<AccessLinkResolution, OpenLink>
  | { readonly kind: 'version_changed' }
  | (PreparedRespondent & { readonly kind: 'started'; readonly token: string })

export function respondentExpiration(now: Date, days = 1): Date {
  return new Date(Math.min(now.getTime() + days * dayMs, lastIsoTime))
}

export function startRespondentSession({ database, location, expectedVersionId, now, requestedLocale, acceptLanguage, userAgent, urlPrefill = {}, prepare, content }: {
  readonly database: DatabasePools
  readonly location: AccessLinkLocation
  readonly expectedVersionId: string
  readonly now: Date
  readonly requestedLocale: string | null
  readonly acceptLanguage: string | null
  readonly userAgent?: string | null
  readonly urlPrefill?: Readonly<Record<string, string>>
  readonly prepare?: (respondent: PreparedRespondent, tx: SqlExecutor) => Promise<void>
  readonly content?: Pick<TenantContentRouter, 'write'>
}): Promise<RespondentStart> {
  const { tenantId, linkId } = location
  const start = async (tx: SqlExecutor, authority: SqlExecutor): Promise<RespondentStart> => {
    const locked = await lockPublishedLinkForm(tx, tenantId, linkId)
    const result = await resolveIdentifiedAccessLink(tx, location, now, locked)
    if (result.kind !== 'open') return result
    const { link, form } = result
    if (!locked || form.versionId !== expectedVersionId) return { kind: 'version_changed' }
    const { saveAndResume, locales, defaultLocale } = form.schema.settings
    const locale = selectRuntimeLocale({ locales, defaultLocale, requested: requestedLocale, acceptLanguage })
    const expiresAt = respondentExpiration(now, saveAndResume.enabled ? saveAndResume.ttlDays : 1)
    const values = prepareRespondentValues(form.schema, link.prefill, link.lockedKeys, urlPrefill, userAgent)
    const id = newId('rs')
    const session = { id, locale, nowAnchor: now, expiresAt, ...values }
    const prepared = { link, form, session, ...(result.scriptLock && { scriptLock: result.scriptLock }) }
    await prepare?.(prepared, tx)
    const token = id + '.' + createOpaqueToken()
    await tx.query(`
      INSERT INTO core.respondent_sessions
        (id, tenant_id, form_id, form_version_id, link_id, token_hash, now_anchor, initial_values, locked_keys,
          locale, expires_at, started_at, last_seen_at, link_context)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text::jsonb,$9,$10,$11,$7,$7,$12::text::jsonb)
    `, [id, tenantId, form.id, form.versionId, linkId, digestOpaqueToken(token), now, encodeLinkPrefill(values.initialValues),
      values.lockedKeys, locale, expiresAt, encodeLinkPrefill(values.linkContext)])
    if (tx !== authority) {
      await authority.query('INSERT INTO core.respondent_session_locations (session_id, tenant_id) VALUES ($1, $2)', [id, tenantId])
    }
    return { kind: 'started', token, ...prepared }
  }
  return database.withTenant(tenantId, authority => content
    ? content.write(tenantId, authority, tx => start(tx, authority))
    : start(authority, authority))
}
