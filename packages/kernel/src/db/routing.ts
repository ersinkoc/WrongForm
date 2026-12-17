import { randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import type { WrongformConfig } from '../config/schema.js'
import { WfError } from '../errors.js'
import { pluginDatabaseNames } from '../plugins/database-names.js'
import { appendAudit } from './audit.js'
import { createDatabasePools } from './pools.js'
import type { DatabaseDriver, DatabasePool, DatabasePools, SqlExecutor } from './pools.js'
import { copyArchiveState } from './tenant-move-archives.js'
import { copyCollaborationState } from './tenant-move-collaboration.js'
import { copyPluginStorageTable } from './tenant-move-copy.js'
import { copyCreationRequests } from './tenant-move-creation-requests.js'
import { copyDatasetContent } from './tenant-move-datasets.js'
import { copyDigitizationState } from './tenant-move-digitization.js'
import { copyEventState } from './tenant-move-events.js'
import { copyFileState } from './tenant-move-files.js'
import { copyWebhookState } from './tenant-move-webhooks.js'
import { copyFormContent } from './tenant-move-forms.js'
import { compareTenantMoveInventories, readTenantMoveInventory } from './tenant-move-inventory.js'
import type { TenantMoveRelation } from './tenant-move-inventory.js'
import { readTenantMoveActivationState } from './tenant-move-references.js'
import { copyRecipientState } from './tenant-move-recipients.js'
import { copyResponseContent } from './tenant-move-responses.js'
import { copyRetentionHistory } from './tenant-move-retention.js'
import { copyScriptContent } from './tenant-move-scripts.js'
import { copyTenantTable } from './tenant-move-rows.js'
import { verifyTenantMoveRows } from './tenant-move-verify.js'
import { copyWorkflowContent } from './tenant-move-workflows.js'
import { tenantIdSchema } from './tenant.js'

export const databaseTargetRefSchema = v.string().regex(/^[a-z][a-z0-9-]{0,62}$/u)
export const dedicatedPrefix = 'dedicated:'
const probeTenant = 'tnt_00000000000000000000000000'
const migrationLedgerSchema = v.array(v.strictObject({
  owner: v.string(), name: v.string(), checksum: v.string(),
}))

async function databaseIdentity<T>(locked: SqlExecutor, verify: (matches: (sql: SqlExecutor) => Promise<boolean>) => Promise<T>): Promise<T> {
  // Advisory transaction locks are scoped to a PostgreSQL database, independent of how each host was addressed.
  const key = randomBytes(8).readBigInt64BE()
  await locked.query('SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)', [key])
  return verify(async sql => {
    const [row] = await sql.query('SELECT NOT pg_catalog.pg_try_advisory_xact_lock($1::bigint) AS matches', [key])
    return row?.matches === true
  })
}

export async function verifyDatabaseTarget(installation: DatabasePool, runtime: DatabasePools): Promise<void> {
  await installation.transaction(tx => databaseIdentity(tx, async matches => {
    if (!await runtime.withPlatform('migrations', matches) || !await runtime.withTenant(probeTenant, matches)) {
      throw new WfError('db.database_mismatch', 'The installation, application and platform connections must use the same database')
    }
  }))
}

async function hasDedicatedDatabaseOwnerTable(sql: SqlExecutor) {
  const [record] = await sql.query("SELECT pg_catalog.to_regclass('core.dedicated_database_owner') IS NOT NULL AS present")
  return record?.present === true
}

export async function requireDedicatedDatabaseOwnerTable(sql: SqlExecutor) {
  if (!await hasDedicatedDatabaseOwnerTable(sql)) {
    throw new WfError('db.tenant_target_unprepared', 'The dedicated database migrations must be applied first')
  }
}

async function checkDedicatedDatabaseOwner(sql: SqlExecutor, tenantId: string, reference: string, options?: { readonly lock: true }) {
  const [owner] = await sql.query(`SELECT tenant_id, target_ref FROM core.dedicated_database_owner${options ? ' FOR UPDATE' : ''}`)
  if (owner && (owner.tenant_id !== tenantId || owner.target_ref !== reference)) {
    throw new WfError('db.tenant_target_conflict', 'The dedicated database is reserved for a different tenant or target')
  }
  return owner !== undefined
}

export async function requireDedicatedDatabaseOwner(sql: SqlExecutor, tenantId: string, reference: string, options?: { readonly lock: true }) {
  if (!await checkDedicatedDatabaseOwner(sql, tenantId, reference, options)) {
    throw new WfError('db.tenant_target_unreserved', 'The dedicated database must be reserved for this tenant')
  }
}

async function readMigrationLedger(sql: SqlExecutor) {
  return migrationLedgerSchema.parse(await sql.query(`SELECT owner, name, checksum FROM core.schema_migrations
    ORDER BY owner COLLATE "C", name COLLATE "C"`))
}

function compareMigrationLedgers(source: v.infer<typeof migrationLedgerSchema>, target: v.infer<typeof migrationLedgerSchema>) {
  const sourceMigrations = new Map(source.map(({ owner, name, checksum }) => [`${owner}/${name}`, checksum]))
  if (source.length !== target.length ||
      target.some(({ owner, name, checksum }) => sourceMigrations.get(`${owner}/${name}`) !== checksum)) {
    throw new WfError('db.tenant_target_migrations_mismatch', 'The source and target migration ledgers must match')
  }
}

async function requireSharedTenant(sql: SqlExecutor, tenantId: string, options?: { readonly lock: true }) {
  const [tenant] = await sql.query(
    `SELECT db_target FROM core.tenants WHERE id = $1 AND status <> 'deleted'${options ? ' FOR SHARE' : ''}`, [tenantId])
  if (!tenant) throw new WfError('tenant.not_found', 'The tenant was not found')
  if (tenant.db_target !== 'shared') {
    throw new WfError('db.tenant_target_conflict', 'Only a tenant on shared storage can be moved to a dedicated target')
  }
}

export async function inspectTenantDatabaseTarget(primary: DatabasePools, tenantId: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  const record = await primary.withPlatform('tenancy', async tx => {
    const [row] = await tx.query('SELECT db_target FROM core.tenants WHERE id = $1', [tenantId])
    return row
  })
  if (!record) throw new WfError('tenant.not_found', 'The tenant was not found')
  if (record.db_target === 'shared') return { tenantId, target: 'shared' } as const
  const target = record.db_target
  if (typeof target !== 'string' || !target.startsWith(dedicatedPrefix)) {
    throw new WfError('db.tenant_target_invalid', 'The tenant database target is invalid')
  }
  const reference = target.slice(dedicatedPrefix.length)
  return withDedicatedDatabaseTarget(primary, reference, targets, driver, async (_installation, database) => {
    await database.withPlatform('tenancy', async tx => {
      if (await hasDedicatedDatabaseOwnerTable(tx)) await checkDedicatedDatabaseOwner(tx, tenantId, reference)
    })
    return { tenantId, target: 'dedicated', reference } as const
  })
}

export async function reserveTenantDatabaseTarget(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  return withDedicatedDatabaseTarget(primary, reference, targets, driver, (_installation, database) =>
    primary.withPlatform('tenancy', async source => {
      const [tenant] = await source.query("SELECT db_target FROM core.tenants WHERE id = $1 AND status <> 'deleted' FOR SHARE", [tenantId])
      if (!tenant) throw new WfError('tenant.not_found', 'The tenant was not found')
      if (tenant.db_target !== 'shared' && tenant.db_target !== dedicatedPrefix + reference) {
        throw new WfError('db.tenant_target_conflict', 'The tenant is assigned to a different dedicated database target')
      }
      await database.withPlatform('tenancy', async target => {
        await target.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
        await requireDedicatedDatabaseOwnerTable(target)
        await target.query(`INSERT INTO core.dedicated_database_owner (tenant_id, target_ref)
          VALUES ($1, $2) ON CONFLICT (singleton) DO NOTHING`, [tenantId, reference])
        await requireDedicatedDatabaseOwner(target, tenantId, reference)
      })
      return { tenantId, reference }
    }))
}

export async function preflightTenantDatabaseMove(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver, options?: { readonly inventory: true }) {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  const source = await primary.withPlatform('tenancy', async sql => {
    await sql.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    await requireSharedTenant(sql, tenantId)
    return { ledger: await readMigrationLedger(sql), inventory: options && await readTenantMoveInventory(sql) }
  })
  return withDedicatedDatabaseTarget(primary, reference, targets, driver, async (_installation, database) => {
    const target = await database.withPlatform('tenancy', async sql => {
      await sql.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      await requireDedicatedDatabaseOwnerTable(sql)
      await requireDedicatedDatabaseOwner(sql, tenantId, reference)
      return { ledger: await readMigrationLedger(sql), inventory: options && await readTenantMoveInventory(sql) }
    })
    compareMigrationLedgers(source.ledger, target.ledger)
    const report = { tenantId, reference, migrations: source.ledger.length }
    if (source.inventory && target.inventory) {
      compareTenantMoveInventories(source.inventory, target.inventory)
      return { ...report, inventory: { source: source.inventory, target: target.inventory } }
    }
    return report
  })
}

interface TenantCopyContext {
  readonly source: SqlExecutor
  readonly targetAuthority: SqlExecutor
  readonly database: DatabasePools
  readonly ledger: v.infer<typeof migrationLedgerSchema>
  readonly inventory: readonly TenantMoveRelation[]
}

async function withTenantMoveCopy<T>(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver, copy: (context: TenantCopyContext) => Promise<T>) {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  return withDedicatedDatabaseTarget(primary, reference, targets, driver, (_installation, database) =>
    primary.withPlatform('tenancy', async sourceAuthority => {
      await databaseIdentity(sourceAuthority, async matches => {
        if (!await primary.withTenant(probeTenant, matches)) {
          throw new WfError('db.database_mismatch', 'The source platform and application connections must use the same database')
        }
      })
      await requireSharedTenant(sourceAuthority, tenantId, { lock: true })
      const sourceLedger = await readMigrationLedger(sourceAuthority)
      const sourceInventory = await readTenantMoveInventory(sourceAuthority)
      return database.withPlatform('tenancy', async targetAuthority => {
        await requireDedicatedDatabaseOwnerTable(targetAuthority)
        await requireDedicatedDatabaseOwner(targetAuthority, tenantId, reference, { lock: true })
        compareMigrationLedgers(sourceLedger, await readMigrationLedger(targetAuthority))
        compareTenantMoveInventories(sourceInventory, await readTenantMoveInventory(targetAuthority))
        return primary.withTenant(tenantId, source =>
          copy({ source, targetAuthority, database, ledger: sourceLedger, inventory: sourceInventory }), { snapshot: true })
      })
    }))
}

export async function copyTenantPluginStorage(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, ({ source, targetAuthority, database, ledger, inventory }) =>
    database.withTenant(tenantId, async target => {
      const owners = ledger.filter(({ owner, name }) => owner !== 'core' && name === 'kernel:kv-v1')
      const counts: [string, number][] = []
      for (const { owner } of owners) {
        const { schema } = pluginDatabaseNames(owner)
        if (!inventory.some(relation => relation.schema === schema && relation.name === 'kv' && relation.scope === 'tenant')) {
          throw new WfError('db.tenant_move_inventory_mismatch', 'A recorded plugin storage table is missing from the tenant move catalog')
        }
        counts.push([owner, await copyPluginStorageTable(source, target, targetAuthority, tenantId, owner)])
      }
      return { tenantId, reference, plugins: Object.fromEntries(counts) }
    }))
}

