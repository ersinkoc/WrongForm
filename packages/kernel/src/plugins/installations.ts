import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import type { PluginStartupPlan, PluginStatus } from './host.js'
import type { PluginDiscovery, PluginDiscoveryOptions } from './loader.js'
import type { PluginManifest } from './manifest.js'

type Installation = PluginDiscoveryOptions['plugins'][number]
type Verified = Extract<PluginDiscovery, { state: 'verified' }>
type Candidate = { readonly digest: string; readonly permissions: readonly string[] }
const inventory = v.array(v.strictObject({
  id: v.string(), packageName: v.string().nullable(), trust: v.enum(['core', 'platform']), candidate: v.string().nullable(),
  approval: v.string().nullable(), approvedPermissions: v.array(v.string()),
}))
type Existing = v.infer<typeof inventory>[number]
const pending = 'plugin.permissions_pending'
const mutex = 0x57465049
const effectiveIds = v.array(v.strictObject({ plugin_id: v.string() }))

export function pluginCandidateDigest(packageName: string, manifest: PluginManifest): string {
  return createHash('sha256').update(JSON.stringify([packageName, manifest])).digest('hex')
}

export async function lockTenantPluginCatalog(tx: SqlExecutor): Promise<void> {
  await tx.query('SELECT pg_catalog.pg_advisory_xact_lock_shared($1::integer, 1)', [mutex])
}

export async function validatePluginMigrationCandidates(tx: SqlExecutor, expected: ReadonlyMap<string, string>): Promise<void> {
  if (expected.size === 0) return
  await lockTenantPluginCatalog(tx)
  const rows = await tx.query(`
    SELECT plugin_id AS id, candidate_digest AS candidate
    FROM core.plugin_installations WHERE plugin_id = ANY($1::text[])
      AND (status = 'installed' OR (status = 'disabled' AND error = 'plugin.start_pending'))
  `, [[...expected.keys()]])
  if (rows.length !== expected.size || rows.some(({ id, candidate }) =>
    typeof id !== 'string' || typeof candidate !== 'string' || expected.get(id) !== candidate)) {
    throw new WfError('conflict.plugin_migration_plan', 'The plugin installation plan changed before migration')
  }
}

export async function readEnabledTenantPlugins(tx: SqlExecutor, tenantId: string): Promise<ReadonlySet<string>> {
  const rows = await tx.query('SELECT plugin_id FROM core.effective_tenant_plugins($1)', [tenantId])
  return new Set(effectiveIds.parse(rows).map(row => row.plugin_id))
}

function candidates(installed: readonly Installation[], configured: readonly PluginDiscovery[]) {
  const packages = new Map(installed.map(plugin => [plugin.id, plugin.package]))
  return new Map(configured.flatMap(plugin => {
    const name = packages.get(plugin.id)
    if (plugin.state !== 'verified' || name === undefined) return []
    const digest = pluginCandidateDigest(name, plugin.manifest)
    return [[plugin.id, { digest, permissions: [...plugin.manifest.permissions].sort() }] as const]
  }))
}

function priorApprovals(previous: Existing | undefined, installed: Installation) {
  return previous?.packageName === installed.package && previous.trust === installed.trust ? previous : undefined
}

function lacksApproval(candidate: Candidate, baseline: readonly string[], approval?: string | null) {
  return candidate.digest !== approval && candidate.permissions.some(permission => !baseline.includes(permission))
}

async function listInventory(tx: SqlExecutor, lock: boolean) {
  const rows = await tx.query(`SELECT plugin_id AS id, package_name AS "packageName", trust, candidate_digest AS candidate,
    permission_approval_digest AS approval, approved_permissions AS "approvedPermissions"
    FROM core.plugin_installations ORDER BY plugin_id ${lock ? 'FOR UPDATE' : ''}`)
  return new Map(inventory.parse(rows).map(row => [row.id, row]))
}

