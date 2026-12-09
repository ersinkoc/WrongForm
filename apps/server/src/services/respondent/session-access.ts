import { v } from '@oxog/vld'
import { digestOpaqueToken, migrateSchema, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, TenantContentRouter } from '@wrongform/kernel'
import { accessLinkKindSchema } from '../../api/schemas/access-links.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { respondentBootstrapSchema, respondentLinkContextSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import type { RespondentVerified } from '../../api/schemas/respondent.js'
import { respondentExpiration } from './session-start.js'
import type { PreparedRespondent } from './session-start.js'
import { verifiedFieldValues } from './verification-fields.js'
import { openVerifiedContacts, publicVerifiedContacts, storedVerifiedContacts, verifiedContactKeys } from './verified-contact.js'
import type { ContactKeys } from './verified-contact.js'

const rowSchema = v.strictObject({
  id: respondentSessionIdSchema, tenantId: v.string(), formId: formIdSchema, versionId: v.string(), title: v.string(),
  version: v.number().int().positive(), schema: v.unknown(), pluginLock: v.record(v.string()),
  scriptLock: v.record(v.string(), v.unknown()).exactOptional(),
  linkId: v.string(), kind: accessLinkKindSchema, activeLink: v.boolean(), linkAtLimit: v.boolean(),
  locale: v.string(), nowAnchor: v.date(), expiresAt: v.date(), initialValues: respondentBootstrapSchema.shape.initialValues,
  lockedKeys: respondentBootstrapSchema.shape.lockedKeys, linkContext: respondentLinkContextSchema, verified: storedVerifiedContacts,
})
export type StoredRespondent = PreparedRespondent & {
  readonly verified: RespondentVerified
}

interface SessionOptions {
  readonly allowReceiptReplay?: boolean
  readonly includeContacts?: boolean
  readonly contactKeys?: ContactKeys
  readonly content?: Pick<TenantContentRouter, 'write'>
}

export function unavailableRespondentSession(): never {
  throw new WfError('auth.unauthenticated', 'The form session is not available')
}

function respondentDigest(id: string, authorization: string | null) {
  const token = /^Bearer ([!-~]+)$/iu.exec(authorization ?? '')?.[1]
  const [prefix, secret, extra] = token?.split('.') ?? []
  if (!token || prefix !== id || extra !== undefined || !opaqueTokenSchema.safeParse(secret).success) return unavailableRespondentSession()
  return digestOpaqueToken(token)
}

interface RespondentSessionProof {
  readonly id: string
  readonly tenantId: string
  readonly digest: string
}

export async function locateRespondentSession(database: DatabasePools, id: string, authorization: string | null, now: Date, tenantScope?: string,
  routed = false): Promise<RespondentSessionProof> {
  const digest = respondentDigest(id, authorization)
  const rows = await database.withPlatform('tenancy', tx => routed ? tx.query(`
    SELECT location.tenant_id FROM core.respondent_session_locations location
    JOIN core.tenants t ON t.id = location.tenant_id AND t.status = 'active' AND t.db_target <> 'shared'
    WHERE location.session_id = $1 AND ($4::text IS NULL OR location.tenant_id = $4)
    UNION
    SELECT s.tenant_id FROM core.respondent_sessions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    WHERE s.id = $1 AND s.token_hash = $2 AND (t.db_target <> 'shared' OR s.expires_at > $3)
      AND ($4::text IS NULL OR s.tenant_id = $4)
  `, [id, digest, now, tenantScope ?? null]) : tx.query(`
    SELECT s.tenant_id FROM core.respondent_sessions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    WHERE s.id = $1 AND s.token_hash = $2 AND s.expires_at > $3
      AND ($4::text IS NULL OR s.tenant_id = $4)
  `, [id, digest, now, tenantScope ?? null]))
  const [identity] = rows
  if (!identity || rows.length !== 1) return unavailableRespondentSession()
  return { id, tenantId: v.string().parse(identity.tenant_id), digest }
}