export async function copyTenantForms(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyFormContent(source, targetAuthority, tenantId) }))
}

export async function copyTenantResponses(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyResponseContent(source, targetAuthority, tenantId) }))
}

export async function copyTenantWorkflows(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyWorkflowContent(source, targetAuthority, tenantId) }))
}

export async function copyTenantEvents(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority, inventory }) => {
    const tables = await copyEventState(source, targetAuthority, tenantId)
    const analyticsTables = [
      ['events', ['occurred_at', 'id']],
      ['rollup_state', ['tenant_id']],
      ['rollup_days', ['day']],
      ['daily_form', ['day', 'form_id', 'form_version_id', 'locale', 'device']],
      ['daily_page', ['day', 'form_id', 'form_version_id', 'page_id']],
      ['daily_field', ['day', 'form_id', 'form_version_id', 'node_id']],
      ['dashboards', ['id']],
    ] as const
    if (inventory.some(({ schema, name }) => schema === 'plugin_analytics' && name === 'events')) {
      await targetAuthority.query('SELECT plugin_analytics.lock_tenant_copy()')
      for (const [name, keys] of analyticsTables) {
        tables[`plugin_analytics.${name}`] = await copyTenantTable(source, targetAuthority, tenantId, {
          schema: 'plugin_analytics', name, keys, targetLocked: true,
        })
      }
    }
    return { tenantId, reference, tables }
  })
}