export function restrictPluginStartup(plan: PluginStartupPlan, denied: ReadonlySet<string>): PluginStartupPlan {
  const blocked = new Map([...denied].map(id => [id, new WfError(pending, 'The plugin requires permission approval')]))
  let previous: number
  do {
    previous = blocked.size
    for (const { manifest } of plan.installations) {
      if (!blocked.has(manifest.id) && Object.keys(manifest.dependsOn).some(id => blocked.has(id))) {
        blocked.set(manifest.id, new WfError('plugin.dependency_disabled', 'A plugin dependency requires permission approval'))
      }
    }
  } while (blocked.size !== previous)
  return {
    installations: plan.installations.filter(({ manifest }) => !blocked.has(manifest.id)),
    failures: [...plan.failures, ...[...blocked].map(([id, error]) => ({ id, error }))],
  }
}

export class PluginInstallations {
  constructor(private readonly db: Pick<DatabasePools, 'withPlatform'>) {}

  synchronize(installed: readonly Installation[], discoveries: readonly PluginDiscovery[], plan: PluginStartupPlan) {
    const byId = candidates(installed, discoveries)
    const manifests = new Map(discoveries.filter((plugin): plugin is Verified => plugin.state === 'verified').map(plugin => [plugin.id, plugin.manifest]))
    const eligible = new Set(plan.installations.map(({ manifest }) => manifest.id))
    return this.db.withPlatform('plugins', async tx => {
      await tx.query('SELECT pg_catalog.pg_advisory_xact_lock($1::integer, 1)', [mutex])
      const previousRows = await listInventory(tx, true)
      const records = installed.map(plugin => {
        const candidate = byId.get(plugin.id)
        const previous = previousRows.get(plugin.id)
        const same = priorApprovals(previous, plugin)
        const baseline = previous === undefined && eligible.has(plugin.id) ? candidate?.permissions ?? [] : same?.approvedPermissions ?? []
        const approval = same && same.approval === candidate?.digest ? same.approval : null
        return { plugin, candidate, baseline, approval,
          denied: eligible.has(plugin.id) && candidate !== undefined && lacksApproval(candidate, baseline, approval) }
      })
      const admitted = restrictPluginStartup(plan, new Set(records.filter(record => record.denied).map(record => record.plugin.id)))
      const failures = new Map(admitted.failures.map(({ id, error }) => [id, error]))
      for (const { plugin, candidate, baseline, approval } of records) {
        const failure = failures.get(plugin.id)
        const code = failure instanceof WfError ? failure.code : undefined
        const disabled = code === pending || code === 'plugin.dependency_disabled' || code === 'plugin.permissions_unapproved'
        const status = failure && !disabled ? 'failed' : 'disabled'
        const error = disabled ? code : failure ? 'plugin.verification_failed' : 'plugin.start_pending'
        await tx.query(`
          INSERT INTO core.plugin_installations AS previous
            (plugin_id, version, trust, manifest, status, error, package_name, approved_permissions, candidate_digest, permission_approval_digest)
          VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10)
          ON CONFLICT (plugin_id) DO UPDATE SET version = EXCLUDED.version, trust = EXCLUDED.trust, manifest = EXCLUDED.manifest,
            status = CASE WHEN EXCLUDED.error = 'plugin.start_pending' AND previous.status = 'installed'
              AND previous.candidate_digest = EXCLUDED.candidate_digest THEN previous.status ELSE EXCLUDED.status END,
            error = CASE WHEN EXCLUDED.error = 'plugin.start_pending' AND previous.status = 'installed'
              AND previous.candidate_digest = EXCLUDED.candidate_digest THEN previous.error ELSE EXCLUDED.error END,
            package_name = EXCLUDED.package_name, approved_permissions = EXCLUDED.approved_permissions,
            candidate_digest = EXCLUDED.candidate_digest, permission_approval_digest = EXCLUDED.permission_approval_digest
        `, [plugin.id, plugin.version, plugin.trust, manifests.get(plugin.id) ?? {}, status, error ?? null, plugin.package, baseline,
          candidate?.digest ?? null, approval])
      }
      await tx.query(`UPDATE core.plugin_installations SET status = 'disabled', error = 'plugin.not_configured',
        candidate_digest = NULL, permission_approval_digest = NULL WHERE NOT (plugin_id = ANY($1::text[])) AND error IS DISTINCT FROM 'plugin.not_configured'`,
      [installed.map(plugin => plugin.id)])
      return { plan: admitted, byId }
    })
  }

