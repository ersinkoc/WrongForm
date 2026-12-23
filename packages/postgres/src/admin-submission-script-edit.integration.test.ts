import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createAdminSubmissionScriptEdit, createHttpApp, createSessionAuthenticator, loadAdminSpa } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const original = 'export default () => "Original calculation"'
const replacement = 'export default () => "Different calculation"'
const validatorSource = 'export default ({ value }) => value !== "Rejected fixture value"'
const hash = (source: string) => createHash('sha256').update(source).digest('hex')

const testAdminEdit = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
testAdminEdit('authorizes only the original script of an editable response and keeps sources and values outside HTML', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 235)
    const { database, tenantId, roleId, formId, cookie } = await seedRealtimeForm(pool, masterKey)
    const version = newId('fv')
    const newer = newId('fv')
    const scripted = newId('sub')
    const ordinary = newId('sub')
    const script = newId('tsc')
    const other = newId('tnt')
    const grant = newId('wsg')
    const privateValue = 'fixture response should stay outside the document'
    const setPermissions = (permissions: readonly string[]) => pool.query(`UPDATE core.workspace_grants SET permissions = $3 WHERE tenant_id = $1 AND id = $2`,
      [tenantId, grant, permissions])
    await pool.query('UPDATE core.roles SET permissions = ARRAY[]::text[] WHERE tenant_id = $1 AND id = $2', [tenantId, roleId])
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      SELECT $3, tenant_id, workspace_id, 'role', $4, ARRAY['submissions:read'] FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, grant, roleId])
    await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
      SELECT $3, tenant_id, 'function', 'original', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, script])
    for (const [seq, source] of [[1, original], [2, replacement]] as const) {
      await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
        SELECT tenant_id, id, $3, $4, $5, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2`,
      [tenantId, script, seq, source, hash(source)])
    }
    await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, script])
    const blank = emptySchema('en')
    const oldSchema = { ...blank, pages: blank.pages.map(page => ({ ...page, title: { en: '{{ tenant.original() }}' } })) }
    const validator = newId('tsc')
    await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
      SELECT $3, tenant_id, 'validator', 'original', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, validator])
    await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
      SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2`,
    [tenantId, validator, validatorSource, hash(validatorSource)])
    const lock = {
      'tenant.original': { id: script, version: 1, sourceHash: hash(original) },
      'tenant/original': { id: validator, version: 1, sourceHash: hash(validatorSource) },
    }
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, script_lock, draft_rev, published_by)
      VALUES ($3,$1,$2,1,$4,'first','{}',$5,0,'test'), ($6,$1,$2,2,$7,'second','{}','{}',0,'test')`,
    [tenantId, formId, version, oldSchema, lock, newer, blank])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, newer])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
      VALUES ($3,$1,$2,$4,1,$5,'{}'), ($6,$1,$2,$7,2,'{}','{}')`, [tenantId, formId, scripted, version, { note: privateValue }, ordinary, newer])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-admin-edit-document-'))
    try {
      await writeFile(join(directory, 'index.html'), '<html><head><!-- wrongform:import-map --></head><body></body></html>')
      const scripts = createAdminSubmissionScriptEdit(kernel)
      const adminSpa = await loadAdminSpa(directory, { importMap: async () => ({ imports: {}, integrity: {} }), builtInPlugins: async () => [] })
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the organization authorizer')
      const authenticate = createSessionAuthenticator({ sessions, resolvePermissions })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate }, adminSpa: { ...adminSpa, canRunTenantScripts: scripts.canRun }, routes: [scripts.route],
      })
      const base = `/forms/${formId}/submissions`
      const read = (id = scripted, expected = version, extra: Record<string, string> = {}) => app.fetch(
        new Request('http://127.0.0.1/api/v1' + base + '/' + id + '/edit-functions?version=' + expected, { headers: { cookie, ...extra } }))
      const document = (pathname = base + '/' + scripted + '/edit', credentials: Record<string, string> = { cookie }) => app.fetch(
        new Request('http://127.0.0.1/admin' + pathname, { headers: { Accept: 'text/html', ...credentials } }))
      const csp = (result: Response) => result.headers.get('content-security-policy')
      expect((await read()).status).toBe(403)
      expect(csp(await document())).not.toContain('wasm-unsafe-eval')
      await setPermissions(['submissions:edit'])
      expect((await read()).status).toBe(403)
      await setPermissions(['submissions:read', 'submissions:edit'])
      expect(csp(await document(base))).not.toContain('wasm-unsafe-eval')
      expect(csp(await document(base + '/' + scripted + '/edit?organization=' + other))).not.toContain('wasm-unsafe-eval')
      expect(csp(await document(base + '/' + scripted + '/edit', {}))).not.toContain('wasm-unsafe-eval')
      const allowed = await document()
      expect(csp(allowed)).toContain("'wasm-unsafe-eval'")
      const html = await allowed.text()
      expect(html).toContain(`data-wf-editor-submission="${scripted}"`)
      expect(html).not.toContain(original)
      expect(html).not.toContain(validatorSource)
      expect(html).not.toContain(privateValue)
      expect((await read(scripted, newer)).status).toBe(409)
      expect((await read(newId('sub'), version)).status).toBe(404)
      expect((await read(scripted, version, { 'Sec-Fetch-Site': 'same-site' })).status).toBe(403)
      const locked = await read()
      expect(locked.headers.get('cache-control')).toBe('no-store')
      expect(await locked.json()).toEqual({ versionId: version, scripts: [{ name: 'original', source: original }],
        validatorScripts: [{ name: 'original', source: validatorSource }] })
      expect(csp(await document(base + '/' + ordinary + '/edit'))).not.toContain('wasm-unsafe-eval')
      expect(await (await read(ordinary, newer)).json()).toEqual({ versionId: newer, scripts: [] })
      await pool.query('UPDATE core.submissions SET encrypted_values = $3, key_version = 1 WHERE tenant_id = $1 AND id = $2',
        [tenantId, scripted, Buffer.from('synthetic encrypted bytes')])
      expect((await read()).status).toBe(403)
      expect(csp(await document())).not.toContain('wasm-unsafe-eval')
      await setPermissions(['submissions:read', 'submissions:edit', 'submissions:read_sensitive'])
      expect(csp(await document())).toContain("'wasm-unsafe-eval'")
      expect((await read()).status).toBe(200)
      expect(await pool.query("SELECT id FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.sensitive_read'", [tenantId])).toEqual([])
    } finally {
      await kernel.stop()
      await rm(directory, { recursive: true, force: true })
    }
  })
}, 25_000)
