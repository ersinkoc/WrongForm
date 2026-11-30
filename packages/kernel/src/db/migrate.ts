import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { findPackageJSON } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createKernel } from '@oxog/plugin'
import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import { pluginDatabaseNames } from '../plugins/database-names.js'
import { validatePluginMigrationCandidates } from '../plugins/installations.js'
import type { PluginManifest } from '../plugins/manifest.js'
import type { DatabasePool, SqlExecutor } from './pools.js'
import { scopedTransaction } from './tenant.js'

const MIGRATION_FILE = /^[0-9]{4}_[a-z][a-z0-9_-]*\.sql$/
const CORE_BASELINE = '0001_core.sql'
const LOCK_NAMESPACE = 0x57464d47
const ledgerPresence = v.strictObject({ present: v.boolean() })
const migrationIsolation = v.strictObject({ isolated: v.boolean() })
const ledgerEntries = v.array(v.strictObject({
  name: v.string(),
  checksum: v.string(),
}))

interface MigrationFile {
  readonly name: string
  readonly checksum: string
  readonly sql: string
}

export interface CoreMigrationResult {
  readonly applied: readonly string[]
  readonly skipped: readonly string[]
}

export interface PluginMigrationSource {
  readonly packageDirectory: string
  readonly manifest: Readonly<Pick<PluginManifest, 'id' | 'version' | 'dependsOn'>> & { readonly permissions?: readonly string[] }
}

export interface MigrationOptions {
  readonly coreDirectory?: string | URL
  readonly plugins?: readonly PluginMigrationSource[]
  readonly pluginCandidates?: ReadonlyMap<string, string>
}

export interface MigrationResult {
  readonly core: CoreMigrationResult
  readonly plugins: Readonly<Record<string, CoreMigrationResult>>
}

function installedMigrationDirectory(): string {
  const packageFile = findPackageJSON('@wrongform/kernel', import.meta.url)
  if (!packageFile) throw new WfError('db.migration_baseline_missing', 'The kernel migration directory is missing')
  return resolve(dirname(packageFile), 'migrations')
}

async function readMigrations(directory: string): Promise<readonly MigrationFile[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = entries.filter(entry => entry.name.endsWith('.sql'))
  for (const entry of files) {
    if (!entry.isFile() || !MIGRATION_FILE.test(entry.name)) {
      throw new WfError('db.migration_name_invalid', `Invalid migration file: ${entry.name}`)
    }
  }
  const names = files.map(file => file.name).sort()
  return Promise.all(names.map(async name => {
    const bytes = await readFile(resolve(directory, name))
    return {
      name,
      checksum: createHash('sha256').update(bytes).digest('hex'),
      sql: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    }
  }))
}

async function pluginMigrations(sources: readonly PluginMigrationSource[]) {
  const ordered: PluginMigrationSource[] = []
  const solver = createKernel()
  for (const source of sources) {
    const { id, version, dependsOn } = source.manifest
    pluginDatabaseNames(id)
    solver.use({
      name: id, version, dependencies: Object.keys(dependsOn),
      install() {},
      onInit() { ordered.push(source) },
    })
  }
  await solver.init()
  return Promise.all(ordered.map(async ({ manifest, packageDirectory }) => {
    const directory = resolve(packageDirectory, 'migrations')
    const entry = await lstat(directory).catch((error: unknown) => {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    })
    if (entry && !entry.isDirectory()) {
      throw new WfError('db.migration_directory_invalid', `Plugin ${manifest.id} migrations must be a package directory`)
    }
    return { owner: manifest.id, files: entry ? await readMigrations(directory) : [], kv: manifest.permissions?.includes('storage:own') ?? false }
  }))
}

async function pendingFiles(sql: SqlExecutor, owner: string, migrations: readonly MigrationFile[], ledgerExists: boolean) {
  const recorded = new Map<string, string>()
  if (ledgerExists) {
    const applied: readonly { readonly name: string; readonly checksum: string }[] = ledgerEntries.parse(
      await sql.query('SELECT name, checksum FROM core.schema_migrations WHERE owner = $1', [owner]),
    )
    for (const entry of applied) recorded.set(entry.name, entry.checksum)
  }
  const skipped: string[] = []
  const pending: MigrationFile[] = []
  for (const migration of migrations) {
    const checksum = recorded.get(migration.name)
    if (checksum === undefined) pending.push(migration)
    else if (checksum === migration.checksum) skipped.push(migration.name)
    else {
      throw new WfError('db.migration_checksum_mismatch', `Migration ${owner}/${migration.name} differs from its recorded checksum`)
    }
  }
  return { pending, skipped }
}

async function applyFiles(
  sql: SqlExecutor,
  owner: string,
  migrations: readonly MigrationFile[],
  delegatedFunction?: string,
): Promise<readonly string[]> {
  const applied: string[] = []
  for (const migration of migrations) {
    try {
      if (delegatedFunction) {
        await sql.query(`SELECT ${delegatedFunction}($1)`, [migration.sql])
        await sql.query('SET LOCAL search_path = pg_catalog, core, pg_temp')
      } else {
        await sql.query(migration.sql)
      }
      await sql.query('INSERT INTO core.schema_migrations (owner, name, checksum) VALUES ($1, $2, $3)', [
        owner, migration.name, migration.checksum,
      ])
    } catch (error) {
      throw new WfError('db.migration_failed', `Migration ${owner}/${migration.name} failed`, undefined, error)
    }
    applied.push(migration.name)
  }
  return applied
}

