import { createHash, randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import type { FormSchema, Text } from '@wrongform/builder-core'
import { migrateSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, TenantContentReader } from '@wrongform/kernel'
import { accessLinkKindSchema, accessLinkLocatorSchema } from '../../api/schemas/access-links.js'
import { accessLinkRouteDigest } from './link-locations.js'

const closedReason = v.enum(['form_closed', 'paused', 'revoked', 'not_open', 'expired', 'limit_reached'])
const identity = v.strictObject({ tenantId: v.string(), linkId: v.string() })
const rowSchema = identity.extend({
  formId: v.string(), title: v.string(), kind: accessLinkKindSchema, versionId: v.string().nullable(),
  version: v.number().int().positive().nullable(), schema: v.unknown(), pluginLock: v.record(v.string()).nullable(),
  scriptLock: v.record(v.string(), v.unknown()).nullable().exactOptional(),
  prefill: v.record(v.json<unknown>()), lockedKeys: v.array(v.string()), availability: v.union([v.literal('open'), closedReason]),
})

export type AccessLinkClosedReason = v.infer<typeof closedReason>
export type AccessLinkResolution =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'closed'; readonly reason: AccessLinkClosedReason; readonly locale?: string; readonly locales?: readonly string[]; readonly message?: Text }
  | {
    readonly kind: 'open'
    readonly scriptLock?: Readonly<Record<string, unknown>>
    readonly link: {
      readonly id: string
      readonly tenantId: string
      readonly formId: string
      readonly kind: v.infer<typeof accessLinkKindSchema>
      readonly prefill: v.infer<typeof rowSchema>['prefill']
      readonly lockedKeys: readonly string[]
    }
    readonly form: {
      readonly id: string
      readonly title: string
      readonly versionId: string
      readonly version: number
      readonly schema: FormSchema
      readonly pluginLock: Readonly<Record<string, string>>
    }
  }

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function createAccessToken() {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: digest(token) }
}

export interface AccessLinkLocation {
  readonly tenantId: string
  readonly linkId: string
  readonly publicPath: { readonly tenantSlug: string; readonly slug: string } | null
  readonly verifiedTenantSlug?: true
  readonly tokenHash?: string
}

export async function identifyAccessLink(database: DatabasePools, input: unknown, tenantScope?: string,
  router?: Pick<TenantContentReader, 'read'>): Promise<AccessLinkLocation | undefined> {
  const parsed = accessLinkLocatorSchema.safeParse(input)
  if (!parsed.success) return
  const locator = parsed.data
  if (tenantScope !== undefined && 'token' in locator) return
  if (router && 'tenantSlug' in locator) {
    const [tenant] = await database.withPlatform('tenancy', sql => sql.query(`
      SELECT id FROM core.tenants WHERE slug = $1 AND status = 'active' AND ($2::text IS NULL OR id = $2)
    `, [locator.tenantSlug, tenantScope ?? null]))
    if (!tenant) return
    const tenantId = v.string().parse(tenant.id)
    return readRuntimeContent(database, tenantId, router, async sql => {
      const [link] = await sql.query(`
        SELECT id FROM core.access_links WHERE tenant_id = $1 AND kind = 'public' AND slug = $2
      `, [tenantId, locator.slug])
      return link && { tenantId, linkId: v.string().parse(link.id), publicPath: locator, verifiedTenantSlug: true }
    })
  }
  if (router && 'token' in locator) {
    const tokenHash = digest(locator.token)
    const rows = await database.withPlatform('tenancy', sql => sql.query(`
      SELECT l.tenant_id AS "tenantId", l.link_id AS "linkId"
      FROM core.access_link_locations l
      JOIN core.tenants t ON t.id = l.tenant_id AND t.status = 'active' AND t.db_target <> 'shared'
      WHERE l.route_digest = $2
      UNION
      SELECT l.tenant_id AS "tenantId", l.id AS "linkId"
      FROM core.access_links l JOIN core.tenants t ON t.id = l.tenant_id AND t.status = 'active'
      WHERE l.token_hash = $1
    `, [tokenHash, accessLinkRouteDigest(tokenHash)]))
    if (rows.length === 1) return { ...identity.parse(rows[0]), publicPath: null, tokenHash }
    return
  }
  const tokenHash = 'token' in locator ? digest(locator.token) : undefined
  const [row] = await database.withPlatform('tenancy', sql => 'token' in locator
    ? sql.query(`
      SELECT l.tenant_id AS "tenantId", l.id AS "linkId"
      FROM core.access_links l JOIN core.tenants t ON t.id = l.tenant_id AND t.status = 'active'
      WHERE l.token_hash = $1
    `, [tokenHash ?? null])
    : sql.query(`
      SELECT l.tenant_id AS "tenantId", l.id AS "linkId"
      FROM core.tenants t JOIN core.access_links l ON l.tenant_id = t.id
      WHERE t.slug = $1 AND t.status = 'active' AND l.kind = 'public' AND l.slug = $2 AND ($3::text IS NULL OR t.id = $3)
    `, [locator.tenantSlug, locator.slug, tenantScope ?? null]))
  return row ? { ...identity.parse(row), publicPath: 'token' in locator ? null : locator } : undefined
}

