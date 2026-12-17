import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { appendAudit, can, createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, ResponseKeyRing, runCoreMigrations, SecretKeyRing,
  runMigrations, systemRolePermissions, TenantResponseKeyStore } from '@wrongform/kernel'
import { createAuditRoute, createAuditVerificationRoute, createDocumentReadRoutes, createDraftRoutes, createFormCommentRoutes, createFormLinkRoutes, createFormPublicationRoutes, createFormRoutes,
  createFormAnalyticsRoutes, createFormResponseDistributionsRoute, createHttpApp, createLocalStorage, createProtectedResponseValues, createResponseExportRoutes, createSessionAuthenticator,
  createSessionManagementRoutes, createSubmissionDetailRoute, createSubmissionListRoute, createSubmissionMetadataRoute,
  createSubmissionNoteRoute, createTenantApiKeyRoutes, createTenantAuthenticator, createTenantMemberRoutes, createTenantRoleRoutes, createTenantSettingsRoutes, createTenantWorkspaceRoutes,
  createWorkflowAnalyticsRoutes, createWorkflowCatalogueRoute, createWorkflowDefinitionRoutes, createWorkflowMemberRoute, createWorkflowSimulationRoute, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { withWorkflowKernel } from './workflow-kernel-test-fixture.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces tenant and workspace grants in the live management request context', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    const userId = newId('usr')
    const invitedUser = newId('usr')
    const role = newId('rol')
    const roleWithoutMembership = newId('rol')
    const otherRole = newId('rol')
    const root = newId('ws')
    const child = newId('ws')
    const grandchild = newId('ws')
    const sibling = newId('ws')
    const foreignRoot = newId('ws')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('fixture', 'Fixture', '{}')`)
    await pool.query(`
      INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1, 'first', 'First', 'active', 'fixture'), ($2, 'second', 'Second', 'active', 'fixture')
    `, [tenantId, otherTenant])
    await pool.query(`
      INSERT INTO core.users (id, name, email) VALUES ($1, 'Viewer', 'viewer@example.test'), ($2, 'Invited', 'invite@example.test')
    `, [userId, invitedUser])
    await pool.query(`
      INSERT INTO core.roles (id, tenant_id, key, name, permissions, is_system)
      VALUES ($1, $2, 'viewer', 'Viewer', $6, true), ($3, $2, 'different', 'Different', '{}', false),
             ($4, $5, 'viewer', 'Viewer', $6, true)
    `, [role, tenantId, roleWithoutMembership, otherRole, otherTenant, systemRolePermissions.viewer])
    await pool.query(`
      INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
      VALUES ($1, $2, $3, $4, 'active'), ($5, $2, $6, $4, 'invited')
    `, [newId('mem'), tenantId, userId, role, newId('mem'), invitedUser])
    await pool.query(`
      INSERT INTO core.workspaces (id, tenant_id, parent_id, name)
      VALUES ($1, $2, NULL, 'Root'), ($3, $2, $1, 'Child'), ($4, $2, $3, 'Grandchild'),
             ($5, $2, $1, 'Sibling'), ($6, $7, NULL, 'Foreign')
    `, [root, tenantId, child, grandchild, sibling, foreignRoot, otherTenant])
    await pool.query(`
      INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      VALUES ($1, $2, $3, 'role', $4, ARRAY['forms:edit']),
             ($5, $2, $6, 'user', $7, ARRAY['forms:publish','forms:edit']),
             ($8, $2, $3, 'role', $9, ARRAY['forms:delete']),
             ($10, $11, $12, 'user', $7, ARRAY['forms:delete'])
    `, ['grant-root', tenantId, root, role, 'grant-child', child, userId, 'grant-unassigned',
      roleWithoutMembership, 'grant-foreign', otherTenant, foreignRoot])
    const db = identityDatabase(pool)
    const kernel = await createWrongformKernel({
      directory: process.cwd(), database: db, plugins: [],
      enabledPluginIds: () => new Set(), hookLogger: { warn() {}, error() {} },
    })
    try {
      const authz = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const resolvePermissions = authz.resolvePermissions
      const sessions = createIdentitySessions(db, { masterKey: new Uint8Array(32).fill(8) })
      const credentials = await sessions.issue(userId, { mfaSatisfied: false })
      await sessions.switchTenant(credentials, tenantId)
      const cookies = sessionCookies(credentials).map(cookie => cookie.split(';')[0]).join('; ')
      let suspendAfterProfile = false
      const profileSessions = { ...sessions, async profile(subjectId: string) {
        const profile = await sessions.profile(subjectId)
        if (suspendAfterProfile) {
          suspendAfterProfile = false
          await pool.query(`UPDATE core.tenants SET status = 'suspended' WHERE id = $1`, [tenantId])
        }
        return profile
      } }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        adminSpa: { asset: () => undefined, render: async (_request, scope) => Response.json({ tenantId: scope }) },
        routes: [...createSessionManagementRoutes({ sessions: profileSessions, resolvePermissions }), {
          method: 'get', path: '/api/v1/fixture-permissions', operationId: 'checkFixturePermissions', summary: 'Read workspace and tenant permissions',
          authentication: 'required', responses: { 200: { description: 'Permissions' } },
          async handler() {
            const context = kernel.requests.require()
            expect(await resolvePermissions(userId, tenantId)).toBe(context.permissions)
            return Response.json({
              tenantId: context.tenantId, read: can(context.permissions, 'forms:read'),
              rootEdit: can(context.permissions, 'forms:edit', { workspaceId: root }),
              childPublish: can(context.permissions, 'forms:publish', { workspaceId: grandchild }),
              siblingPublish: can(context.permissions, 'forms:publish', { workspaceId: sibling }),
              tenantEdit: can(context.permissions, 'forms:edit'),
              foreignDelete: can(context.permissions, 'forms:delete', { workspaceId: foreignRoot }),
            })
          },
        }],
      })
      const request = (path: string) => app.fetch(new Request(`https://wrongform.test${path}`, { headers: { cookie: cookies } }))
      expect(await resolvePermissions(userId, otherTenant)).toBeNull()
      expect(await resolvePermissions(invitedUser, tenantId)).toBeNull()
      expect(await (await request('/api/v1/fixture-permissions')).json()).toEqual({
        tenantId, read: true, rootEdit: true, childPublish: true, siblingPublish: false, tenantEdit: false, foreignDelete: false,
      })
      expect(await (await request('/api/v1/me')).json()).toMatchObject({
        activeTenantId: tenantId,
        permissions: {
          tenant: ['analytics:read', 'forms:read', 'submissions:read'],
          workspaces: { [root]: ['forms:edit'], [child]: ['forms:edit', 'forms:publish'],
            [grandchild]: ['forms:edit', 'forms:publish'], [sibling]: ['forms:edit'] },
        },
      })
      expect(await (await request('/admin/')).json()).toEqual({ tenantId })
      await pool.query(`DELETE FROM core.workspace_grants WHERE tenant_id = $1 AND id = 'grant-root'`, [tenantId])
      await pool.query(`UPDATE core.roles SET permissions = ARRAY['analytics:read'] WHERE tenant_id = $1 AND id = $2`, [tenantId, role])
      expect(await (await request('/api/v1/fixture-permissions')).json()).toMatchObject({ read: false, rootEdit: false, childPublish: true })
      suspendAfterProfile = true
      expect(await (await request('/api/v1/me')).json()).toMatchObject({ memberships: [], activeTenantId: null, permissions: { tenant: [], workspaces: {} } })
      expect(await resolvePermissions(invitedUser, tenantId)).toBeNull()
      const suspended = await request('/api/v1/fixture-permissions')
      expect(suspended.status).toBe(403)
      expect(await suspended.json()).toMatchObject({ code: 'tenant.suspended' })
      expect(await (await request('/api/v1/me')).json()).toMatchObject({ memberships: [], activeTenantId: null, permissions: { tenant: [], workspaces: {} } })
      expect(await (await request('/admin/')).json()).toEqual({ tenantId: null })
      await pool.query(`UPDATE core.tenants SET status = 'deleted' WHERE id = $1`, [tenantId])
      expect(await resolvePermissions(userId, tenantId)).toBeNull()
    } finally { await kernel.stop() }
  })
}, 20_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces management and inbox permissions for every default role in both organizations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool, { plugins: [{
      manifest: { id: 'analytics', version: '0.1.0', dependsOn: {} },
      packageDirectory: fileURLToPath(new URL('../../../plugins/analytics', import.meta.url)),
    }] })
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('role-contract', 'Role contract', '{}')")
    const roles = [
      { key: 'owner', manage: 200, create: 200, author: true, edit: 200, note: 201, export: 200, readSensitive: true, documents: 200 },
      { key: 'admin', manage: 200, create: 200, author: true, edit: 200, note: 201, export: 200, readSensitive: true, documents: 200 },
      { key: 'editor', manage: 403, create: 200, author: true, edit: 403, note: 403, export: 403, readSensitive: false, documents: 403 },
      { key: 'reviewer', manage: 403, create: 403, author: false, edit: 200, note: 201, export: 403, readSensitive: false, documents: 200 },
      { key: 'viewer', manage: 403, create: 403, author: false, edit: 403, note: 403, export: 403, readSensitive: false, documents: 403 },
    ] as const
    const accounts = roles.map(role => ({ ...role, userId: newId('usr') }))
    for (const { key, userId } of accounts) {
      await pool.query('INSERT INTO core.users (id, name, email) VALUES ($1, $2, $3)', [userId, key, key + '@example.test'])
    }
    const owner = accounts[0]?.userId ?? expect.unreachable('Expected the organization owner')
    const viewer = accounts.find(account => account.key === 'viewer')?.userId ?? expect.unreachable('Expected the organization viewer')
    const database = identityDatabase(pool, ['outbox', 'plugins'])
    const masterKey = Buffer.alloc(32, 93)
    const protection = createProtectedResponseValues(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }])))
    const blank = emptySchema('en')
    const visibleId = newId('nd')
    const privateId = newId('nd')
    const field = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } } as const
    const publication: typeof blank = { ...blank, pages: blank.pages.map(page => ({ ...page, children: [visibleId, privateId] })),
      nodes: {
        [visibleId]: { ...field, id: visibleId, key: 'summary' },
        [privateId]: { ...field, id: privateId, key: 'restricted', sensitive: true },
      } }
    const workflow = {
      version: 1, start: 'st_condition', trigger: { kind: 'manual' },
      steps: { st_condition: { id: 'st_condition', type: 'workflow-core-steps/condition', name: { en: 'Check' }, config: {},
        transitions: [{ on: 'true', when: 'true', to: '$end' }, { on: 'false', to: '$end' }] } },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
    }
    async function seedOrganization(slug: string) {
      const tenantId = newId('tnt')
      const workspaceId = newId('ws')
      const grantId = newId('grt')
      const formId = newId('frm')
      const workflowId = newId('wfl')
      const versionId = newId('fv')
      const submissionId = newId('sub')
      const documentId = newId('doc')
      const templateId = newId('dt')
      const fileId = newId('fil')
      const storageKey = `t/${tenantId}/2026/12/${fileId}`
      const pdf = Buffer.from('%PDF-1.7\nSynthetic ' + slug + ' response\n%%EOF\n')
      const sha256 = createHash('sha256').update(pdf).digest('hex')
      const values = { summary: slug, restricted: `restricted-${slug}` }
      const exportIds = new Map<string, string>()
      await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1,$2,$2,'active','role-contract')", [tenantId, slug])
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Forms workspace')", [workspaceId, tenantId])
      await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        VALUES ($1,$2,$3,'Fixture form','fixture','draft',$4::jsonb,$5)`, [formId, tenantId, workspaceId, publication, owner])
      await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,repeat('a',64),'{}',0,$5)`, [versionId, tenantId, formId, publication, owner])
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
      await database.withTenant(tenantId, async tx => {
        await tx.query(`INSERT INTO core.workflows (id, tenant_id, form_id, name, draft)
          VALUES ($1,$2,$3,'Fixture workflow',$4::jsonb)`, [workflowId, tenantId, formId, workflow])
        await tx.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
          VALUES ($1,$2,1,$3::jsonb,$4)`, [tenantId, workflowId, workflow, owner])
        await tx.query(`UPDATE core.workflows SET status = 'published', current_version = 1
          WHERE tenant_id = $1 AND id = $2`, [tenantId, workflowId])
        const sealed = await protection.seal(tx, { tenantId, submissionId }, publication, values)
        await tx.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",encrypted_values,key_version,meta)
          VALUES ($1,$2,$3,$4,1,$5::jsonb,$6::bytea,$7,'{}')`,
        [submissionId, tenantId, formId, versionId, sealed.values, sealed.encryptedValues, sealed.keyVersion])
        await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
          VALUES ($1,$2,$3,'Automatic','auto',1)`, [templateId, tenantId, formId])
        await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
          VALUES ($1,$2,1,'{}')`, [tenantId, templateId])
        await tx.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
          VALUES ($1,$2,'local',$3,'response.pdf','application/pdf',$4,$5,'clean','document',$6)`,
        [fileId, tenantId, storageKey, pdf.length, sha256, documentId])
        await tx.query(`INSERT INTO core.documents (id, tenant_id, submission_id, template_id, template_version, file_id, sha256, verify_code)
          VALUES ($1,$2,$3,$4,1,$5,$6,$7)`, [documentId, tenantId, submissionId, templateId, fileId, sha256, documentId.slice(-10)])
      })
      for (const { key, userId } of accounts) {
        const roleId = newId('rol')
        await pool.query('INSERT INTO core.roles (id, tenant_id, key, name, permissions, is_system) VALUES ($1,$2,$3,$3,$4,true)',
          [roleId, tenantId, key, systemRolePermissions[key]])
        await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')",
          [newId('mem'), tenantId, userId, roleId])
        const exportId = newId('exp')
        await pool.query(`INSERT INTO core.exports (id,tenant_id,form_id,form_version_id,format,locale,query,latest_number,requested_by,requested_by_kind)
          VALUES ($1,$2,$3,$4,'csv','en','{}',1,$5,'user')`, [exportId, tenantId, formId, versionId, userId])
        exportIds.set(key, exportId)
      }
      await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
        VALUES ($1,$2,$3,'user',$4,ARRAY['forms:read'])`, [grantId, tenantId, workspaceId, viewer])
      await appendAudit(pool, { tenantId, actor: { type: 'system', id: null }, subject: { type: 'workspace', id: workspaceId },
        action: 'workspace.updated', data: {} })
      return { tenantId, workspaceId, grantId, formId, versionId, workflowId, submissionId, documentId, storageKey, pdf, values, exportIds }
    }
    const north = await seedOrganization('north-contract')
    const south = await seedOrganization('south-contract')
    await withWorkflowKernel(database, pool, [north.tenantId, south.tenantId], async (kernel, directory) => {
      const authz = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const publicUrl = 'https://wrongform.test'
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      for (const { storageKey, pdf } of [north, south]) {
        await storage.driver.put(storageKey, new Response(pdf).body ?? expect.unreachable(), { size: pdf.length, mime: 'application/pdf' })
      }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions: authz.resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createFormRoutes(kernel), ...createTenantSettingsRoutes({ kernel }),
          ...createSessionManagementRoutes({ sessions, resolvePermissions: authz.resolvePermissions }),
          ...createDraftRoutes(kernel), ...createFormPublicationRoutes(kernel),
          ...createFormCommentRoutes(kernel), ...createFormLinkRoutes(kernel, publicUrl),
          ...createFormAnalyticsRoutes(kernel), createFormResponseDistributionsRoute(kernel), ...createWorkflowAnalyticsRoutes(kernel),
          ...createWorkflowDefinitionRoutes(kernel), createWorkflowCatalogueRoute(kernel), createWorkflowMemberRoute(kernel),
          createWorkflowSimulationRoute(kernel),
          ...createTenantMemberRoutes({ kernel }), ...createTenantRoleRoutes({ kernel }),
          ...createTenantWorkspaceRoutes({ kernel }),
          ...createTenantApiKeyRoutes({ kernel, secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]) }),
          createAuditRoute(kernel), createAuditVerificationRoute(kernel),
          createSubmissionListRoute(kernel), createSubmissionDetailRoute(kernel, protection),
          createSubmissionMetadataRoute(kernel), createSubmissionNoteRoute(kernel),
          ...createResponseExportRoutes({ kernel, storage: undefined, masterKey, publicUrl }),
          ...createDocumentReadRoutes({ kernel, storage, masterKey, publicUrl })],
      })
      const contract = await app.fetch(new Request(publicUrl + '/api/v1/openapi.json'))
      expect(contract.status).toBe(200)
      expect(await contract.json()).toMatchObject({ paths: {
        '/api/v1/forms/{id}/workflows/{workflowId}': { delete: { operationId: 'archiveFormWorkflow' } },
      } })
      async function openSession(userId: string, tenantId: string) {
        const session = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        return (path: string, method = 'GET', body?: object, extra?: Record<string, string>) =>
          app.fetch(new Request(publicUrl + '/api/v1' + path, { method,
            headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...extra },
            ...(body && { body: JSON.stringify(body) }),
          }))
      }
      const ownerRequests = new Map<string, Awaited<ReturnType<typeof openSession>>>()
      const viewerRequests = new Map<string, Awaited<ReturnType<typeof openSession>>>()
      const downloadPaths = new Map<string, string>()
      const workflowTags = new Map<string, string>()
      const readKey = v.object({ key: v.object({ id: v.string() }), token: v.string() })
      const keys = new Map<string, v.infer<typeof readKey>>()
      const keyInput = { name: 'Form reader', scopes: ['forms:read'] }
      for (const organization of [north, south]) {
        const request = await openSession(owner, organization.tenantId)
        const grant = await request(`/documents/${organization.documentId}/url`)
        expect(grant.status).toBe(200)
        const { url } = v.object({ url: v.string() }).parse(await grant.json())
        expect(url).toMatch(/^\/api\/v1\/documents\//u)
        ownerRequests.set(organization.tenantId, request)
        downloadPaths.set(organization.tenantId, url.slice('/api/v1'.length))
        const workflow = await request(`/forms/${organization.formId}/workflows/${organization.workflowId}`)
        expect(workflow.status).toBe(200)
        workflowTags.set(organization.tenantId, workflow.headers.get('etag') ?? expect.unreachable('Expected the workflow revision'))
        await workflow.body?.cancel()
        const issued = await request('/api-keys', 'POST', keyInput)
        expect(issued.status).toBe(201)
        keys.set(organization.tenantId, readKey.parse(await issued.json()))
      }
      for (const account of accounts) {
        for (const [current, other] of [[north, south], [south, north]] as const) {
          const request = (account.key === 'owner' ? ownerRequests.get(current.tenantId) : undefined)
            ?? await openSession(account.userId, current.tenantId)
          if (account.key === 'viewer') viewerRequests.set(current.tenantId, request)
          const visibleForm = await request('/forms/' + current.formId)
          expect(visibleForm.status, account.key).toBe(200)
          expect(await visibleForm.json()).toMatchObject({ id: current.formId })
          for (const [path, status] of [
            ['/forms/' + other.formId, 404], ['/forms/workspace-options', account.create],
            ['/tenant', account.manage], ['/members', account.manage], ['/roles', account.manage],
          ] as const) {
            const response = await request(path)
            expect(response.status, account.key + ' ' + path).toBe(status)
            await response.body?.cancel()
          }

          const form = '/forms/' + current.formId
          const foreignForm = '/forms/' + other.formId
          for (const [path, foreignPath] of [
            [form + '/analytics/funnel', foreignForm + '/analytics/funnel'],
            [form + '/analytics/fields', foreignForm + '/analytics/fields'],
            [form + '/analytics/responses', foreignForm + '/analytics/responses'],
            [form + '/analytics/workflows', foreignForm + '/analytics/workflows'],
            [`/workflows/${current.workflowId}/analytics`, `/workflows/${other.workflowId}/analytics`],
          ] as const) {
            const response = await request(path)
            expect(response.status, account.key + ' ' + path).toBe(200)
            await response.body?.cancel()
            const denied = await request(foreignPath)
            expect(denied.status, account.key + ' ' + foreignPath).toBe(404)
            await denied.body?.cancel()
          }
          const workflowPath = `${form}/workflows/${current.workflowId}`
          const foreignWorkflow = `${foreignForm}/workflows/${other.workflowId}`
          const workflowSave = { name: 'Updated fixture workflow', draft: workflow }
          const simulate = { definition: workflow, values: {}, autoApprove: false,
            startedAt: '2026-12-09T00:00:00Z', until: '2026-12-09T00:01:00Z' }
          const workflowAccess = account.author ? 200 : 403
          for (const [path, status] of [
            [form + '/workflows', workflowAccess], [workflowPath, workflowAccess],
            [workflowPath + '/versions', workflowAccess], [workflowPath + '/versions/1', workflowAccess],
            [form + '/workflow-steps', workflowAccess], [form + '/workflow-members?q=owner', workflowAccess],
            [foreignForm + '/workflows', 404], [foreignWorkflow, 404], [foreignWorkflow + '/versions', 404],
            [foreignWorkflow + '/versions/1', 404], [foreignForm + '/workflow-steps', 404],
            [foreignForm + '/workflow-members?q=owner', 404],
            [`${form}/workflows/${other.workflowId}`, account.author ? 404 : 403],
          ] as const) {
            const response = await request(path)
            expect(response.status, account.key + ' ' + path).toBe(status)
            await response.body?.cancel()
          }
          const createWorkflow = { name: 'Workflow for ' + account.key }
          const currentWorkflowTag = workflowTags.get(current.tenantId) ?? expect.unreachable()
          const foreignWorkflowTag = workflowTags.get(other.tenantId) ?? expect.unreachable()
          const newWorkflow = await request(form + '/workflows', 'POST', createWorkflow)
          expect(newWorkflow.status, account.key).toBe(account.author ? 201 : 403)
          const simulation = await request(form + '/workflow-simulation', 'POST', simulate)
          expect(simulation.status, account.key).toBe(workflowAccess)
          for (const [path, method, body] of [
            [foreignForm + '/workflows', 'POST', createWorkflow],
            [foreignWorkflow, 'PUT', workflowSave], [foreignWorkflow + '/publish', 'POST', {}],
            [foreignForm + '/workflow-simulation', 'POST', simulate],
          ] as const) {
            const response = await request(path, method, body, { 'If-Match': foreignWorkflowTag })
            expect(response.status, account.key + ' ' + path).toBe(404)
            await response.body?.cancel()
          }
          expect((await request(foreignWorkflow, 'DELETE', undefined, { 'If-Match': foreignWorkflowTag })).status).toBe(404)
          if (account.author) {
            expect(await simulation.json()).toMatchObject({ history: [{ stepId: 'st_condition' }], effects: [] })
            const { id } = v.object({ id: v.string() }).parse(await newWorkflow.json())
            const target = `${form}/workflows/${id}`
            const initialTag = newWorkflow.headers.get('etag') ?? expect.unreachable('Expected the workflow draft revision')
            const saved = await request(target, 'PUT', { ...createWorkflow, draft: workflow }, { 'If-Match': initialTag })
            expect(saved.status).toBe(200)
            const savedTag = saved.headers.get('etag') ?? expect.unreachable('Expected the saved workflow revision')
            const published = await request(target + '/publish', 'POST', {}, { 'If-Match': savedTag })
            expect(published.status, await published.clone().text()).toBe(201)
            expect(await published.json()).toMatchObject({ currentVersion: 1, status: 'published' })
            const publishedTag = published.headers.get('etag') ?? expect.unreachable('Expected the published workflow revision')
            const edited = { name: createWorkflow.name, draft: { ...workflow, settings: { ...workflow.settings, allowCancel: false } } }
            const updated = await request(target, 'PUT', edited, { 'If-Match': publishedTag })
            expect(updated.status).toBe(200)
            expect(await updated.json()).toMatchObject({ ...edited, currentVersion: 1 })
            expect(await (await request(target + '/versions/1')).json()).toMatchObject({ version: 1, definition: workflow })
            const currentTag = updated.headers.get('etag') ?? expect.unreachable('Expected the edited workflow revision')
            const archived = await request(target, 'DELETE', undefined, { 'If-Match': currentTag })
            expect(archived.status).toBe(200)
            expect(await archived.json()).toMatchObject({ ...edited, status: 'archived', currentVersion: 1 })
          } else {
            await newWorkflow.body?.cancel()
            await simulation.body?.cancel()
            const headers = { 'If-Match': currentWorkflowTag }
            expect((await request(workflowPath, 'PUT', workflowSave, headers)).status).toBe(403)
            expect((await request(workflowPath + '/publish', 'POST', {}, headers)).status).toBe(403)
            expect((await request(workflowPath, 'DELETE', undefined, headers)).status).toBe(403)
          }
          const lifecycle = { title: 'Lifecycle ' + account.key, workspaceId: current.workspaceId }
          const copy = { ...lifecycle, title: 'Lifecycle copy ' + account.key }
          const create = await request('/forms', 'POST', { ...lifecycle, from: { blank: true } })
          expect(create.status, account.key).toBe(account.author ? 201 : 403)
          const duplicate = await request(form + '/duplicate', 'POST', copy)
          expect(duplicate.status, account.key).toBe(account.author ? 201 : 403)
          const foreignCreate = await request('/forms', 'POST', { ...lifecycle, workspaceId: other.workspaceId })
          const foreignCopy = await request(foreignForm + '/duplicate', 'POST', copy)
          for (const response of [foreignCreate, foreignCopy]) {
            expect(response.status, account.key).toBe(account.author ? 404 : 403)
            await response.body?.cancel()
          }
          expect((await request(foreignForm + '/publish', 'POST', { expectedDraftRev: 0 })).status).toBe(404)
          expect((await request(foreignForm + '/restore', 'POST', { versionId: other.versionId, expectedDraftRev: 0 })).status).toBe(404)

          if (account.author) {
            const formRecord = v.object({ id: v.string(), workspaceId: v.string(), draftRev: v.number() })
            const created = formRecord.parse(await create.json())
            const copied = formRecord.parse(await duplicate.json())
            for (const record of [created, copied]) {
              expect(record).toMatchObject({ workspaceId: current.workspaceId, draftRev: 0 })
            }
            const target = '/forms/' + created.id
            expect((await request(`${target}/workflows/${current.workflowId}`)).status).toBe(404)
            const versionRecord = v.object({ id: v.string(), version: v.number(), draftRev: v.number() })
            const initial = await request(target + '/publish', 'POST', { expectedDraftRev: 0 })
            expect(initial.status, account.key).toBe(201)
            const first = versionRecord.parse(await initial.json())
            expect(first).toMatchObject({ version: 1, draftRev: 0 })
            const changed = await request(target + '/ops', 'POST', { baseRev: 0, tx: {
              txId: 'published-print', source: 'user',
              ops: [{ opId: 'published-print', op: { kind: 'form.set', path: ['print', 'showQr'], value: true } }],
            } })
            expect(changed.status).toBe(200)
            expect(await changed.json()).toMatchObject({ rev: 1, rejected: [] })
            const republished = await request(target + '/publish', 'POST', { expectedDraftRev: 1 })
            expect(republished.status).toBe(201)
            const second = versionRecord.parse(await republished.json())
            expect(second).toMatchObject({ version: 2, draftRev: 1 })
            const diff = await request(`${target}/versions/${first.id}/diff/${second.id}`)
            expect(diff.status).toBe(200)
            expect(await diff.json()).toMatchObject({ before: 1, after: 2 })
            const restored = await request(target + '/restore', 'POST', { versionId: first.id, expectedDraftRev: 1 })
            expect(restored.status).toBe(200)
            expect(await restored.json()).toEqual({ rev: 2, restored: true })
            const latest = await request(target)
            expect(await latest.json()).toMatchObject({ draftRev: 2, currentVersionId: second.id })
            const restoredDraft = await request(target + '/draft')
            expect(await restoredDraft.json()).toMatchObject({ rev: 2, schema: { print: { showQr: false } } })
            const etag = latest.headers.get('etag') ?? expect.unreachable('Expected the form revision')
            expect((await request(target, 'DELETE', undefined, { 'If-Match': etag })).status).toBe(204)
            expect((await request(target)).status).toBe(404)
          } else {
            await create.body?.cancel()
            await duplicate.body?.cancel()
            expect((await request(form + '/publish', 'POST', { expectedDraftRev: 0 })).status).toBe(403)
            expect((await request(form + '/restore', 'POST', { versionId: current.versionId, expectedDraftRev: 0 })).status).toBe(403)
            const etag = visibleForm.headers.get('etag') ?? expect.unreachable('Expected the form revision')
            expect((await request(form, 'DELETE', undefined, { 'If-Match': etag })).status).toBe(403)
          }

          const ownKey = keys.get(current.tenantId) ?? expect.unreachable()
          const foreignKey = keys.get(other.tenantId) ?? expect.unreachable()
          const auditQuery = (workspaceId: string) => '/audit?' + new URLSearchParams({
            filter: JSON.stringify({ action: 'workspace.updated', subject: { type: 'workspace', id: workspaceId } }),
          })
          const listed = await request('/api-keys')
          expect(listed.status, account.key).toBe(account.manage)
          if (account.manage === 200) {
            const body = await listed.text()
            expect(body.includes(ownKey.token)).toBe(false)
            expect(JSON.parse(body)).toMatchObject({ items: expect.arrayContaining([
              expect.objectContaining({ id: ownKey.key.id, scopes: ['forms:read'] }),
            ]) })
            expect(body).not.toContain(foreignKey.key.id)
          } else await listed.body?.cancel()
          const newKey = await request('/api-keys', 'POST', { ...keyInput, name: account.key + ' reader' })
          expect(newKey.status, account.key).toBe(account.manage === 200 ? 201 : 403)
          if (account.manage === 200) {
            const { key } = readKey.parse(await newKey.json())
            expect((await request('/api-keys/' + key.id, 'DELETE')).status).toBe(204)
          } else await newKey.body?.cancel()
          const foreignRevoke = await request('/api-keys/' + foreignKey.key.id, 'DELETE')
          expect(foreignRevoke.status, account.key).toBe(account.manage === 200 ? 404 : 403)
          await foreignRevoke.body?.cancel()
          for (const [path, body] of [
            [auditQuery(current.workspaceId), { items: [{ subject: { id: current.workspaceId } }] }],
            [auditQuery(other.workspaceId), { items: [] }],
            ['/audit/verify', { firstBrokenSeq: null }],
          ] as const) {
            const response = await request(path)
            expect(response.status, account.key + ' ' + path).toBe(account.manage)
            if (account.manage === 200) expect(await response.json()).toMatchObject(body)
            else await response.body?.cancel()
          }

          const workspace = '/workspaces/' + current.workspaceId
          const foreignWorkspace = '/workspaces/' + other.workspaceId
          const grant = workspace + '/grants/' + current.grantId
          for (const [path, body] of [
            ['/workspaces', { items: [{ id: current.workspaceId }] }],
            [workspace, { id: current.workspaceId }],
            [workspace + '/grants', { items: [{ id: current.grantId, principalId: viewer }] }],
            [grant, { id: current.grantId, principalId: viewer, permissions: ['forms:read'] }],
          ] as const) {
            const response = await request(path)
            expect(response.status, account.key + ' ' + path).toBe(account.manage)
            if (account.manage === 200) expect(await response.json()).toMatchObject(body)
            else await response.body?.cancel()
          }
          for (const path of [foreignWorkspace, foreignWorkspace + '/grants', workspace + '/grants/' + other.grantId]) {
            const response = await request(path)
            expect(response.status, account.key + ' ' + path).toBe(account.manage === 200 ? 404 : 403)
            await response.body?.cancel()
          }

          const draft = await request(form + '/draft')
          expect(draft.status, account.key).toBe(200)
          const { rev } = v.object({ rev: v.number() }).parse(await draft.json())
          const operations = await request(form + '/ops?sinceRev=0')
          expect(operations.status, account.key).toBe(200)
          expect(await operations.json()).toMatchObject({ rev })
          const versions = await request(form + '/versions')
          expect(versions.status, account.key).toBe(200)
          expect(await versions.json()).toMatchObject({ items: [{ id: current.versionId }] })
          const version = await request(form + '/versions/' + current.versionId)
          expect(version.status, account.key).toBe(200)
          expect(await version.json()).toMatchObject({ id: current.versionId, draftRev: 0 })
          for (const path of [foreignForm + '/draft', foreignForm + '/ops?sinceRev=0',
            foreignForm + '/versions', form + '/versions/' + other.versionId]) {
            const denied = await request(path)
            expect(denied.status, account.key + ' ' + path).toBe(404)
            await denied.body?.cancel()
          }

          const mutation = { baseRev: rev, tx: { txId: 'draft-' + account.key, source: 'user', ops: [
            { opId: 'print-' + account.key, op: { kind: 'form.set', path: ['print', 'showQr'], value: rev % 2 === 0 } },
          ] } }
          const edited = await request(form + '/ops', 'POST', mutation)
          expect(edited.status, account.key).toBe(account.author ? 200 : 403)
          if (account.author) expect(await edited.json()).toMatchObject({ rev: rev + 1, rejected: [] })
          else await edited.body?.cancel()
          const comment = await request(form + '/comments', 'POST', { body: 'Form comment from ' + account.key })
          expect(comment.status, account.key).toBe(account.author ? 201 : 403)
          await comment.body?.cancel()
          const links = await request(form + '/links')
          expect(links.status, account.key).toBe(account.author ? 200 : 403)
          await links.body?.cancel()
          for (const denied of [
            await request(foreignForm + '/ops', 'POST', mutation),
            await request(foreignForm + '/comments', 'POST', { body: 'Foreign form comment' }),
            await request(foreignForm + '/links'),
          ]) {
            expect(denied.status, account.key).toBe(404)
            await denied.body?.cancel()
          }

          const list = await request(`/forms/${current.formId}/submissions`)
          expect(list.status, account.key).toBe(200)
          expect(await list.json()).toMatchObject({ items: [{ id: current.submissionId, formId: current.formId }] })
          const item = `/submissions/${current.submissionId}`
          const document = '/documents/' + current.documentId
          const foreignDocument = '/documents/' + other.documentId
          const ownDownload = downloadPaths.get(current.tenantId) ?? expect.unreachable()
          const foreignDownload = downloadPaths.get(other.tenantId) ?? expect.unreachable()
          for (const [path, body] of [
            [item + '/documents', { items: [{ id: current.documentId, downloadable: true }] }],
            [document, { id: current.documentId, submissionId: current.submissionId }],
            [document + '/url', { url: expect.stringContaining(document + '/download?') }],
          ] as const) {
            const response = await request(path)
            expect(response.status, account.key + ' ' + path).toBe(account.documents)
            if (account.documents === 200) expect(await response.json()).toMatchObject(body)
            else await response.body?.cancel()
          }
          const pdf = await request(ownDownload)
          expect(pdf.status, account.key).toBe(account.documents)
          if (account.documents === 200) expect(Buffer.from(await pdf.arrayBuffer())).toEqual(current.pdf)
          else await pdf.body?.cancel()
          const content = await request(document + '/content')
          expect(content.status, account.key).toBe(account.documents)
          if (account.documents === 200) expect(Buffer.from(await content.arrayBuffer())).toEqual(current.pdf)
          else await content.body?.cancel()
          expect((await request(document + '/content', 'HEAD')).status, account.key).toBe(account.documents)
          expect((await request(foreignDocument + '/content', 'HEAD')).status, account.key).toBe(404)
          for (const path of [`/submissions/${other.submissionId}/documents`, foreignDocument, foreignDocument + '/url', foreignDownload, foreignDocument + '/content']) {
            const denied = await request(path)
            expect(denied.status, account.key + ' foreign document').toBe(404)
            await denied.body?.cancel()
          }
          const detail = await request(item)
          expect(detail.status, account.key).toBe(200)
          const tag = detail.headers.get('etag') ?? expect.unreachable('Expected a response revision')
          const received: unknown = await detail.json()
          expect(received).toMatchObject({ id: current.submissionId, sensitiveValuesHidden: !account.readSensitive,
            values: account.readSensitive ? current.values : { summary: current.values.summary } })
          if (!account.readSensitive) expect(JSON.stringify(received)).not.toContain(current.values.restricted)

          const edit = { tags: [account.key] }
          const headers = { 'If-Match': tag }
          const updated = await request(item, 'PATCH', edit, headers)
          expect(updated.status, account.key).toBe(account.edit)
          if (account.edit === 200) expect(await updated.json()).toMatchObject(edit)
          else await updated.body?.cancel()
          const note = { text: `Contract note from ${account.key}` }
          const noteKey = { 'Idempotency-Key': `contract-${account.key}` }
          const added = await request(item + '/notes', 'POST', note, noteKey)
          expect(added.status, account.key).toBe(account.note)
          await added.body?.cancel()

          const ownExport = current.exportIds.get(account.key) ?? expect.unreachable('Expected the requester’s fixture job')
          const otherAccount = account.key === 'owner' ? 'admin' : 'owner'
          const peerExport = current.exportIds.get(otherAccount) ?? expect.unreachable('Expected another requester’s fixture job')
          const history = await request(`/forms/${current.formId}/exports`)
          expect(history.status, account.key).toBe(account.export)
          if (account.export === 200) expect(await history.json()).toMatchObject({ items: [{ id: ownExport }] })
          else await history.body?.cancel()
          const job = await request(`/exports/${ownExport}`)
          expect(job.status, account.key).toBe(account.export)
          if (account.export === 200) expect(await job.json()).toMatchObject({ id: ownExport })
          else await job.body?.cancel()

          const foreignItem = `/submissions/${other.submissionId}`
          const foreignExport = other.exportIds.get(account.key) ?? expect.unreachable('Expected the other organization’s fixture job')
          for (const [result, status] of [
            [await request(`/forms/${other.formId}/submissions`), 404],
            [await request(foreignItem), 404],
            [await request(foreignItem, 'PATCH', edit, headers), account.edit === 200 ? 404 : 403],
            [await request(foreignItem + '/notes', 'POST', note, noteKey), account.note === 201 ? 404 : 403],
            [await request(`/forms/${other.formId}/exports`), 404],
            [await request(`/exports/${foreignExport}`), 404],
            [await request(`/exports/${peerExport}`), 404],
          ] as const) {
            expect(result.status, account.key).toBe(status)
            await result.body?.cancel()
          }
        }
      }
      for (const { tenantId, formId, versionId, submissionId } of [north, south]) {
        expect(await pool.query('SELECT draft_rev::int AS rev, current_version_id AS version FROM core.forms WHERE tenant_id = $1 AND id = $2',
          [tenantId, formId])).toEqual([{ rev: 3, version: versionId }])
        expect(await pool.query("SELECT body FROM core.comments WHERE tenant_id = $1 AND subject_type = 'form' AND subject_id = $2 ORDER BY body", [tenantId, formId]))
          .toEqual(['admin', 'editor', 'owner'].map(role => ({ body: 'Form comment from ' + role })))
        expect(await pool.query('SELECT tags FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
          .toEqual([{ tags: ['reviewer'] }])
        expect(await pool.query(`SELECT data->>'text' AS text FROM core.submission_events
          WHERE tenant_id = $1 AND submission_id = $2 AND type = 'note' ORDER BY text`, [tenantId, submissionId]))
          .toEqual(['admin', 'owner', 'reviewer'].map(role => ({ text: `Contract note from ${role}` })))
        const readers = accounts.filter(account => account.readSensitive).map(account => account.userId).sort()
        expect(await pool.query(`SELECT actor->>'id' AS id FROM core.audit_log
          WHERE tenant_id = $1 AND subject_id = $2 AND action = 'submission.sensitive_read' ORDER BY id`, [tenantId, submissionId]))
          .toEqual(readers.map(id => ({ id })))
      }

      const request = ownerRequests.get(north.tenantId) ?? expect.unreachable()
      const otherTab = ownerRequests.get(south.tenantId) ?? expect.unreachable()
      for (const [current, other, ownerRequest] of [[north, south, request], [south, north, otherTab]] as const) {
        const key = keys.get(current.tenantId) ?? expect.unreachable()
        const bearer = (path: string) => app.fetch(new Request(publicUrl + '/api/v1' + path, { headers: { authorization: 'Bearer ' + key.token } }))
        const ownForm = await bearer('/forms/' + current.formId)
        expect(ownForm.status).toBe(200)
        expect(await ownForm.json()).toMatchObject({ id: current.formId })
        expect((await bearer('/forms/' + other.formId)).status).toBe(404)
        expect((await bearer('/api-keys')).status).toBe(403)
        expect((await bearer('/audit')).status).toBe(403)
        expect((await ownerRequest('/api-keys/' + key.key.id, 'DELETE')).status).toBe(204)
        expect((await bearer('/forms/' + current.formId)).status).toBe(401)
      }
      const settings = await request('/tenant')
      expect(settings.status).toBe(200)
      expect(await settings.json()).toMatchObject({ id: north.tenantId, name: 'north-contract' })
      const revision = settings.headers.get('etag') ?? expect.unreachable('Expected the organization revision')
      const change = { name: 'Updated north contract' }
      const headers = { 'If-Match': revision, 'X-WF-Tenant': north.tenantId }

      expect((await request('/session/switch-tenant', 'POST', { tenantId: south.tenantId })).status).toBe(204)
      expect(await (await request('/tenant')).json()).toMatchObject({ id: south.tenantId, name: 'south-contract' })
      const stale = await request('/tenant', 'PATCH', change, headers)
      expect(stale.status).toBe(409)
      expect(await stale.json()).toMatchObject({ code: 'conflict.tenant_changed' })

      await pool.query(`UPDATE core.memberships AS membership SET role_id = role.id FROM core.roles AS role
        WHERE membership.tenant_id = $1 AND membership.user_id = $2 AND role.tenant_id = $1 AND role.key = 'viewer'`,
        [south.tenantId, owner])
      expect(await (await request('/me')).json()).toMatchObject({ activeTenantId: south.tenantId,
        permissions: { tenant: [...systemRolePermissions.viewer].sort() } })
      const denied = await request('/tenant', 'PATCH', change, { ...headers, 'X-WF-Tenant': south.tenantId })
      expect(denied.status).toBe(403)
      expect((await request('/members')).status).toBe(403)
      expect((await request(`/forms/${south.formId}`)).status).toBe(200)
      expect((await request(`/forms/${north.formId}`)).status).toBe(404)

      expect((await request('/session/switch-tenant', 'POST', { tenantId: north.tenantId })).status).toBe(204)
      expect(await (await request('/me')).json()).toMatchObject({ activeTenantId: north.tenantId,
        permissions: { tenant: expect.arrayContaining(['tenant:manage']) } })
      expect((await request('/members')).status).toBe(200)
      const changed = await request('/tenant', 'PATCH', change, headers)
      expect(changed.status).toBe(200)
      expect(await changed.json()).toMatchObject({ id: north.tenantId, ...change })
      expect(await (await otherTab('/me')).json()).toMatchObject({ activeTenantId: south.tenantId,
        permissions: { tenant: [...systemRolePermissions.viewer].sort() } })
      expect(await pool.query('SELECT slug, name FROM core.tenants WHERE id IN ($1, $2) ORDER BY slug', [north.tenantId, south.tenantId]))
        .toEqual([{ slug: 'north-contract', ...change }, { slug: 'south-contract', name: 'south-contract' }])

      const northViewer = viewerRequests.get(north.tenantId) ?? expect.unreachable()
      const southViewer = viewerRequests.get(south.tenantId) ?? expect.unreachable()
      const grant = `/workspaces/${north.workspaceId}/grants/${north.grantId}`
      const grantRevision = (await request(grant)).headers.get('etag') ?? expect.unreachable('Expected the grant revision')
      const readFormRevision = async (viewerRequest: typeof request, formId: string) => {
        const response = await viewerRequest('/forms/' + formId)
        expect(response.status).toBe(200)
        return response.headers.get('etag') ?? expect.unreachable('Expected the form revision')
      }
      const patchForm = (viewerRequest: typeof request, formId: string, etag: string, title: string) =>
        viewerRequest('/forms/' + formId, 'PATCH', { title }, { 'If-Match': etag })
      const originalForm = await readFormRevision(northViewer, north.formId)
      const title = 'Updated through the workspace grant'
      expect((await patchForm(northViewer, north.formId, originalForm, title)).status).toBe(403)
      const permissions = ['forms:read', 'forms:edit']
      const changedGrant = await request(grant, 'PATCH', { permissions }, { 'If-Match': grantRevision })
      expect(changedGrant.status).toBe(200)
      expect(await changedGrant.json()).toMatchObject({ id: north.grantId, principalId: viewer, permissions: [...permissions].sort() })
      expect((await northViewer(grant)).status).toBe(403)
      const renamed = await patchForm(northViewer, north.formId, originalForm, title)
      expect(renamed.status).toBe(200)
      expect(await renamed.json()).toMatchObject({ id: north.formId, title })
      const southForm = await readFormRevision(southViewer, south.formId)
      expect((await patchForm(southViewer, south.formId, southForm, 'Outside the granted workspace')).status).toBe(403)
      const changedRevision = changedGrant.headers.get('etag') ?? expect.unreachable('Expected the changed grant revision')
      expect((await request(grant, 'DELETE', undefined, { 'If-Match': changedRevision })).status).toBe(204)
      const renamedRevision = renamed.headers.get('etag') ?? expect.unreachable('Expected the renamed form revision')
      expect((await patchForm(northViewer, north.formId, renamedRevision, 'After grant revocation')).status).toBe(403)
      expect(await pool.query('SELECT id, title FROM core.forms WHERE tenant_id = $1 AND id = $2', [north.tenantId, north.formId]))
        .toEqual([{ id: north.formId, title }])
    })
  })
}, 45_000)