export function withLocatedRespondentSession<Result>(database: DatabasePools, proof: RespondentSessionProof, now: Date,
  run: (tx: SqlExecutor, respondent: StoredRespondent, linkAtLimit: boolean, authority: SqlExecutor) => Promise<Result>, options?: SessionOptions): Promise<Result> {
  return withStoredRespondent(database, proof, { kind: 'session', digest: proof.digest }, now, run, options)
}

export async function withRespondentSession<Result>(database: DatabasePools, id: string, authorization: string | null, now: Date, tenantScope: string | undefined,
  run: (tx: SqlExecutor, respondent: StoredRespondent, linkAtLimit: boolean, authority: SqlExecutor) => Promise<Result>, options?: SessionOptions): Promise<Result> {
  const proof = await locateRespondentSession(database, id, authorization, now, tenantScope, options?.content !== undefined)
  return withLocatedRespondentSession(database, proof, now, run, options)
}

const resumeIdentitySchema = v.strictObject({ id: respondentSessionIdSchema, tenantId: v.string() })
type ResumeIdentity = v.infer<typeof resumeIdentitySchema>
type ResumeProof = ResumeIdentity & { readonly digest: string; readonly routeDigest: string }

export function respondentResumeRouteDigest(token: string): string {
  return digestOpaqueToken('wrongform.respondent.resume-route.v1:' + token)
}

export async function locateRespondentResume(database: DatabasePools, token: string, now: Date, routed = false): Promise<ResumeProof | undefined> {
  const digest = digestOpaqueToken(token)
  const routeDigest = respondentResumeRouteDigest(token)
  const rows = await database.withPlatform('tenancy', tx => routed ? tx.query(`
    SELECT location.session_id AS id, location.tenant_id AS "tenantId" FROM core.respondent_session_locations location
    JOIN core.tenants t ON t.id = location.tenant_id AND t.status = 'active' AND t.db_target <> 'shared'
    WHERE location.resume_route_digest = $3
    UNION
    SELECT s.id, s.tenant_id AS "tenantId" FROM core.respondent_sessions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    WHERE s.resume_token_hash = $1 AND (t.db_target <> 'shared' OR s.expires_at > $2)
  `, [digest, now, routeDigest]) : tx.query(`
    SELECT s.id, s.tenant_id AS "tenantId" FROM core.respondent_sessions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    WHERE s.resume_token_hash = $1 AND s.expires_at > $2
  `, [digest, now]))
  const [identity] = rows
  if (identity && rows.length === 1) return { ...resumeIdentitySchema.parse(identity), digest, routeDigest }
}

export function withRespondentResume<Result>(database: DatabasePools, proof: ResumeProof, now: Date,
  run: (tx: SqlExecutor, respondent: StoredRespondent, authority: SqlExecutor) => Promise<Result>, options?: SessionOptions): Promise<Result> {
  return withStoredRespondent(database, proof, { kind: 'resume', digest: proof.digest }, now,
    (tx, respondent, _linkAtLimit, authority) => run(tx, respondent, authority), options)
}

export async function writeRespondentResumeLocation(authority: SqlExecutor, { id, tenantId }: ResumeIdentity, routeDigest: string) {
  await authority.query(`INSERT INTO core.respondent_session_locations (session_id, tenant_id, resume_route_digest)
    VALUES ($1, $2, $3) ON CONFLICT (session_id) DO UPDATE SET resume_route_digest = EXCLUDED.resume_route_digest
    WHERE core.respondent_session_locations.tenant_id = EXCLUDED.tenant_id`, [id, tenantId, routeDigest])
}

export async function clearRespondentResumeLocation(authority: SqlExecutor, { id, tenantId }: ResumeIdentity, routeDigest: string) {
  await authority.query(`UPDATE core.respondent_session_locations SET resume_route_digest = NULL
    WHERE tenant_id = $1 AND session_id = $2 AND resume_route_digest = $3`, [tenantId, id, routeDigest])
}

