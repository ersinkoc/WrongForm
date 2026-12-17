import { expect, test, vi } from 'vitest'
import { newId } from '../ids.js'
import type { DatabaseDriver, DatabasePool, DatabasePools, SqlExecutor } from './pools.js'
import { activateTenantDatabaseTarget, copyTenantArchives, copyTenantCreationRequests, copyTenantDigitization, copyTenantEvents, copyTenantPluginStorage, copyTenantRecipientState, inspectTenantDatabaseTarget, preflightTenantDatabaseMove, reserveTenantDatabaseTarget, verifyTenantDatabaseCopy } from './routing.js'

const tenantId = newId('tnt')

function connection(database: string) {
  return {
    installationUrl: `postgres://installer@localhost/${database}`,
    url: `postgres://wrongform_app@localhost/${database}`,
    platformUrl: `postgres://wrongform_platform@localhost/${database}`,
    poolSize: 1,
  }
}

const coreMigration = { owner: 'core', name: '0166_dedicated_database_owner.sql', checksum: 'a'.repeat(64) }
const pluginMigration = { owner: 'antiabuse', name: 'kernel:kv-v1', checksum: 'b'.repeat(64) }

function fixture(row: { db_target: unknown } | null = { db_target: 'dedicated:tenant-a' }, prepared = false,
  ledgers = { primary: [coreMigration, pluginMigration], dedicated: [pluginMigration, coreMigration] }, pluginStorage: boolean | 'analytics' = false) {
  let targetStatus: string | undefined
  let locked: string | undefined
  let owner: { tenant_id: unknown; target_ref: unknown } | undefined
  const statements: { database: string; statement: string }[] = []
  function transaction(database: string): SqlExecutor {
    return { async query(statement, parameters) {
      statements.push({ database, statement })
      if (statement.includes('SELECT db_target')) return row ? [row] : []
      if (statement.includes('SELECT t.status FROM core.tenants')) return targetStatus ? [{ status: targetStatus }] : []
      if (statement.includes("UPDATE core.tenants SET status = 'active'")) targetStatus = 'active'
      if (statement.includes('UPDATE core.tenants SET db_target') && row) row.db_target = parameters?.[1]
      if (statement.includes('to_regclass')) return [{ present: prepared }]
      if (statement.includes('INSERT INTO core.dedicated_database_owner')) {
        owner ??= { tenant_id: parameters?.[0], target_ref: parameters?.[1] }
      }
      if (statement.includes('SELECT tenant_id, target_ref')) return owner ? [owner] : []
      if (statement.includes('FROM core.schema_migrations')) return database === 'primary' ? ledgers.primary : ledgers.dedicated
      if (statement.includes('FROM pg_catalog.pg_class AS relation')) {
        if (pluginStorage === 'analytics') {
          return ['events', 'rollup_state', 'rollup_days', 'daily_form', 'daily_page', 'daily_field', 'dashboards']
            .map(name => ({ schema: 'plugin_analytics', name, tenantPolicy: true, foreignKeys: [] }))
        }
        if (pluginStorage) return [{ schema: 'plugin_antiabuse', name: 'kv', tenantPolicy: true, foreignKeys: [] }]
        return [{ schema: 'core', name: 'forms', tenantPolicy: true, foreignKeys: [] }]
      }
      if (statement.includes('AS foreign')) return [{ foreign: false }]
      if (statement.includes('AS readable')) return [{ readable: true }]
      if (statement.includes('AS unknown')) return [{ unknown: false }]
      if (statement.includes('AS "lastKey"')) return [{ payload: '[]', lastKey: null, size: 0 }]
      if (statement.includes('SELECT count(*)::text')) return [{ count: '0' }]
      if (statement.includes('pg_try_advisory_xact_lock')) return [{ matches: locked === database }]
      if (statement.includes('pg_advisory_xact_lock')) locked = database
      if (statement.includes('FROM pg_catalog.pg_attribute')) return [{ name: 'id', type: 'text', generated: '', identity: '' }]
      if (statement.includes(' AS mismatch')) return [{ mismatch: false }]
      if (statement.includes(' AS matches')) return [{ matches: true }]
      return []
    } }
  }
  const primary: DatabasePools = {
    withTenant: async (_id, run) => run(transaction('primary')),
    withPlatform: async (_operation, run) => run(transaction('primary')),
    async close() {},
  }
  const closed: string[] = []
  const driver = vi.fn<DatabaseDriver>(({ url }) => {
    const target = new URL(url)
    const database = target.pathname.slice(1)
    const role = target.username
    const pool: DatabasePool = {
      async query() { return [{ role_name: role, login_role: role, database_name: database, bypass: role === 'wrongform_platform',
        superuser: false, inherits: false, creates_roles: false, creates_databases: false, replication: false, can_login: true,
        has_membership: false }] },
      transaction: async run => run(transaction(database)),
      async close() { closed.push(role) },
    }
    return pool
  })
  return { primary, driver, closed, statements, setTargetStatus: (value: string) => { targetStatus = value } }
}