function publishedSchema(value: unknown): FormSchema {
  const parsed = migrateSchema(value)
  if (!parsed.success) throw new WfError('db.invalid_form_schema', 'The published form schema is invalid')
  return parsed.data
}

export function readRuntimeContent<Value>(database: DatabasePools, tenantId: string, router: Pick<TenantContentReader, 'read'> | undefined,
  run: (sql: SqlExecutor) => Promise<Value>): Promise<Value> {
  return database.withTenant(tenantId, primary => router ? router.read(tenantId, primary, run) : run(primary))
}

export async function resolveAccessLink(database: DatabasePools, input: unknown, now: Date, tenantScope?: string,
  router?: Pick<TenantContentReader, 'read'>): Promise<AccessLinkResolution> {
  const location = await identifyAccessLink(database, input, tenantScope, router)
  if (!location) return { kind: 'not_found' }
  return readRuntimeContent(database, location.tenantId, router, sql => resolveIdentifiedAccessLink(sql, location, now))
}

export async function resolveIdentifiedAccessLink(sql: SqlExecutor, { tenantId, linkId, publicPath, verifiedTenantSlug, tokenHash }: AccessLinkLocation,
  now: Date, lock = false): Promise<AccessLinkResolution> {
  const [found] = await sql.query(`
    SELECT l.tenant_id AS "tenantId", l.id AS "linkId", l.form_id AS "formId", f.title, l.kind,
      v.id AS "versionId", v.version, v.schema, v.plugin_lock AS "pluginLock", v.script_lock AS "scriptLock", l.prefill, l.locked_keys AS "lockedKeys",
      CASE
        WHEN l.status = 'revoked' THEN 'revoked'
        WHEN l.status = 'paused' THEN 'paused'
        WHEN f.status <> 'published' OR v.id IS NULL THEN 'form_closed'
        WHEN l.opens_at > $3 THEN 'not_open'
        WHEN l.closes_at <= $3 THEN 'expired'
        WHEN l.max_submissions <= l.used_count THEN 'limit_reached'
        ELSE 'open'
      END AS availability
    FROM core.access_links l
    JOIN core.tenants t ON t.id = l.tenant_id AND t.status = 'active'
    JOIN core.forms f ON f.tenant_id = l.tenant_id AND f.id = l.form_id AND f.deleted_at IS NULL
    LEFT JOIN core.form_versions v ON v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.id = f.current_version_id
    WHERE l.tenant_id = $1 AND l.id = $2
      AND ($4::text IS NULL OR (l.kind = 'public' AND l.slug = $5 AND ($6::boolean OR t.slug = $4)))
      AND ($7::text IS NULL OR l.token_hash = $7)
    ${lock ? 'FOR SHARE OF l' : ''}
  `, [tenantId, linkId, now, publicPath?.tenantSlug ?? null, publicPath?.slug ?? null,
    verifiedTenantSlug ?? false, tokenHash ?? null])
  if (!found) return { kind: 'not_found' }

  const row = rowSchema.parse(found)
  const schema = row.versionId === null ? undefined : publishedSchema(row.schema)
  if (row.availability !== 'open') return {
    kind: 'closed', reason: row.availability,
    ...(schema && { locale: schema.settings.defaultLocale, locales: schema.settings.locales }),
    ...(schema?.settings.limits.closedMessage && { message: schema.settings.limits.closedMessage }),
  }
  if (!schema || !row.versionId || row.version === null || !row.pluginLock) {
    throw new WfError('db.invalid_form_schema', 'The published version is incomplete')
  }
  return {
    kind: 'open',
    ...(row.scriptLock && Object.keys(row.scriptLock).length > 0 && { scriptLock: row.scriptLock }),
    link: { id: linkId, tenantId, formId: row.formId, kind: row.kind, prefill: row.prefill, lockedKeys: row.lockedKeys },
    form: { id: row.formId, title: row.title, versionId: row.versionId, version: row.version, schema, pluginLock: row.pluginLock },
  }
}

export async function lockPublishedLinkForm(tx: SqlExecutor, tenantId: string, linkId: string): Promise<boolean> {
  const [form] = await tx.query(`
    SELECT f.id FROM core.access_links l
    JOIN core.tenants t ON t.id = l.tenant_id AND t.status = 'active'
    JOIN core.forms f ON f.tenant_id = l.tenant_id AND f.id = l.form_id AND f.deleted_at IS NULL
    WHERE l.tenant_id = $1 AND l.id = $2 AND f.status = 'published' AND f.current_version_id IS NOT NULL
    FOR SHARE OF t, f
  `, [tenantId, linkId])
  return form !== undefined
}

export async function claimAccessLinkUse(tx: SqlExecutor, tenantId: string, linkId: string, now: Date): Promise<number | undefined> {
  if (!await lockPublishedLinkForm(tx, tenantId, linkId)) return
  const [use] = await tx.query(`
    UPDATE core.access_links SET used_count = used_count + 1, updated_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 AND status = 'active'
      AND (opens_at IS NULL OR opens_at <= $3) AND (closes_at IS NULL OR closes_at > $3)
      AND (max_submissions IS NULL OR used_count < max_submissions)
    RETURNING used_count AS "usedCount"
  `, [tenantId, linkId, now])
  return use ? v.number().int().positive().parse(use.usedCount) : undefined
}