  async checkReload(installed: readonly Installation[], discoveries: readonly PluginDiscovery[], plan: PluginStartupPlan) {
    const byId = candidates(installed, discoveries)
    const existing = await this.db.withPlatform('plugins', tx => listInventory(tx, false))
    const eligible = new Set(plan.installations.map(({ manifest }) => manifest.id))
    const denied = installed.flatMap(plugin => {
      const previous = priorApprovals(existing.get(plugin.id), plugin)
      const candidate = byId.get(plugin.id)
      return eligible.has(plugin.id) && candidate && (!previous || lacksApproval(candidate, previous.approvedPermissions)) ? [plugin.id] : []
    })
    return restrictPluginStartup(plan, new Set(denied))
  }

  recordStartup(plan: PluginStartupPlan, byId: ReadonlyMap<string, Candidate>, status: (id: string) => PluginStatus | undefined) {
    return this.db.withPlatform('plugins', async tx => {
      await tx.query('SELECT pg_catalog.pg_advisory_xact_lock($1::integer, 1)', [mutex])
      for (const { manifest: { id } } of plan.installations) {
        const candidate = byId.get(id)
        if (!candidate) continue
        const ready = status(id)?.state === 'ready'
        await tx.query(`UPDATE core.plugin_installations SET status = $3, error = $4,
          approved_permissions = CASE WHEN $3 = 'installed' THEN $5 ELSE approved_permissions END,
          permission_approval_digest = CASE WHEN $3 = 'installed' THEN NULL ELSE permission_approval_digest END
          WHERE plugin_id = $1 AND candidate_digest = $2`,
        [id, candidate.digest, ready ? 'installed' : 'failed', ready ? null : 'plugin.start_failed', candidate.permissions])
      }
    })
  }

  list(after: string | null, limit?: number) {
    return this.db.withPlatform('plugins', tx => tx.query(`
      SELECT plugin_id AS id, package_name AS "packageName", version, trust, status, error,
        candidate_digest AS candidate, approved_permissions AS "approvedPermissions",
        COALESCE(manifest->'permissions', '[]'::jsonb) AS "requestedPermissions",
        COALESCE(manifest->'displayName', '{}'::jsonb) AS "displayName", COALESCE(manifest->'description', '{}'::jsonb) AS description
      FROM core.plugin_installations WHERE ($1::text IS NULL OR plugin_id > $1) ORDER BY plugin_id LIMIT $2
    `, [after, limit ?? null]))
  }

  approve(id: string, candidate: string, onApproval: (tx: SqlExecutor, version: string) => Promise<void>) {
    return this.db.withPlatform('plugins', async tx => {
      const [row] = await tx.query(`SELECT version, candidate_digest, status, error FROM core.plugin_installations WHERE plugin_id = $1 FOR UPDATE`, [id])
      if (!row) throw new WfError('plugin.not_found', 'The plugin installation was not found')
      if (row.candidate_digest !== candidate) throw new WfError('conflict.stale', 'The plugin candidate has changed')
      if (row.status !== 'disabled' || row.error !== pending) throw new WfError('conflict.plugin_not_pending', 'The plugin has no pending permissions')
      await tx.query(`UPDATE core.plugin_installations SET permission_approval_digest = $2, error = 'plugin.restart_required' WHERE plugin_id = $1`, [id, candidate])
      await onApproval(tx, v.string().parse(row.version))
    })
  }
}
