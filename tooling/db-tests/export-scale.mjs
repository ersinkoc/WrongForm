import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import process from 'node:process'
import { pathToFileURL, URL } from 'node:url'

// Run from the production image root. Resolving the CLI link locates its packaged workspace dependencies.
const directory = process.cwd()
const cli = pathToFileURL(await realpath('node_modules/@wrongform/cli/dist/cli.js'))
const { createWrongformKernel, emptySchema, newId, readLockedPluginInstallations, runCoreMigrations } =
  await import(new URL('../../kernel/dist/index.js', cli))
const { createLocalStorage, renderResponseExport } = await import(new URL('../../server/dist/index.js', cli))
const { postgresDriver } = await import(new URL('../../postgres/dist/runtime.js', cli))
const plugins = (await readLockedPluginInstallations(directory)).filter(plugin => plugin.id === 'exports-core')
if (plugins.length !== 1) throw new Error('The production image must package exports-core')
const rows = 500_000
const limitBytes = 200_000_000

async function run(pool, root) {
  await runCoreMigrations(pool)
  const database = {
    withTenant(tenantId, callback, options) {
      return pool.transaction(async tx => {
        if (options?.snapshot) await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        await tx.query('SET LOCAL ROLE wrongform_app')
        await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
        return callback(tx)
      })
    },
    withPlatform(_operation, callback) {
      return pool.transaction(async tx => {
        await tx.query('SET LOCAL ROLE wrongform_platform')
        return callback(tx)
      })
    },
    async close() {},
  }
  const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins,
    corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} } })
  try {
    const tenantId = newId('tnt')
    const workspaceId = newId('ws')
    const formId = newId('frm')
    const versionId = newId('fv')
    const schema = emptySchema('en')
    const field = { id: newId('nd'), key: 'title', kind: 'field', type: 'fixture/text', typeVersion: 1,
      props: {}, layout: { span: 12 }, label: { en: 'Title' } }
    const form = { ...schema, pages: schema.pages.map(page => ({ ...page, children: [field.id] })), nodes: { [field.id]: field } }
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('scale','Scale fixture','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'export-scale','Scale','scale','active')", [tenantId])
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Scale fixture')", [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'Export scale','test','published',$4::jsonb,'fixture')`, [formId, tenantId, workspaceId, form])
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'fixture')`, [versionId, tenantId, formId, form])
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta)
      SELECT 'sub_' || lpad(i::text,26,'0'), $1, $2, $3, i, 'new', jsonb_build_object('title', 'Request ' || i), '{}'
      FROM generate_series(1,$4::int) i`, [tenantId, formId, versionId, rows])
    await pool.query('ANALYZE core.submissions')
    const storage = { name: 'local', driver: createLocalStorage(root) }
    const storageKey = `t/${tenantId}/2026/12/${newId('fil')}`
    const started = performance.now()
    const output = await renderResponseExport(database, kernel, storage, {
      tenantId, workspaceId, formId, versionId, format: 'xlsx', storageKey, latestNumber: rows, locale: 'en',
      query: { columns: ['number', 'status', 'createdAt', 'values.title'] }, signal: globalThis.AbortSignal.timeout(180_000),
    })
    const peakRssBytes = process.resourceUsage().maxRSS * 1024
    process.stdout.write(JSON.stringify({ rows: output.rowCount, bytes: output.size, peakRssBytes,
      elapsedMs: Math.round(performance.now() - started) }) + '\n')
    if (output.rowCount !== rows || output.processedCount !== rows) throw new Error('The workbook lost fixture rows')
    if (peakRssBytes >= limitBytes) throw new Error('The export process exceeded its 200 MB RSS limit')
  } finally { await kernel.stop() }
}

const base = new URL('postgres://wrongform:wrongform@127.0.0.1:5432/wrongform')
const name = `wf_export_scale_${randomUUID().replaceAll('-', '')}`
const bootstrap = postgresDriver({ url: base.href, max: 1 })
const root = await mkdtemp(join(tmpdir(), 'wrongform-export-scale-'))
try {
  await bootstrap.query(`CREATE DATABASE ${name}`)
  try {
    base.pathname = name
    const pool = postgresDriver({ url: base.href, max: 3 })
    try { await run(pool, root) } finally { await pool.close() }
  } finally { await bootstrap.query(`DROP DATABASE ${name}`) }
} finally { await Promise.all([bootstrap.close(), rm(root, { recursive: true, force: true })]) }
