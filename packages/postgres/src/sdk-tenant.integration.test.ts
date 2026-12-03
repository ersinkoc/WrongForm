import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createWrongformClient, paginate } from '@wrongform/sdk'
import { createFormRoutes, createHttpApp, createSubmissionBulkRoute, createSubmissionListRoute, createTenantApiKeyRoutes,
  createTenantAuthenticator, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses the SDK and a tenant API key over HTTP for forms, filters and submission updates', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 219)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const scopes = ['forms:read', 'submissions:read', 'submissions:edit']
    await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, [...scopes, 'apikeys:manage']])
    const secondForm = newId('frm')
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3, tenant_id, workspace_id, 'Other form', 'other-form', 'draft', draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, secondForm])
    const versionId = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const first = newId('sub')
    const second = newId('sub')
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta)
      VALUES ($1,$3,$4,$5,1,'{}','{}'),($2,$3,$4,$5,2,'{}','{}')`, [first, second, tenantId, formId, versionId])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization')
    const sessions = createIdentitySessions(database, { masterKey })
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
      routes: [...createFormRoutes(kernel), ...createTenantApiKeyRoutes({ kernel, secretKeys }), createSubmissionListRoute(kernel), createSubmissionBulkRoute(kernel)],
    })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    try {
      const baseUrl = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing API listener')}`
      const owner = createWrongformClient({ baseUrl, csrfToken: () => csrfToken, fetch(input, options) {
        const headers = new Headers(options?.headers)
        headers.set('Cookie', cookie)
        return fetch(input, { ...options, headers })
      } })
      const { token } = await owner.createApiKey({ name: 'SDK integration', scopes }, 'create-sdk-integration-key')
      const sdk = createWrongformClient({ baseUrl, apiKey: token })
      const formIds: string[] = []
      for await (const form of paginate(cursor => sdk.forms(cursor, undefined, { limit: 1 }))) formIds.push(form.id)
      expect(formIds.toSorted()).toEqual([formId, secondForm].toSorted())
      const pending = { filter: { field: 'status', op: 'eq', value: 'new' } as const, limit: 1 }
      const submissions: string[] = []
      for await (const item of paginate(cursor => sdk.submissions(formId, pending, cursor))) submissions.push(item.id)
      expect(submissions.toSorted()).toEqual([first, second].toSorted())
      await expect(sdk.updateSubmissions({ formId, ids: [first], action: 'setStatus', params: { status: 'in_review' } }))
        .resolves.toEqual({ matched: 1, updated: 1 })
      expect((await sdk.submissions(formId, pending)).items.map(item => item.id)).toEqual([second])
      await expect(sdk.updateSubmissions({ formId, ids: [first], action: 'setStatus', params: { status: 'invalid' } }))
        .rejects.toMatchObject({ status: 422, code: expect.stringMatching(/^validation\./u), requestId: expect.any(String) })
    } finally { await server.stop() }
  })
})