function pluginKvMigration(schema: string): MigrationFile {
  const table = `"${schema}".kv`
  const sql = `
    CREATE TABLE ${table} (
      tenant_id text NOT NULL, key text NOT NULL, value jsonb NOT NULL,
      expires_at timestamptz, PRIMARY KEY (tenant_id, key)
    );
    ALTER TABLE ${table} OWNER TO wrongform_platform;
    ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
    CREATE POLICY tenant_isolation ON ${table}
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    GRANT USAGE ON SCHEMA "${schema}" TO wrongform_app, wrongform_platform;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ${table} TO wrongform_app;
  `
  return { name: 'kernel:kv-v1', sql, checksum: createHash('sha256').update(sql).digest('hex') }
}

async function applyPluginFiles(sql: SqlExecutor, owner: string, files: readonly MigrationFile[], kv: boolean): Promise<CoreMigrationResult> {
  const { schema, migrationRole: role } = pluginDatabaseNames(owner)
  const managed = kv ? pluginKvMigration(schema) : undefined
  const { pending, skipped } = await pendingFiles(sql, owner, managed ? [managed, ...files] : files, true)
  if (!pending.length) return { applied: [], skipped }

  await sql.query(`
    DO $roles$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${role}') THEN
        CREATE ROLE "${role}" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
      END IF;
    END
    $roles$;
    CREATE SCHEMA IF NOT EXISTS "${schema}" AUTHORIZATION "${role}";
  `)
  const [check] = await sql.query(`
    SELECT EXISTS (
      SELECT FROM pg_catalog.pg_roles r
      JOIN pg_catalog.pg_namespace n ON n.nspowner = r.oid
      WHERE r.rolname = $1 AND n.nspname = $2
        AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole
          OR r.rolreplication OR r.rolinherit OR r.rolbypassrls)
        AND NOT has_database_privilege(r.oid, current_database(), 'CREATE')
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid)
        AND NOT EXISTS (
          SELECT FROM pg_catalog.pg_namespace other
          WHERE other.oid <> n.oid AND (
            has_schema_privilege(r.oid, other.oid, 'CREATE')
            OR ((other.nspname = 'core' OR left(other.nspname, 7) = 'plugin_')
              AND has_schema_privilege(r.oid, other.oid, 'USAGE'))
          )
        )
    ) AS isolated
  `, [role, schema])
  if (!migrationIsolation.parse(check).isolated) {
    throw new WfError('db.migration_role_unsafe', `Plugin ${owner} migration role is not isolated`)
  }

  const [first] = pending
  const hasManagedMigration = managed !== undefined && first === managed
  const managedApplied = hasManagedMigration ? await applyFiles(sql, owner, [managed]) : []
  const pluginPending = hasManagedMigration ? pending.slice(1) : pending
  if (pluginPending.length === 0) return { applied: managedApplied, skipped }

  const delegated = `"${schema}"."__wrongform_apply_migration"`
  await sql.query(`
    CREATE FUNCTION ${delegated}(source text)
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = "${schema}", pg_temp
    AS $migration$
    BEGIN
      EXECUTE source;
    END;
    $migration$;
    ALTER FUNCTION ${delegated}(text) OWNER TO "${role}";
    REVOKE ALL ON FUNCTION ${delegated}(text) FROM PUBLIC;
  `)
  const applied = await applyFiles(sql, owner, pluginPending, delegated)
  await sql.query(`DROP FUNCTION ${delegated}(text)`)
  return { applied: [...managedApplied, ...applied], skipped }
}

export async function runCoreMigrations(
  installationPool: DatabasePool,
  directory?: string | URL,
): Promise<CoreMigrationResult> {
  const result = await runMigrations(installationPool, directory === undefined ? {} : { coreDirectory: directory })
  return result.core
}

export async function runMigrations(installationPool: DatabasePool, options: MigrationOptions = {}): Promise<MigrationResult> {
  const directory = options.coreDirectory ?? installedMigrationDirectory()
  const [core, plugins] = await Promise.all([
    readMigrations(typeof directory === 'string' ? directory : fileURLToPath(directory)),
    pluginMigrations(options.plugins ?? []),
  ])
  if (core[0]?.name !== CORE_BASELINE) {
    throw new WfError('db.migration_baseline_missing', `Missing core baseline ${CORE_BASELINE}`)
  }
  return scopedTransaction(installationPool, async sql => {
    await sql.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
    await sql.query('SELECT pg_catalog.pg_advisory_xact_lock($1::integer, $2::integer)', [LOCK_NAMESPACE, 1])
    await sql.query('SET LOCAL search_path = pg_catalog, core, pg_temp')
    const [ledger] = await sql.query("SELECT to_regclass('core.schema_migrations') IS NOT NULL AS present")
    const { present } = ledgerPresence.parse(ledger)
    const { pending, skipped } = await pendingFiles(sql, 'core', core, present)
    const applied = await applyFiles(sql, 'core', pending)
    if (options.pluginCandidates) await validatePluginMigrationCandidates(sql, options.pluginCandidates)
    const results: [string, CoreMigrationResult][] = []
    for (const { owner, files, kv } of plugins) {
      results.push([owner, await applyPluginFiles(sql, owner, files, kv)])
    }
    return { core: { applied, skipped }, plugins: Object.fromEntries(results) }
  })
}
