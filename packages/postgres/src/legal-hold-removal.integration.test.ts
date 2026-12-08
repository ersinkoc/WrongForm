import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFormRoutes, createHttpApp, createSessionAuthenticator, createSubmissionDetailRoute, createSubmissionRemovalRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('blocks and audits manual removal covered by a form or response hold', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createFormRoutes(kernel), createSubmissionDetailRoute(kernel), createSubmissionRemovalRoute(kernel)],
      })
      await pool.query("UPDATE core.roles SET permissions = permissions || ARRAY['forms:delete','submissions:read','submissions:delete'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const [manager] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
      const actor = typeof manager?.id === 'string' ? manager.id : expect.unreachable('Expected a manager')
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
      expect(await pool.query(`
        SELECT subject_id, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'legal_hold.removal_blocked' ORDER BY seq
      `, [tenantId])).toEqual([formId, protectedResponse, formId, protectedResponse].map(subject_id => ({
        subject_id, data: { operation: 'manual_removal' },
      })))
    } finally { await kernel.stop() }
  })
})