export async function copyTenantWebhooks(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyWebhookState(source, targetAuthority, tenantId) }))
}

export async function copyTenantDatasets(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyDatasetContent(source, targetAuthority, tenantId) }))
}

export async function copyTenantScripts(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyScriptContent(source, targetAuthority, tenantId) }))
}

export async function copyTenantCollaboration(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyCollaborationState(source, targetAuthority, tenantId) }))
}

export async function copyTenantRetention(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyRetentionHistory(source, targetAuthority, tenantId) }))
}

export async function copyTenantFiles(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyFileState(source, targetAuthority, tenantId) }))
}

export async function copyTenantArchives(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyArchiveState(source, targetAuthority, tenantId) }))
}

export async function copyTenantDigitization(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyDigitizationState(source, targetAuthority, tenantId) }))
}

export async function copyTenantRecipientState(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyRecipientState(source, targetAuthority, tenantId) }))
}

export async function copyTenantCreationRequests(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  return withTenantMoveCopy(primary, tenantId, reference, targets, driver, async ({ source, targetAuthority }) =>
    ({ tenantId, reference, tables: await copyCreationRequests(source, targetAuthority, tenantId) }))
}

export async function verifyTenantDatabaseCopy(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  return withDedicatedDatabaseTarget(primary, reference, targets, driver, (_installation, database) =>
    primary.withPlatform('tenancy', async source => {
      await source.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      await requireSharedTenant(source, tenantId)
      const sourceLedger = await readMigrationLedger(source)
      const inventory = await readTenantMoveInventory(source)
      return database.withPlatform('tenancy', async target => {
        await target.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        await requireDedicatedDatabaseOwnerTable(target)
        await requireDedicatedDatabaseOwner(target, tenantId, reference)
        compareMigrationLedgers(sourceLedger, await readMigrationLedger(target))
        compareTenantMoveInventories(inventory, await readTenantMoveInventory(target))
        return { tenantId, reference, tables: await verifyTenantMoveRows(source, target, tenantId, inventory) }
      })
    }))
}

