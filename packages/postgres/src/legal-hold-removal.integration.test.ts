import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { createFormRoutes, createHttpApp, createSessionAuthenticator, createSubmissionDetailRoute, createSubmissionRemovalRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

function withPlacement(placement: string, run: (source: DatabasePool, content: DatabasePool) => Promise<void>) {
  return withTestDatabase(({ pool: source }) => placement === 'assigned'
    ? withTestDatabase(({ pool }) => run(source, pool))
    : run(source, source))
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'])('blocks and audits manual removal covered by a %s form or response hold', async placement => {
  await withPlacement(placement, async (source, pool) => {
    await runCoreMigrations(source)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
    const [manager] = await source.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
    const actor = typeof manager?.id === 'string' ? manager.id : expect.unreachable('Expected a manager')
    const [storedForm] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspace = typeof storedForm?.workspace_id === 'string' ? storedForm.workspace_id : expect.unreachable('Expected the workspace')
    if (source !== pool) {
      await runCoreMigrations(pool)
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned-removal','Assigned removal','{}')")
      await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned-removal','Assigned removal','assigned-removal','active')", [tenantId])
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4::jsonb,$5)`, [formId, tenantId, workspace, emptySchema('en'), actor])
    }
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const target = identityDatabase(pool)
      const router: Parameters<typeof createFormRoutes>[1] = source === pool ? undefined : {
        read: (tenantId, _, run) => target.withTenant(tenantId, run), write: (tenantId, _, run) => target.withTenant(tenantId, run),
      }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createFormRoutes(kernel, router), createSubmissionDetailRoute(kernel, undefined, router), createSubmissionRemovalRoute(kernel, router)],
      })
      await source.query("UPDATE core.roles SET permissions = permissions || ARRAY['forms:delete','submissions:read','submissions:delete'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const version = newId('fv')
      const protectedResponse = newId('sub')
      const unrelatedResponse = newId('sub')
      await pool.query(`
        INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'hold-fixture','{}',0,$5)
      `, [version, tenantId, formId, emptySchema('en'), actor])
      await pool.query(`
        INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
        VALUES ($1,$3,$4,$5,1,'{}','{"source":"web"}'), ($2,$3,$4,$5,2,'{}','{"source":"web"}')
      `, [protectedResponse, unrelatedResponse, tenantId, formId, version])
      const hold = async (type: 'submission' | 'form', target: string) => {
        const id = newId('lhd')
        await pool.query(`
          INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason) VALUES ($1,$2,$3,$4,$5,'Private case review')
        `, [id, tenantId, type, target, actor])
        return id
      }
      const release = (id: string) => pool.query(`UPDATE core.legal_holds SET released_at = clock_timestamp(), released_by = $3
        WHERE tenant_id = $1 AND id = $2`, [tenantId, id, actor])
      const url = (group: 'forms' | 'submissions', id: string) => `https://forms.example.test/api/v1/${group}/${id}`
      const read = (path: string) => app.fetch(new Request(path, { headers: { cookie } }))
      const remove = async (path: string) => {
        const fetched = await read(path)
        const etag = fetched.headers.get('etag')
        expect(etag, await fetched.clone().text()).toBeTruthy()
        return app.fetch(new Request(path, {
          method: 'DELETE', headers: { cookie, 'If-Match': etag ?? '', 'X-WF-CSRF': csrfToken },
        }))
      }
      const form = url('forms', formId)
      const protectedPath = url('submissions', protectedResponse)
      const otherPath = url('submissions', unrelatedResponse)
      const formHold = await hold('form', formId)
      for (const path of [form, protectedPath]) {
        const blocked = await remove(path)
        expect(blocked.status).toBe(409)
        expect(await blocked.json()).toMatchObject({ code: 'conflict.legal_hold' })
        expect((await read(path)).status).toBe(200)
      }
      await release(formHold)
      const submissionHold = await hold('submission', protectedResponse)
      expect((await remove(form)).status).toBe(409)
      expect((await remove(protectedPath)).status).toBe(409)
      expect((await remove(otherPath)).status).toBe(204)
      await release(submissionHold)
      expect((await remove(protectedPath)).status).toBe(204)
      expect((await remove(form)).status).toBe(204)
      expect(await source.query(`
        SELECT subject_id, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'legal_hold.removal_blocked' ORDER BY seq
      `, [tenantId])).toEqual([formId, protectedResponse, formId, protectedResponse].map(subject_id => ({
        subject_id, data: { operation: 'manual_removal' },
      })))
      if (source !== pool) {
        expect(await source.query('SELECT deleted_at FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])).toEqual([{ deleted_at: null }])
        expect(await pool.query('SELECT deleted_at FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])).toEqual([{ deleted_at: expect.any(Date) }])
        expect(await pool.query('SELECT type FROM core.outbox WHERE tenant_id = $1 ORDER BY type', [tenantId]))
          .toEqual([{ type: 'form.deleted' }, { type: 'submission.deleted' }, { type: 'submission.deleted' }])
      }
    } finally { await kernel.stop() }
  })
}, 25_000)