function withStoredRespondent<Result>(database: DatabasePools, { id, tenantId }: ResumeIdentity,
  proof: { readonly kind: 'session' | 'resume'; readonly digest: string }, now: Date,
  run: (tx: SqlExecutor, respondent: StoredRespondent, linkAtLimit: boolean, authority: SqlExecutor) => Promise<Result>,
  { allowReceiptReplay = false, includeContacts = true, contactKeys, content }: SessionOptions = {}): Promise<Result> {
  const load = async (tx: SqlExecutor, authority: SqlExecutor) => {
    const [found] = await tx.query(`
      SELECT s.id, s.tenant_id AS "tenantId", s.form_id AS "formId", f.title, v.id AS "versionId", v.version, v.schema,
        v.plugin_lock AS "pluginLock", v.script_lock AS "scriptLock", s.link_id AS "linkId", l.kind,
        s.locale, s.now_anchor AS "nowAnchor", s.expires_at AS "expiresAt", s.initial_values AS "initialValues",
        s.locked_keys AS "lockedKeys", s.link_context AS "linkContext", s.verified,
        (f.status = 'published' AND l.status = 'active' AND (l.opens_at IS NULL OR l.opens_at <= $4)
          AND (l.closes_at IS NULL OR l.closes_at > $4)) AS "activeLink",
        (l.max_submissions IS NOT NULL AND l.used_count >= l.max_submissions) AS "linkAtLimit"
      FROM core.respondent_sessions s
      JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
      JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
      JOIN core.form_versions v ON v.tenant_id = s.tenant_id AND v.form_id = s.form_id AND v.id = s.form_version_id
      JOIN core.access_links l ON l.tenant_id = s.tenant_id AND l.form_id = s.form_id AND l.id = s.link_id
      WHERE s.tenant_id = $1 AND s.id = $2 AND s.expires_at > $4
        AND CASE WHEN $5::boolean THEN s.resume_token_hash = $3 ELSE s.token_hash = $3 END
      FOR UPDATE OF s
    `, [tenantId, id, proof.digest, now, proof.kind === 'resume'])
    if (!found) return unavailableRespondentSession()
    const row = rowSchema.parse(found)
    if (!row.activeLink || (row.linkAtLimit && !allowReceiptReplay)) throw new WfError('link.closed', 'The form is not accepting responses from this link')
    const schema = migrateSchema(row.schema)
    if (!schema.success) throw new WfError('db.invalid_form_schema', 'The published form schema is invalid')
    const renewed = respondentExpiration(now)
    const expiresAt = !schema.data.settings.saveAndResume.enabled && renewed > row.expiresAt ? renewed : row.expiresAt
    if (proof.kind === 'session') await tx.query(`
      UPDATE core.respondent_sessions SET last_seen_at = GREATEST(last_seen_at, $3), expires_at = $4
      WHERE tenant_id = $1 AND id = $2
    `, [tenantId, id, now, expiresAt])
    const verified = includeContacts
      ? await openVerifiedContacts(authority, { tenantId, sessionId: id, formVersionId: row.versionId }, row.verified, contactKeys)
      : publicVerifiedContacts(row.verified)
    const verifiedValues = verifiedFieldValues(schema.data, verified)
    return run(tx, {
      link: { id: row.linkId, tenantId, kind: row.kind },
      form: { id: row.formId, title: row.title, versionId: row.versionId, version: row.version, schema: schema.data, pluginLock: row.pluginLock },
      session: { id, locale: row.locale, nowAnchor: row.nowAnchor, expiresAt, initialValues: { ...row.initialValues, ...verifiedValues },
        linkContext: row.linkContext, lockedKeys: [...new Set([...row.lockedKeys, ...verifiedContactKeys(schema.data, row.verified)])] },
      verified,
      ...(row.scriptLock && Object.keys(row.scriptLock).length > 0 && { scriptLock: row.scriptLock }),
    }, row.linkAtLimit, authority)
  }
  return database.withTenant(tenantId, authority => content
    ? content.write(tenantId, authority, tx => load(tx, authority))
    : load(authority, authority))
}