export async function activateTenantDatabaseTarget(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  const placement = dedicatedPrefix + reference
  return withDedicatedDatabaseTarget(primary, reference, targets, driver, (_installation, database) =>
    primary.withPlatform('tenancy', async source => {
      await source.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      await databaseIdentity(source, async matches => {
        if (!await primary.withTenant(probeTenant, matches)) {
          throw new WfError('db.database_mismatch', 'The source platform and application connections must use the same database')
        }
      })
      const [tenant] = await source.query("SELECT db_target FROM core.tenants WHERE id = $1 AND status = 'active' FOR UPDATE", [tenantId])
      if (!tenant) throw new WfError('tenant.not_found', 'The active organization was not found')
      if (tenant.db_target !== 'shared' && tenant.db_target !== placement) {
        throw new WfError('db.tenant_target_conflict', 'The organization is assigned to a different dedicated database target')
      }
      const changed = tenant.db_target === 'shared'
      await database.withPlatform('tenancy', async target => {
        await target.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        await requireDedicatedDatabaseOwnerTable(target)
        await requireDedicatedDatabaseOwner(target, tenantId, reference, { lock: true })
        const status = await readTenantMoveActivationState(target, tenantId)
        if (!changed) {
          if (status !== 'active') throw new WfError('db.tenant_target_unavailable', 'The assigned organization database is unavailable')
          return
        }
        compareMigrationLedgers(await readMigrationLedger(source), await readMigrationLedger(target))
        const inventory = await readTenantMoveInventory(source)
        compareTenantMoveInventories(inventory, await readTenantMoveInventory(target))
        await verifyTenantMoveRows(source, target, tenantId, inventory)
        if (status === 'suspended') await target.query("UPDATE core.tenants SET status = 'active' WHERE id = $1", [tenantId])
      })
      if (changed) {
        await source.query('UPDATE core.tenants SET db_target = $2, updated_at = clock_timestamp() WHERE id = $1', [tenantId, placement])
        await appendAudit(source, { tenantId, actor: { type: 'system', id: null }, action: 'tenant.database_assigned',
          subject: { type: 'tenant', id: tenantId }, data: { reference } })
      }
      return { tenantId, reference, changed }
    }))
}