test('validates the tenant and its stored target before opening any dedicated pools', async () => {
  const { primary, driver } = fixture({ db_target: 'shared' })
  await expect(inspectTenantDatabaseTarget(primary, '', undefined, driver)).rejects.toMatchObject({ code: 'validation.tenant_id' })
  await expect(inspectTenantDatabaseTarget(primary, tenantId, undefined, driver)).resolves.toEqual({ tenantId, target: 'shared' })
  expect(driver).not.toHaveBeenCalled()
  const absent = fixture(null)
  await expect(inspectTenantDatabaseTarget(absent.primary, tenantId, undefined, absent.driver))
    .rejects.toMatchObject({ code: 'tenant.not_found' })
  const missing = fixture({ db_target: 'dedicated:Tenant-A' })
  await expect(inspectTenantDatabaseTarget(missing.primary, tenantId, undefined, missing.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_invalid' })
  const unconfigured = fixture()
  await expect(inspectTenantDatabaseTarget(unconfigured.primary, tenantId, {}, unconfigured.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_unconfigured' })
})

test('checks matching connections to a separate database and closes every pool', async () => {
  const { primary, driver, closed } = fixture()
  await expect(inspectTenantDatabaseTarget(primary, tenantId, { 'tenant-a': connection('dedicated') }, driver))
    .resolves.toEqual({ tenantId, target: 'dedicated', reference: 'tenant-a' })
  expect(closed.toSorted()).toEqual(['installer', 'wrongform_app', 'wrongform_platform'])
})

test('closes the destination pools when the reference points to the primary database or a mismatched installer', async () => {
  const shared = fixture()
  await expect(inspectTenantDatabaseTarget(shared.primary, tenantId, { 'tenant-a': connection('primary') }, shared.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_shared' })
  expect(shared.closed).toHaveLength(3)
  const mismatched = fixture()
  await expect(inspectTenantDatabaseTarget(mismatched.primary, tenantId, {
    'tenant-a': { ...connection('dedicated'), installationUrl: connection('primary').installationUrl },
  }, mismatched.driver)).rejects.toMatchObject({ code: 'db.database_mismatch' })
  expect(mismatched.closed).toHaveLength(3)
})

test('requires a prepared target and an eligible canonical tenant before reserving it', async () => {
  const targets = { 'tenant-a': connection('dedicated') }
  const unprepared = fixture({ db_target: 'shared' })
  await expect(reserveTenantDatabaseTarget(unprepared.primary, '', 'tenant-a', targets, unprepared.driver))
    .rejects.toMatchObject({ code: 'validation.tenant_id' })
  expect(unprepared.driver).not.toHaveBeenCalled()
  await expect(reserveTenantDatabaseTarget(unprepared.primary, tenantId, 'tenant-a', targets, unprepared.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_unprepared' })
  const missing = fixture(null, true)
  await expect(reserveTenantDatabaseTarget(missing.primary, tenantId, 'tenant-a', targets, missing.driver))
    .rejects.toMatchObject({ code: 'tenant.not_found' })
  const assigned = fixture({ db_target: 'dedicated:elsewhere' }, true)
  await expect(reserveTenantDatabaseTarget(assigned.primary, tenantId, 'tenant-a', targets, assigned.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_conflict' })
})

test('allows an identical reservation and rejects different owners or aliases on the physical database', async () => {
  const targets = { 'tenant-a': connection('dedicated'), 'tenant-b': connection('dedicated') }
  const record = { db_target: 'shared' }
  const { primary, driver } = fixture(record, true)
  const reserve = (id: string, reference: string) => reserveTenantDatabaseTarget(primary, id, reference, targets, driver)
  const expected = { tenantId, reference: 'tenant-a' }
  await expect(reserve(tenantId, 'tenant-a')).resolves.toEqual(expected)
  expect(record.db_target).toBe('shared')
  record.db_target = 'dedicated:tenant-a'
  await expect(reserve(tenantId, 'tenant-a')).resolves.toEqual(expected)
  await expect(inspectTenantDatabaseTarget(primary, tenantId, targets, driver))
    .resolves.toEqual({ ...expected, target: 'dedicated' })
  await expect(inspectTenantDatabaseTarget(primary, newId('tnt'), targets, driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_conflict' })
  record.db_target = 'shared'
  await expect(reserve(newId('tnt'), 'tenant-a')).rejects.toMatchObject({ code: 'db.tenant_target_conflict' })
  await expect(reserve(tenantId, 'tenant-b')).rejects.toMatchObject({ code: 'db.tenant_target_conflict' })
})

test('requires a shared tenant and an exact destination reservation before comparing migration ledgers', async () => {
  const targets = { 'tenant-a': connection('dedicated') }
  const missing = fixture(null, true)
  await expect(preflightTenantDatabaseMove(missing.primary, tenantId, 'tenant-a', targets, missing.driver))
    .rejects.toMatchObject({ code: 'tenant.not_found' })
  expect(missing.driver).not.toHaveBeenCalled()
  const record = { db_target: 'dedicated:tenant-a' }
  const { primary, driver } = fixture(record, true)
  const preflight = (id: string) => preflightTenantDatabaseMove(primary, id, 'tenant-a', targets, driver)
  await expect(preflight('')).rejects.toMatchObject({ code: 'validation.tenant_id' })
  await expect(preflight(tenantId)).rejects.toMatchObject({ code: 'db.tenant_target_conflict' })
  record.db_target = 'shared'
  await expect(preflight(tenantId)).rejects.toMatchObject({ code: 'db.tenant_target_unreserved' })
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  await expect(preflight(newId('tnt'))).rejects.toMatchObject({ code: 'db.tenant_target_conflict' })
  await expect(preflight(tenantId)).resolves.toEqual({ tenantId, reference: 'tenant-a', migrations: 2 })
  const inventory = [{ schema: 'core', name: 'forms', scope: 'tenant', foreignKeys: [] }]
  await expect(preflightTenantDatabaseMove(primary, tenantId, 'tenant-a', targets, driver, { inventory: true }))
    .resolves.toEqual({ tenantId, reference: 'tenant-a', migrations: 2, inventory: { source: inventory, target: inventory } })
  expect(record.db_target).toBe('shared')
  const unprepared = fixture({ db_target: 'shared' })
  await expect(preflightTenantDatabaseMove(unprepared.primary, tenantId, 'tenant-a', targets, unprepared.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_unprepared' })
})

test.each([
  { reason: 'missing', entries: [coreMigration] },
  { reason: 'different', entries: [coreMigration, { ...pluginMigration, checksum: 'c'.repeat(64) }] },
  { reason: 'extra', entries: [coreMigration, pluginMigration, { ...pluginMigration, name: '0002_extra.sql' }] },
])('rejects a $reason migration despite a valid reservation', async ({ entries }) => {
  const targets = { 'tenant-a': connection('dedicated') }
  const { primary, driver } = fixture({ db_target: 'shared' }, true, {
    primary: [coreMigration, pluginMigration], dedicated: entries,
  })
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  await expect(preflightTenantDatabaseMove(primary, tenantId, 'tenant-a', targets, driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_migrations_mismatch' })
})

test('only copies reserved plugin storage tables that are present in both verified catalogs', async () => {
  const targets = { 'tenant-a': connection('dedicated') }
  const shared = { db_target: 'shared' }
  const missing = fixture(shared, true)
  await expect(copyTenantPluginStorage(missing.primary, '', 'tenant-a', targets, missing.driver))
    .rejects.toMatchObject({ code: 'validation.tenant_id' })
  const mismatched: DatabasePools = { ...missing.primary, withTenant: async (_id, run) =>
    run({ query: async () => [{ matches: false }] }) }
  await expect(copyTenantPluginStorage(mismatched, tenantId, 'tenant-a', targets, missing.driver))
    .rejects.toMatchObject({ code: 'db.database_mismatch' })
  await expect(copyTenantPluginStorage(missing.primary, tenantId, 'tenant-a', targets, missing.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_unreserved' })
  await reserveTenantDatabaseTarget(missing.primary, tenantId, 'tenant-a', targets, missing.driver)
  await expect(copyTenantPluginStorage(missing.primary, tenantId, 'tenant-a', targets, missing.driver))
    .rejects.toMatchObject({ code: 'db.tenant_move_inventory_mismatch' })
  const { primary, driver } = fixture(shared, true, undefined, true)
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  await expect(copyTenantPluginStorage(primary, tenantId, 'tenant-a', targets, driver))
    .resolves.toEqual({ tenantId, reference: 'tenant-a', plugins: { antiabuse: 0 } })
})

test('copies digitization through the reservation and reports both scoped tables', async () => {
  const targets = { 'tenant-a': connection('dedicated') }
  const { primary, driver } = fixture({ db_target: 'shared' }, true)
  await expect(copyTenantDigitization(primary, tenantId, 'tenant-a', targets, driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_unreserved' })
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  await expect(copyTenantDigitization(primary, tenantId, 'tenant-a', targets, driver)).resolves.toEqual({
    tenantId, reference: 'tenant-a', tables: { ai_digitize_jobs: 0, ai_digitize_image_pages: 0 },
  })
})

test.each([
  { copy: copyTenantCreationRequests, tables: { tenant_creation_requests: 0 } },
  { copy: copyTenantRecipientState, tables: { tenant_user_references: 0, ai_threads: 0, notifications: 0, workflow_email_digests: 0, workflow_email_digest_items: 0 } },
  { copy: copyTenantArchives, tables: { document_templates: 0, document_template_versions: 0, document_bulk_jobs: 0, document_render_jobs: 0,
    documents: 0, export_schedules: 0, exports: 0, gdpr_requests: 0, gdpr_erase_targets: 0 } },
])('copies $copy.name through the reservation and reports every scoped table', async ({ copy, tables }) => {
  const targets = { 'tenant-a': connection('dedicated') }
  const { primary, driver } = fixture({ db_target: 'shared' }, true)
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  await expect(copy(primary, tenantId, 'tenant-a', targets, driver)).resolves.toEqual({ tenantId, reference: 'tenant-a', tables })
})

test('verifies a reserved copy using read-only snapshots and reports no row contents', async () => {
  const targets = { 'tenant-a': connection('dedicated') }
  const { primary, driver, statements } = fixture({ db_target: 'shared' }, true)
  await expect(verifyTenantDatabaseCopy(primary, '', 'tenant-a', targets, driver)).rejects.toMatchObject({ code: 'validation.tenant_id' })
  await expect(verifyTenantDatabaseCopy(primary, tenantId, 'tenant-a', targets, driver)).rejects.toMatchObject({ code: 'db.tenant_target_unreserved' })
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  statements.length = 0
  await expect(verifyTenantDatabaseCopy(primary, tenantId, 'tenant-a', targets, driver)).resolves.toEqual({
    tenantId, reference: 'tenant-a', tables: { 'core.forms': 0 },
  })
  expect(statements.filter(({ statement }) => statement.startsWith('SET TRANSACTION'))).toEqual([
    { database: 'primary', statement: 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY' },
    { database: 'dedicated', statement: 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY' },
  ])
  expect(statements.some(({ statement }) => /^(?:INSERT|UPDATE|DELETE)/u.test(statement))).toBe(false)
})

test('activates the staged target before assigning the tenant and safely replays an active assignment', async () => {
  const targets = { 'tenant-a': connection('dedicated') }
  const metadata = { db_target: 'shared' }
  const { primary, driver, statements, setTargetStatus } = fixture(metadata, true)
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  setTargetStatus('suspended')
  const activate = () => activateTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  await expect(activate()).resolves.toEqual({ tenantId, reference: 'tenant-a', changed: true })
  await expect(activate()).resolves.toEqual({ tenantId, reference: 'tenant-a', changed: false })
  expect(statements.filter(({ statement }) => statement.includes('UPDATE core.tenants SET') ||
    statement.includes('core.write_audit_record')).map(({ database }) => database)).toEqual(['dedicated', 'primary', 'primary'])
  setTargetStatus('suspended')
  await expect(activate()).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
})

test('keeps canonical placement when the activation target does not match the reserved staged data', async () => {
  const targets = { 'tenant-a': connection('dedicated') }
  const metadata = { db_target: 'shared' }
  const { primary, driver, setTargetStatus, statements } = fixture(metadata, true)
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  setTargetStatus('archived')
  await expect(activateTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver))
    .rejects.toMatchObject({ code: 'db.tenant_move_target_data_conflict' })
  expect(metadata.db_target).toBe('shared')
  expect(statements.some(({ statement }) => statement.includes('core.write_audit_record'))).toBe(false)
})

test('rejects invalid activation requests and canonical sources before changing either database', async () => {
  const targets = { 'tenant-a': connection('dedicated') }
  const missing = fixture(null, true)
  await expect(activateTenantDatabaseTarget(missing.primary, '', 'tenant-a', targets, missing.driver))
    .rejects.toMatchObject({ code: 'validation.tenant_id' })
  expect(missing.driver).not.toHaveBeenCalled()
  await expect(activateTenantDatabaseTarget(missing.primary, tenantId, 'tenant-a', targets, missing.driver))
    .rejects.toMatchObject({ code: 'tenant.not_found' })
  const elsewhere = fixture({ db_target: 'dedicated:elsewhere' }, true)
  await expect(activateTenantDatabaseTarget(elsewhere.primary, tenantId, 'tenant-a', targets, elsewhere.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_conflict' })
  const mismatched = { ...elsewhere.primary, withTenant: async <Result>(_id: string, run: (sql: SqlExecutor) => Promise<Result>) =>
    run({ query: async () => [{ matches: false }] }) }
  await expect(activateTenantDatabaseTarget(mismatched, tenantId, 'tenant-a', targets, elsewhere.driver))
    .rejects.toMatchObject({ code: 'db.database_mismatch' })
  expect([...missing.statements, ...elsewhere.statements].some(({ statement }) => statement.includes('UPDATE core.tenants SET'))).toBe(false)
})

test.each([false, 'analytics'] as const)('copies scoped analytics events when installed (%s)', async (analytics) => {
  const targets = { 'tenant-a': connection('dedicated') }
  const { primary, driver, statements } = fixture({ db_target: 'shared' }, true, undefined, analytics)
  await reserveTenantDatabaseTarget(primary, tenantId, 'tenant-a', targets, driver)
  await expect(copyTenantEvents(primary, tenantId, 'tenant-a', targets, driver)).resolves.toEqual({
    tenantId, reference: 'tenant-a', tables: {
      outbox: 0, event_deliveries: 0, event_consumptions: 0,
      ...(analytics && { 'plugin_analytics.events': 0, 'plugin_analytics.rollup_state': 0, 'plugin_analytics.rollup_days': 0,
        'plugin_analytics.daily_form': 0, 'plugin_analytics.daily_page': 0, 'plugin_analytics.daily_field': 0, 'plugin_analytics.dashboards': 0 }),
    },
  })
  const read = statements.find(({ database, statement }) => database === 'primary'
    && statement.includes('FROM plugin_analytics.events AS row'))
  if (analytics) expect(read?.statement).toContain('WHERE tenant_id = $1 ORDER BY occurred_at, id')
  else expect(read).toBeUndefined()
  expect(statements.some(({ database, statement }) => database === 'primary' &&
    statement.includes('FROM plugin_analytics.dashboards AS row WHERE tenant_id = $1 ORDER BY id'))).toBe(Boolean(analytics))
})
