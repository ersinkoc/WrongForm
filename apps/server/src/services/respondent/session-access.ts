import { v } from '@oxog/vld'
import { digestOpaqueToken, migrateSchema, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { accessLinkKindSchema } from '../../api/schemas/access-links.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { respondentBootstrapSchema, respondentLinkContextSchema, respondentSessionIdSchema, respondentVerifiedSchema } from '../../api/schemas/respondent.js'
import { respondentExpiration } from './session-start.js'
import type { PreparedRespondent } from './session-start.js'

const rowSchema = v.strictObject({
  id: respondentSessionIdSchema, tenantId: v.string(), formId: formIdSchema, versionId: v.string(), title: v.string(),
  version: v.number().int().positive(), schema: v.unknown(), pluginLock: v.record(v.string()),
  linkId: v.string(), kind: accessLinkKindSchema, activeLink: v.boolean(),
  locale: v.string(), nowAnchor: v.date(), expiresAt: v.date(), initialValues: respondentBootstrapSchema.shape.initialValues,
  lockedKeys: respondentBootstrapSchema.shape.lockedKeys, linkContext: respondentLinkContextSchema, verified: respondentVerifiedSchema,
})
type StoredRespondent = PreparedRespondent & { readonly verified: v.infer<typeof respondentVerifiedSchema> }

function unauthorized(): never {
  throw new WfError('auth.unauthenticated', 'The form session is not available')
}

function respondentDigest(id: string, authorization: string | null) {
  const token = /^Bearer ([!-~]+)$/iu.exec(authorization ?? '')?.[1]
  const [prefix, secret, extra] = token?.split('.') ?? []
  if (!token || prefix !== id || extra !== undefined || !opaqueTokenSchema.safeParse(secret).success) return unauthorized()
  return digestOpaqueToken(token)
}

export async function withRespondentSession<Result>(database: DatabasePools, id: string, authorization: string | null, now: Date,
  run: (tx: SqlExecutor, respondent: StoredRespondent) => Promise<Result>): Promise<Result> {
  const digest = respondentDigest(id, authorization)
  const [identity] = await database.withPlatform('tenancy', tx => tx.query(`
    SELECT s.tenant_id FROM core.respondent_sessions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    WHERE s.id = $1 AND s.token_hash = $2 AND s.expires_at > $3
  `, [id, digest, now]))
  if (!identity) return unauthorized()
  const tenantId = v.string().parse(identity.tenant_id)
  return database.withTenant(tenantId, async tx => {
    const [found] = await tx.query(`
      SELECT s.id, s.tenant_id AS "tenantId", s.form_id AS "formId", f.title, v.id AS "versionId", v.version, v.schema,
        v.plugin_lock AS "pluginLock", s.link_id AS "linkId", l.kind,
        s.locale, s.now_anchor AS "nowAnchor", s.expires_at AS "expiresAt", s.initial_values AS "initialValues",
        s.locked_keys AS "lockedKeys", s.link_context AS "linkContext", s.verified,
        (f.status = 'published' AND l.status = 'active' AND (l.opens_at IS NULL OR l.opens_at <= $4)
          AND (l.closes_at IS NULL OR l.closes_at > $4) AND (l.max_submissions IS NULL OR l.used_count < l.max_submissions)) AS "activeLink"
      FROM core.respondent_sessions s
      JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
      JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
      JOIN core.form_versions v ON v.tenant_id = s.tenant_id AND v.form_id = s.form_id AND v.id = s.form_version_id
      JOIN core.access_links l ON l.tenant_id = s.tenant_id AND l.form_id = s.form_id AND l.id = s.link_id
      WHERE s.tenant_id = $1 AND s.id = $2 AND s.token_hash = $3 AND s.expires_at > $4
      FOR UPDATE OF s
    `, [tenantId, id, digest, now])
    if (!found) return unauthorized()
    const row = rowSchema.parse(found)
    if (!row.activeLink) throw new WfError('link.closed', 'The form is not accepting responses from this link')
    const schema = migrateSchema(row.schema)
    if (!schema.success) throw new WfError('db.invalid_form_schema', 'The published form schema is invalid')
    const renewed = respondentExpiration(now)
    const expiresAt = !schema.data.settings.saveAndResume.enabled && renewed > row.expiresAt ? renewed : row.expiresAt
    await tx.query(`
      UPDATE core.respondent_sessions SET last_seen_at = GREATEST(last_seen_at, $3), expires_at = $4
      WHERE tenant_id = $1 AND id = $2
    `, [tenantId, id, now, expiresAt])
    return run(tx, {
      link: { id: row.linkId, tenantId, kind: row.kind },
      form: { id: row.formId, title: row.title, versionId: row.versionId, version: row.version, schema: schema.data, pluginLock: row.pluginLock },
      session: { id, locale: row.locale, nowAnchor: row.nowAnchor, expiresAt, initialValues: row.initialValues,
        linkContext: row.linkContext, lockedKeys: row.lockedKeys },
      verified: row.verified,
    })
  })
}