export async function openDedicatedDatabaseTarget(primary: DatabasePools, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  if (!databaseTargetRefSchema.safeParse(reference).success) {
    throw new WfError('db.tenant_target_invalid', 'The tenant database target is invalid')
  }
  const connection = targets && Object.hasOwn(targets, reference) ? targets[reference] : undefined
  if (!connection) throw new WfError('db.tenant_target_unconfigured', 'The tenant database target is not configured')

  const { installationUrl, ...runtime } = connection
  const installation = driver({ url: installationUrl, max: 1 })
  let dedicated: DatabasePools | undefined
  try {
    const pools = await createDatabasePools(runtime, driver)
    dedicated = pools
    await verifyDatabaseTarget(installation, pools)
    await primary.withPlatform('tenancy', tx => databaseIdentity(tx, async matches => {
      if (await pools.withTenant(probeTenant, matches)) {
        throw new WfError('db.tenant_target_shared', 'The dedicated tenant target must use a different database')
      }
    }))
    return { installation, database: pools }
  } catch (error) {
    try { await dedicated?.close() } finally { await installation.close() }
    throw error
  }
}

export async function withDedicatedDatabaseTarget<T>(primary: DatabasePools, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver,
  run: (installation: DatabasePool, database: DatabasePools) => Promise<T>): Promise<T> {
  const { installation, database } = await openDedicatedDatabaseTarget(primary, reference, targets, driver)
  try { return await run(installation, database) } finally {
    try { await database.close() } finally { await installation.close() }
  }
}

export async function connectAssignedTenantDatabase(primary: DatabasePools, tenantId: string, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver): Promise<DatabasePools> {
  const { installation, database } = await openDedicatedDatabaseTarget(primary, reference, targets, driver)
  try {
    try {
      await database.withPlatform('tenancy', async sql => {
        await requireDedicatedDatabaseOwnerTable(sql)
        await requireDedicatedDatabaseOwner(sql, tenantId, reference)
        const [tenant] = await sql.query('SELECT id FROM core.tenants WHERE id = $1 AND status = \'active\'', [tenantId])
        if (!tenant) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
      })
    } finally { await installation.close() }
    return database
  } catch (error) {
    await database.close()
    throw error
  }
}
