import { v } from '@oxog/vld'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApiKeyToken, createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import type { DatabasePool, FormSubmissionGuard, TenantContentRouter } from '@wrongform/kernel'
import { createDocumentRenderRoutes, createHttpApp, createLocalStorage, createMcpRoutes, createProtectedResponseValues, createRespondentStartRoute, createRespondentSubmitRoute, createResponseExportRoutes, createSessionAuthenticator, createTenantAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeFormRows } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { runMcpInteropClient } from './mcp-interop-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = new URL('https://mcp.example.test')
const path = new URL('/api/v1/plugins/mcp/mcp', origin)
const accept = 'application/json, text/event-stream'
const plugin = { id: 'mcp', package: '@wrongform/plugin-mcp', version: '0.1.0', trust: 'core' } as const
const formPage = v.object({ result: v.object({ structuredContent: v.object({
  items: v.array(v.object({ id: v.string() })), nextCursor: v.string().nullable(),
}) }) })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('limits MCP form discovery and audit to a currently authorized tenant API key',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(pool)
      const [form] = await pool.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const { workspace_id: workspaceId } = v.object({ workspace_id: v.string() }).parse(form)
      const second = newId('frm')
      await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        VALUES ($1,$2,$3,'Second form','second-form','draft',$4,$5)`, [second, tenantId, workspaceId, emptySchema('en'), userId])
      const foreign = newId('tnt')
      const foreignForm = newId('frm')
      const foreignWorkspace = newId('ws')
      await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other','Other','realtime-test','active')", [foreign])
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Other')", [foreignWorkspace, foreign])
      await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'Private other form','other-form','draft',$4,$5)`, [foreignForm, foreign, foreignWorkspace, emptySchema('en'), userId])

      await seedSnapshots(pool, tenantId, formId, userId)
      const reader = await issueKey(pool, tenantId, userId, ['forms:read'])
      const limited = await issueKey(pool, tenantId, userId, ['forms:edit'])
      await withMcpApp(pool, reader.token, async ({ post, callRpc, app, sessions }) => {
        const listTools = { id: 1, method: 'tools/list' }
        const call = (args: unknown) => ({ id: 2, method: 'tools/call', params: { name: 'list_forms', arguments: args } })
        expect((await post(listTools, '')).status).toBe(401)
        expect((await post(listTools)).status).toBe(404)
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'mcp',true)", [tenantId])

        const session = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        expect((await post(listTools, '', { cookie, origin: origin.origin, 'x-wf-csrf': session.csrfToken })).status).toBe(403)
        expect((await post(listTools, reader.token, { origin: 'https://other.example.test' })).status).toBe(403)
        for (const method of ['GET', 'DELETE']) {
          const response = await app.fetch(new Request(path, { method, headers: { authorization: `Bearer ${reader.token}` } }))
          expect(response.status).toBe(405)
          expect(response.headers.get('allow')).toBe('POST')
        }
        expect(await (await post(listTools, limited.token)).json()).toMatchObject({ result: { tools: [] } })
        expect(await (await post(call({}), limited.token)).json()).toMatchObject({ error: { code: -32602 } })

        const discovered = await post({ id: 1, method: 'server/discover', params: { _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        } } }, reader.token, { 'mcp-method': 'server/discover', 'mcp-protocol-version': '2026-07-28' })
        expect(await discovered.json()).toMatchObject({ result: { supportedVersions: expect.arrayContaining(['2026-07-28', '2025-11-25']) } })
        expect(await (await post({ id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25' } })).json())
          .toMatchObject({ id: 0, result: { protocolVersion: '2025-11-25', serverInfo: { name: 'wrongform' } } })
        expect(await (await post(listTools)).json()).toMatchObject({ result: { tools: [{ name: 'get_form' }, { name: 'list_forms' }] } })

        const firstResponse = await (await post(call({ limit: 1 }))).json()
        const first = formPage.parse(firstResponse).result.structuredContent
        const ids = [formId, second].sort()
        expect(first.items).toEqual([{ id: ids[0] }])
        const nextResponse = await (await post(call({ limit: 1, cursor: first.nextCursor }))).json()
        const next = formPage.parse(nextResponse).result.structuredContent
        expect(next).toEqual({ items: [{ id: ids[1] }], nextCursor: null })
        expect(JSON.stringify([firstResponse, nextResponse])).not.toContain('Private other form')
        expect(await (await post(call({ cursor: 'invalid' }))).json()).toMatchObject({
          result: { isError: true, content: [{ type: 'text', text: 'Invalid form pagination cursor' }] },
        })

        const draft = await callRpc(getForm(formId, { includeSchema: true }))
        expect(draft).toMatchObject({ result: { structuredContent: {
          formId, source: { kind: 'draft', revision: 6 }, redacted: true,
          description: expect.stringContaining('Draft field'),
          schema: { pages: [{ children: ['nd_01'] }], nodes: { nd_01: { children: ['nd_02'] }, nd_02: { label: { en: 'Draft field' } } } },
        } } })
        for (const hidden of ['nd_03', 'nd_04', 'private_field', 'Private default', 'Private props', 'Hidden root']) {
          expect(JSON.stringify(draft)).not.toContain(hidden)
        }
        expect(await callRpc(getForm(formId))).toMatchObject({ result: { structuredContent: { redacted: true } } })
        expect(await callRpc(getForm(formId))).not.toHaveProperty('result.structuredContent.schema')
        expect(await callRpc(getForm(formId, { version: 1 }))).toMatchObject({ result: { structuredContent: {
          source: { kind: 'published', version: 1 }, description: expect.stringContaining('Published field'),
        } } })
        expect(await callRpc(getForm(formId, { version: 2 }))).toMatchObject({ result: { isError: true } })
        expect(await callRpc(getForm(foreignForm, { includeSchema: true }))).toMatchObject({ result: { isError: true } })
        expect(await callRpc(getForm(formId), limited.token)).toMatchObject({ error: { code: -32602 } })
        expect(await callRpc({ id: 3, method: 'resources/templates/list' })).toMatchObject({ result: { resourceTemplates: [
          { uriTemplate: 'wrongform://forms/{id}/schema' }, { uriTemplate: 'wrongform://forms/{id}/versions/{v}' },
        ] } })
        const allResources = await callRpc({ id: 3, method: 'resources/list' })
        expect(allResources).toMatchObject({ result: { resources: expect.arrayContaining([
          expect.objectContaining({ uri: `wrongform://forms/${formId}/schema` }),
          expect.objectContaining({ uri: `wrongform://forms/${formId}/versions/1` }),
        ]) } })
        const resources = await callRpc({ id: 3, method: 'resources/list', params: { cursor: first.nextCursor } })
        expect(resources).toMatchObject({ result: { resources: expect.arrayContaining([
          { uri: `wrongform://forms/${ids[1]}/schema`, name: ids[1], title: expect.any(String), mimeType: 'application/json' },
        ]) } })
        expect(JSON.stringify(resources)).not.toContain(foreignForm)
        const published = await callRpc(readResource(formId, '/versions/1'))
        expect(JSON.stringify(published)).toContain('Published field')
        expect(JSON.stringify(published)).not.toContain('Private default')
        const unauthorized = await callRpc(readResource(foreignForm, '/schema'))
        expect(unauthorized).toEqual(await callRpc(readResource(formId, '/versions/2')))
        expect(unauthorized).toMatchObject({ error: { code: -32002 } })

        await pool.query("UPDATE core.roles SET permissions = array_remove(permissions,'forms:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect(await (await post(call({}))).json()).toMatchObject({ error: { code: -32602 } })
        expect(await callRpc(readResource(formId, '/schema'))).toMatchObject({ error: { code: -32002 } })
        const malformed = await app.fetch(new Request(path, { method: 'POST', headers: {
          accept, 'content-type': 'application/json', authorization: `Bearer ${reader.token}` }, body: '{' }))
        expect(malformed.status).toBe(400)
        const oversized = await post({ ...listTools, params: { cursor: 'x'.repeat(70_000) } })
        expect(oversized.status).toBe(413)
        const recorded = await pool.query(`SELECT actor, data, subject_type AS type, subject_id AS id FROM core.audit_log
          WHERE tenant_id = $1 AND action = 'mcp.request' ORDER BY seq`, [tenantId])
        const tenant = { type: 'tenant', id: tenantId }
        expect(recorded).toEqual(expect.arrayContaining([
          { actor: { type: 'apiKey', id: reader.id }, data: { via: 'mcp', method: 'tools/call', tool: 'list_forms' }, ...tenant },
          { actor: { type: 'apiKey', id: reader.id }, data: { via: 'mcp', method: 'tools/call', tool: 'get_form' }, type: 'form', id: formId },
          { actor: { type: 'apiKey', id: limited.id }, data: { via: 'mcp', method: 'tools/call', tool: 'get_form' }, type: 'form', id: formId },
          { actor: { type: 'apiKey', id: reader.id }, data: { via: 'mcp', method: 'resources/read' }, type: 'form', id: formId },
        ]))
        expect(recorded.slice(-2)).toEqual(Array.from({ length: 2 }, () => (
          { actor: { type: 'apiKey', id: reader.id }, data: { via: 'mcp', method: 'unknown' }, ...tenant })))
        expect(await pool.query("SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'mcp.request'", [foreign])).toEqual([])
      })
    })
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reads MCP snapshots from the assigned database under primary workspace authority',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: assigned }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(assigned)])
      const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(source)
      const [form] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspaceId = v.string().parse(form?.workspace_id)
      await source.query("UPDATE core.tenants SET db_target = 'dedicated:mcp-fixture' WHERE id = $1", [tenantId])
      await assigned.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
      await assigned.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
      await assigned.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
      await assigned.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,$5)`, [formId, tenantId, workspaceId, emptySchema('en'), userId])
      await seedSnapshots(assigned, tenantId, formId, userId)
      const submissionId = await seedSubmission(assigned, tenantId, formId)
      const scopes = ['forms:read', 'forms:create', 'submissions:read', 'submissions:edit', 'submissions:comment']
      await source.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
      const key = await issueKey(source, tenantId, userId, scopes)
      const database = identityDatabase(assigned)
      const content: Pick<TenantContentRouter, 'read' | 'write'> = {
        read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
        write: (id, _, run) => database.withTenant(id, run),
      }
      await withMcpApp(source, key.token, async ({ callRpc }) => {
        await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'mcp',true)", [tenantId])
        expect(await callRpc(getForm(formId))).toMatchObject({ result: { structuredContent: {
          title: 'Assigned form', source: { kind: 'draft', revision: 6 },
        } } })
        const published = await callRpc(readResource(formId, '/versions/1'))
        expect(JSON.stringify(published)).toContain('Published field')
        expect(JSON.stringify(published)).not.toContain('nd_03')
        const createAssigned = { id: 8, method: 'tools/call', params: { name: 'create_form', arguments: {
          title: 'Routed form creation', workspaceId, idempotencyKey: 'assigned-form', source: { kind: 'schema', schema: emptySchema('en') },
        } } }
        expect(await callRpc(createAssigned)).toMatchObject({ result: { structuredContent: { title: 'Routed form creation', draftRev: 0 } } })
        const createdRows = 'SELECT title FROM core.forms WHERE tenant_id = $1 AND title = $2'
        expect(await assigned.query(createdRows, [tenantId, 'Routed form creation'])).toEqual([{ title: 'Routed form creation' }])
        expect(await source.query(createdRows, [tenantId, 'Routed form creation'])).toEqual([])

        const tag = await readSubmissionTag(callRpc, submissionId)
        const update = { submissionId, action: 'metadata', revisionTag: tag, patch: { tags: ['assigned-database'] } }
        expect(await callRpc(submissionTool('update_submission', update))).toMatchObject({
          result: { structuredContent: { tags: ['assigned-database'] } },
        })
        expect(await callRpc(submissionTool('update_submission', { submissionId, action: 'note', text: 'Assigned note',
          idempotencyKey: 'assigned-note' }))).toMatchObject({ result: { structuredContent: { id: expect.any(String) } } })
        const events = 'SELECT type, actor FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2 ORDER BY type'
        expect(await assigned.query(events, [tenantId, submissionId])).toEqual(['note', 'tagged'].map(type => ({
          type, actor: { type: 'apiKey', id: key.id },
        })))
        expect(await source.query(events, [tenantId, submissionId])).toEqual([])

        await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspaceId])
        expect(await callRpc(getForm(formId))).toMatchObject({ result: { isError: true } })
        expect(await callRpc(readResource(formId, '/versions/1'))).toMatchObject({ error: { code: -32002 } })
        expect(await callRpc(createAssigned)).toMatchObject({ result: { isError: true, structuredContent: { error: 'workspace.not_found' } } })
        expect(await callRpc(submissionTool('update_submission', update))).toMatchObject({
          result: { isError: true, structuredContent: { error: 'workspace.not_found' } },
        })
      }, content)
    }))
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('creates and publishes revision-pinned MCP forms with permission and replay checks',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(pool)
      const [form] = await pool.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspaceId = v.string().parse(form?.workspace_id)
      const scopes = ['forms:read', 'forms:create', 'forms:publish', 'ai:use']
      await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
      const owner = await issueKey(pool, tenantId, userId, scopes)
      const reader = await issueKey(pool, tenantId, userId, ['forms:read'])
      const writer = await issueKey(pool, tenantId, userId, ['forms:create'])
      const field = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, label: { en: 'Title' },
        layout: { span: 12 }, key: 'title' }
      let generationCalls = 0
      const gateway: NonNullable<NonNullable<Parameters<typeof createMcpRoutes>[4]>['gateway']> = {
        async *chat() {
          generationCalls++
          yield { type: 'toolCall', id: 'mcp-fixture', name: 'propose_changes', inputDelta: JSON.stringify({
            summary: 'Build intake form', ops: [{ kind: 'node.insert', parent: { page: 'pg_01' }, index: 0,
              descendants: [], node: { ...field, id: '$new:title' } }],
          }) }
          yield { type: 'done' }
        },
      }

      await withMcpApp(pool, owner.token, async ({ callRpc }) => {
        await pool.query(`INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled)
          VALUES ($1,'mcp',true), ($1,'core-fields',true)`, [tenantId])
        const tool = (name: string, input: object = {}, token?: string) =>
          callRpc({ id: 8, method: 'tools/call', params: { name, arguments: input } }, token)
        expect(await tool('list_form_workspaces')).toMatchObject({ result: { structuredContent: { items: [{ id: workspaceId }] } } })
        expect(await tool('list_form_workspaces', {}, reader.token)).toMatchObject({ error: { code: -32602 } })

        const base = emptySchema('en')
        const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: ['nd_01'] })), nodes: {
          nd_01: { ...field, id: 'nd_01', sensitive: true, logic: { default: '"Private form fixture"' } },
        } }
        const create = { title: 'Imported intake', workspaceId, idempotencyKey: 'import-intake', source: { kind: 'schema', schema } }
        expect(await tool('create_form', create, reader.token)).toMatchObject({ error: { code: -32602 } })
        expect(await tool('create_form', { ...create, workspaceId: newId('ws') })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'workspace.not_found' } },
        })
        const [created, replay] = await Promise.all([tool('create_form', create), tool('create_form', create)])
        const { id } = v.object({ result: v.object({ structuredContent: v.object({ id: v.string() }) }) }).parse(created).result.structuredContent
        expect(created).toEqual(replay)
        expect(JSON.stringify(created)).not.toContain('Private form fixture')
        expect(await tool('create_form', { ...create, title: 'Different title' })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'conflict.idempotency_key' } },
        })
        const publication = { formId: id, expectedDraftRev: 0, idempotencyKey: 'publish-intake' }
        expect(await tool('publish_form', publication, writer.token)).toMatchObject({ error: { code: -32602 } })
        expect(await tool('publish_form', { ...publication, expectedDraftRev: 1 })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'conflict.stale' } },
        })
        const published = await tool('publish_form', publication)
        expect(published).toMatchObject({ result: { structuredContent: { formId: id, version: 1, draftRev: 0 } } })
        expect(published).toEqual(await tool('publish_form', publication))
        expect(JSON.stringify(published)).not.toContain('Private form fixture')
        expect(await pool.query('SELECT version FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2', [tenantId, id]))
          .toEqual([{ version: 1 }])

        const describe = { title: 'Generated intake', workspaceId, idempotencyKey: 'generate-intake',
          source: { kind: 'description', prompt: 'Create a form with a title.' } }
        expect(await tool('create_form', describe, writer.token)).toMatchObject({
          result: { isError: true, structuredContent: { error: 'auth.forbidden' } },
        })
        expect(generationCalls).toBe(0)
        const generated = await tool('create_form', describe)
        expect(generated).toMatchObject({ result: { structuredContent: { title: 'Generated intake', draftRev: 1 } } })
        expect(generated).toEqual(await tool('create_form', describe))
        expect(generationCalls).toBe(1)
        expect(await pool.query('SELECT status FROM core.forms WHERE tenant_id = $1 AND title = $2', [tenantId, describe.title]))
          .toEqual([{ status: 'draft' }])
      }, undefined, { gateway }, true)
    })
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('previews MCP edits and applies only confirmed operations at the saved revision',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { tenantId, formId, userId } = await seedRealtimeFormRows(pool)
      await seedSnapshots(pool, tenantId, formId, userId)
      const editor = await issueKey(pool, tenantId, userId, ['forms:edit'])
      const other = await issueKey(pool, tenantId, userId, ['forms:edit'])
      const reader = await issueKey(pool, tenantId, userId, ['forms:read'])
      const confirmation = v.object({ result: v.object({ structuredContent: v.object({ confirmation: v.string() }) }) })
      const draftRows = 'SELECT draft_rev::text AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2'

      await withMcpApp(pool, editor.token, async ({ callRpc }) => {
        await pool.query(`INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled)
          VALUES ($1,'mcp',true), ($1,'core-fields',true)`, [tenantId])
        const tool = (name: string, input: object, token?: string) =>
          callRpc({ id: 8, method: 'tools/call', params: { name, arguments: input } }, token)
        const proposal = { formId, expectedDraftRev: 6, label: 'Review form title field',
          operations: [{ kind: 'node.set', nodeId: 'nd_02', path: ['label', 'en'], value: 'Reviewed public field' }] }
        expect(await tool('propose_form_changes', proposal, reader.token)).toMatchObject({ error: { code: -32602 } })
        const preview = await tool('propose_form_changes', proposal)
        expect(preview).toMatchObject({ result: { structuredContent: { expectedDraftRev: 6, redacted: true, changes: {
          nodes: [{ id: 'nd_02', kind: 'changed', label: { en: 'Reviewed public field' } }],
        } } } })
        expect(JSON.stringify(preview)).not.toContain('nd_03')
        expect(JSON.stringify(preview)).not.toContain('Private default')
        expect(await pool.query(draftRows, [tenantId, formId])).toEqual([{ rev: '6' }])

        const key = confirmation.parse(preview).result.structuredContent.confirmation
        const stalePreview = confirmation.parse(await tool('propose_form_changes', proposal)).result.structuredContent.confirmation
        const apply = { formId, operations: proposal.operations, label: proposal.label, confirmation: key, idempotencyKey: 'reviewed-edit' }
        for (const [changes, credential] of [[{}, other.token], [{ label: 'Changed label' }, editor.token],
          [{ operations: [{ ...proposal.operations[0], value: 'Changed payload' }] }, editor.token],
          [{ confirmation: key.replace(/\.[^.]+$/u, '.' + 'A'.repeat(43)) }, editor.token]] as const) {
          expect(await tool('apply_form_changes', { ...apply, ...changes }, credential)).toMatchObject({
            result: { isError: true, structuredContent: { error: 'validation.mcp_confirmation' } },
          })
        }
        expect(await tool('propose_form_changes', { ...proposal, operations: [
          { kind: 'node.unset', nodeId: 'nd_03', path: ['sensitive'] },
        ] })).toMatchObject({ result: { isError: true, structuredContent: { error: 'validation.mcp_sensitive_node' } } })
        expect(await tool('propose_form_changes', { ...proposal, operations: [
          { kind: 'node.set', nodeId: 'nd_02', path: ['logic', 'visible'], value: 'unknown_referenced_field' },
        ] })).toMatchObject({ result: { isError: true, structuredContent: { error: 'validation.mcp_draft_invalid' } } })

        const [result, duplicate] = await Promise.all([tool('apply_form_changes', apply), tool('apply_form_changes', apply)])
        expect(result).toMatchObject({ result: { structuredContent: { formId, draftRev: 7, applied: 1 } } })
        expect(duplicate).toEqual(result)
        expect(await tool('apply_form_changes', { ...apply, confirmation: stalePreview, idempotencyKey: 'stale-edit' })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'conflict.stale' } },
        })
        expect(await pool.query('SELECT source, actor_id FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId]))
          .toEqual([{ source: 'mcp', actor_id: editor.id }])

        const expiring = { ...proposal, expectedDraftRev: 7, operations: [{ ...proposal.operations[0], value: 'Another reviewed label' }] }
        const expired = confirmation.parse(await tool('propose_form_changes', expiring)).result.structuredContent.confirmation
        try {
          vi.setSystemTime(new Date(Date.now() + 31 * 60 * 1000))
          expect(await tool('apply_form_changes', { ...apply, operations: expiring.operations, confirmation: expired,
            idempotencyKey: 'expired-edit' })).toMatchObject({
            result: { isError: true, structuredContent: { error: 'validation.mcp_confirmation_expired' } },
          })
        } finally { vi.useRealTimers() }
        expect(await pool.query(draftRows, [tenantId, formId])).toEqual([{ rev: '7' }])
      }, undefined, { draftReviewKey: new Uint8Array(32).fill(38) }, true)
    })
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('restricts MCP response queries and aggregates to visible data',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(pool)
      const scopes = ['submissions:read', 'submissions:read_sensitive', 'forms:read']
      await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
      const key = await issueKey(pool, tenantId, userId, scopes)
      const limited = await issueKey(pool, tenantId, userId, ['forms:read'])
      const base = emptySchema('en')
      const shape = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } }
      const root = { ...base, pages: base.pages.map(page => ({ ...page, children: ['nd_01', 'nd_02', 'nd_03'] })) }
      const fields = {
        nd_01: { ...shape, id: 'nd_01', key: 'public_field' },
        nd_02: { ...shape, id: 'nd_02', key: 'protected_history' },
        nd_03: { ...shape, id: 'nd_03', key: 'technical' },
      }
      const previous = newId('fv')
      const current = newId('fv')
      const historical = { ...root, nodes: {
        ...fields,
        nd_02: { ...fields.nd_02, sensitive: true },
        nd_03: { ...fields.nd_03, kind: 'repeat', type: 'core-fields/repeat', children: ['nd_04', 'nd_05'] },
        nd_04: { ...shape, id: 'nd_04', key: 'nested_secret', sensitive: true },
        nd_05: { ...shape, id: 'nd_05', key: 'nested_public' },
      } }
      for (const [id, version, schema] of [[previous, 1, historical], [current, 2, { ...root, nodes: fields }]] as const) {
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,$4,$5,'fixture','{"core-fields":"0.34.0"}',0,$6)`, [id, tenantId, formId, version, schema, userId])
      }
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
        [tenantId, formId, current])

      async function answer(number: number, version: string, values: Record<string, unknown>, status = 'new') {
        const id = newId('sub')
        await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta,respondent_email)
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'{"hidden":"meta-canary"}','identity-canary@example.test')`,
        [id, tenantId, formId, version, number, status, values])
        return id
      }
      const old = await answer(1, previous, { public_field: 'first', protected_history: 'previous-canary',
        technical: [{ nested_secret: 'nested-canary', nested_public: 'visible child' }] }, 'reviewing')
      const second = await answer(2, current, { public_field: 'second', protected_history: 'current-canary' })
      await answer(3, current, { public_field: 'third' })
      const last = await answer(4, current, { public_field: 'last' })
      const foreignTenant = newId('tnt')
      const foreignWorkspace = newId('ws')
      const foreignForm = newId('frm')
      const foreignVersion = newId('fv')
      const foreignResponse = newId('sub')
      await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'mcp-foreign','Other','realtime-test','active')", [foreignTenant])
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Other')", [foreignWorkspace, foreignTenant])
      await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'Other form','other-form','published',$4,$5)`, [foreignForm, foreignTenant, foreignWorkspace, base, userId])
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'fixture','{}',0,$5)`, [foreignVersion, foreignTenant, foreignForm, base, userId])
      await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [foreignTenant, foreignForm, foreignVersion])
      await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [foreignResponse, foreignTenant, foreignForm, foreignVersion])

      await withMcpApp(pool, key.token, async ({ callRpc }) => {
        await pool.query(`INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled)
          VALUES ($1,'mcp',true), ($1,'core-fields',true)`, [tenantId])
        const tool = (name: string, input: object, token?: string) =>
          callRpc({ id: 8, method: 'tools/call', params: { name, arguments: input } }, token)
        const listTools = { id: 1, method: 'tools/list' }
        expect(await callRpc(listTools)).toMatchObject({ result: { tools: expect.arrayContaining(
          ['aggregate_submissions', 'get_submission', 'query_submissions'].map(name => expect.objectContaining({ name }))),
        } })
        const query = { filter: { field: 'status', op: 'eq', value: 'new' },
          sort: [{ field: 'number', dir: 'desc' }], columns: ['values.public_field'] }
        const input = { formId, limit: 1, query }
        expect(await tool('query_submissions', input, limited.token)).toMatchObject({ error: { code: -32602 } })
        const result = await tool('query_submissions', input)
        expect(result).toMatchObject({ result: { structuredContent: {
          items: [{ id: last, number: 4, cells: { 'values.public_field': 'last' } }],
        } } })
        const cursorResult = v.object({ result: v.object({ structuredContent: v.object({ nextCursor: v.string() }) }) })
        const cursor = cursorResult.parse(result).result.structuredContent.nextCursor
        expect(await tool('query_submissions', { ...input, cursor })).toMatchObject({
          result: { structuredContent: { items: [{ number: 3 }] } },
        })
        expect(JSON.stringify(result)).not.toMatch(/canary|respondentEmail|protected_history|technical/u)
        for (const field of ['respondentEmail', 'values.protected_history', 'values.technical']) {
          expect(await tool('query_submissions', { formId, query: { columns: [field] } })).toMatchObject({
            result: { isError: true, structuredContent: { error: 'validation.submission_query' } },
          })
        }

        for (const [id, values] of [[old, { public_field: 'first', technical: [{ nested_public: 'visible child' }] }],
          [second, { public_field: 'second' }]] as const) {
          const detail = await tool('get_submission', { submissionId: id })
          expect(detail).toMatchObject({ result: { structuredContent: { id, version: id === old ? 1 : 2 } } })
          const details = v.object({ result: v.object({ structuredContent: v.object({ values: v.unknown() }) }) })
          expect(details.parse(detail).result.structuredContent.values).toEqual(values)
          expect(JSON.stringify(detail)).not.toMatch(/canary|respondentEmail|encryptedValues/u)
        }
        for (const submissionId of [newId('sub'), foreignResponse]) {
          expect(await tool('get_submission', { submissionId })).toMatchObject({
            result: { isError: true, structuredContent: { error: 'submissions.not_found' } },
          })
        }

        const metrics = [{ op: 'count', as: 'total' }]
        for (const [name, query] of [['query_submissions', input.query], ['aggregate_submissions', { metrics }]] as const) {
          expect(await tool(name, { formId: foreignForm, query })).toMatchObject({
            result: { isError: true, structuredContent: { error: 'forms.not_found' } },
          })
        }
        expect(await tool('aggregate_submissions', { formId, query: { groupBy: [{ field: 'status' }], metrics } })).toMatchObject({
          result: { structuredContent: { rows: [{ status: 'New', total: 3 }], suppressed: true } },
        })
        expect(await tool('aggregate_submissions', { formId, query: { metrics,
          filter: { field: 'values.protected_history', op: 'isNotEmpty' } } })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'validation.submission_aggregate' } },
        })
        await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, ['forms:read']])
        expect(await tool('query_submissions', input)).toMatchObject({ error: { code: -32602 } })
      }, undefined, undefined, true)
    })
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('updates MCP response metadata and replays permitted team notes',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(pool)
      const scopes = ['submissions:read', 'submissions:edit', 'submissions:comment']
      await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
      await seedSnapshots(pool, tenantId, formId, userId)
      const submissionId = await seedSubmission(pool, tenantId, formId)
      const key = await issueKey(pool, tenantId, userId, scopes)
      const reader = await issueKey(pool, tenantId, userId, ['submissions:read'])
      const editor = await issueKey(pool, tenantId, userId, ['submissions:edit'])

      await withMcpApp(pool, key.token, async ({ callRpc }) => {
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'mcp',true)", [tenantId])
        const tool = (input: object, token?: string) => callRpc(submissionTool('update_submission', input), token)
        const revisionTag = await readSubmissionTag(callRpc, submissionId)
        const update = { action: 'metadata', submissionId, revisionTag, patch: {
          status: 'in_review', assigneeId: userId, tags: ['reviewed'],
        } }
        const note = { action: 'note', submissionId, text: 'Private team note', idempotencyKey: 'team-note' }
        expect(await tool(update, reader.token)).toMatchObject({ error: { code: -32602 } })
        expect(await tool(note, editor.token)).toMatchObject({ result: { isError: true, structuredContent: { error: 'auth.forbidden' } } })
        expect(await tool({ ...update, patch: { values: { public_field: 'cannot change answers' } } })).toMatchObject({ error: { code: -32602 } })
        for (const patch of [{ status: 'invalid' }, { assigneeId: newId('usr') }]) {
          expect(await tool({ ...update, patch })).toMatchObject({
            result: { isError: true, structuredContent: { error: 'validation.submission_metadata' } },
          })
        }
        const competing = await Promise.all([tool(update), tool(update)])
        expect(competing).toContainEqual(expect.objectContaining({ result: expect.objectContaining({ structuredContent: expect.objectContaining({
          id: submissionId, status: 'in_review', assigneeId: userId, tags: ['reviewed'], revisionTag: expect.any(String),
        }) }) }))
        expect(competing).toContainEqual(expect.objectContaining({ result: expect.objectContaining({ isError: true,
          structuredContent: { error: 'conflict.stale' },
        }) }))
        expect(JSON.stringify(competing)).not.toContain('fixture-answer')
        expect(await tool(update)).toMatchObject({ result: { isError: true, structuredContent: { error: 'conflict.stale' } } })
        const [created, replay] = await Promise.all([tool(note), tool(note)])
        expect(created).toMatchObject({ result: { structuredContent: { id: expect.stringMatching(/^evt_/u), createdAt: expect.any(String) } } })
        expect(replay).toEqual(created)
        expect(JSON.stringify(created)).not.toContain(note.text)
        expect(await tool({ ...note, text: 'Another note' })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'conflict.idempotency_key' } },
        })
        expect(await pool.query('SELECT type, actor FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2 ORDER BY type',
          [tenantId, submissionId])).toEqual(['assigned', 'note', 'status_changed', 'tagged'].map(type => ({
          type, actor: { type: 'apiKey', id: key.id },
        })))
        const [response] = await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId])
        expect(response?.values).toEqual({ public_field: 'fixture-answer' })
        await pool.query("UPDATE core.roles SET permissions = array_remove(permissions,'submissions:edit') WHERE tenant_id = $1 AND id = $2",
          [tenantId, roleId])
        expect(await tool(note)).toMatchObject({ error: { code: -32602 } })
      })
    })
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('queues authorized MCP PDFs with shared REST replay and rate limits',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: assigned }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(assigned)])
      const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(source)
      const [form] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspaceId = v.string().parse(form?.workspace_id)
      await source.query("UPDATE core.tenants SET db_target = 'dedicated:mcp-fixture' WHERE id = $1", [tenantId])
      await assigned.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
      await assigned.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
      await assigned.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
      await assigned.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,$5)`, [formId, tenantId, workspaceId, emptySchema('en'), userId])
      await seedSnapshots(assigned, tenantId, formId, userId)
      const submissionId = await seedSubmission(assigned, tenantId, formId)
      const scopes = ['submissions:read', 'documents:read', 'documents:generate']
      await source.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
      const key = await issueKey(source, tenantId, userId, scopes)
      const limited = await issueKey(source, tenantId, userId, scopes.filter(scope => scope !== 'documents:read'))
      const other = await issueKey(source, tenantId, userId, scopes)
      const database = identityDatabase(assigned)
      const content: Pick<TenantContentRouter, 'read' | 'write'> = {
        read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
        write: (id, _, run) => database.withTenant(id, run),
      }
      const makeTool = (input: object) => submissionTool('generate_document', input)
      const input = { submissionId, idempotencyKey: 'response-pdf' }
      const listTools = { id: 1, method: 'tools/list' }
      await withMcpApp(source, key.token, async ({ callRpc, app }) => {
        await source.query(`INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled)
          VALUES ($1,'mcp',true), ($1,'pdf-chromium',true)`, [tenantId])
        const tool = (args: object, token?: string) => callRpc(makeTool(args), token)
        const rest = (token = key.token) => app.fetch(new Request(new URL('/api/v1/submissions/' + submissionId + '/documents', origin), {
          method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json',
            'idempotency-key': input.idempotencyKey }, body: '{}',
        }))
        expect(await tool(input, limited.token)).toMatchObject({ error: { code: -32602 } })
        const toolList = v.object({ result: v.object({ tools: v.array(v.object({ name: v.string() })) }) })
        expect(toolList.parse(await callRpc(listTools)).result.tools).toContainEqual({ name: 'generate_document' })
        expect(toolList.parse(await callRpc(listTools, limited.token)).result.tools).not.toContainEqual({ name: 'generate_document' })
        const shape = v.object({ result: v.object({ structuredContent: v.strictObject({ id: v.string(), status: v.literal('queued') }) }) })
        const [created, replay] = await Promise.all([tool(input), tool(input)])
        expect(replay).toEqual(created)
        const job = shape.parse(created).result.structuredContent
        const direct = await rest()
        expect(direct.status).toBe(202)
        expect(await direct.json()).toEqual(job)
        const status = (token: string) => app.fetch(new Request(new URL('/api/v1/document-jobs/' + job.id, origin), {
          headers: { authorization: `Bearer ${token}` },
        }))
        expect(await (await status(key.token)).json()).toEqual(job)
        expect((await status(other.token)).status).toBe(404)
        expect(await tool({ ...input, templateId: newId('dt') })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'conflict.idempotency_key' } },
        })
        expect(await tool({ ...input, submissionId: newId('sub') })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'submissions.not_found' } },
        })
        await source.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'pdf-chromium'", [tenantId])
        expect(await tool({ ...input, idempotencyKey: 'provider-disabled' })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'plugin.unavailable' } },
        })
        // These successful REST replays and the earlier calls consume the same 60-request budget.
        for (let i = 0; i < 54; i++) expect((await rest()).status).toBe(202)
        expect(await tool(input)).toMatchObject({ result: { isError: true, structuredContent: { error: 'rate_limited' } } })
        expect((await rest()).status).toBe(429)
        const jobs = 'SELECT id, requested_by, requested_by_kind FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2'
        expect(await assigned.query(jobs, [tenantId, submissionId])).toEqual([{ id: job.id, requested_by: key.id, requested_by_kind: 'apiKey' }])
        expect(await source.query(jobs, [tenantId, submissionId])).toEqual([])
        expect(await assigned.query(`SELECT payload#>>'{subject,id}' AS id FROM core.outbox
          WHERE tenant_id = $1 AND type = 'core.document_render_requested'`, [tenantId])).toEqual([{ id: job.id }])
      }, content, { documentStorageAvailable: true, pdfWorkerRendering: true })
      await withMcpApp(source, key.token, async ({ callRpc }) => {
        expect(await callRpc(makeTool(input))).toMatchObject({ error: { code: -32602 } })
      }, { read: content.read }, { documentStorageAvailable: true })
      await withMcpApp(source, key.token, async ({ callRpc }) => {
        expect(await callRpc(makeTool(input))).toMatchObject({ error: { code: -32602 } })
      }, content)
    }))
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('queues authorized MCP exports with the REST replay record and rate limit',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(pool)
      await seedSnapshots(pool, tenantId, formId, userId)
      await seedSubmission(pool, tenantId, formId)
      const scopes = ['forms:read', 'forms:create', 'forms:edit', 'forms:publish', 'submissions:read', 'submissions:edit', 'submissions:export']
      await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
      const key = await issueKey(pool, tenantId, userId, scopes)
      const reader = await issueKey(pool, tenantId, userId, ['submissions:read'])
      const other = await issueKey(pool, tenantId, userId, scopes)
      const input = { formId, format: 'csv', idempotencyKey: 'mcp-export' }
      await withMcpApp(pool, key.token, async ({ callRpc, app }) => {
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'mcp',true)", [tenantId])
        const tool = (args: object, token?: string) => callRpc(submissionTool('export_submissions', args), token)
        const rest = (address: string, token = key.token, body?: object) => app.fetch(new Request(new URL(address, origin), {
          method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`,
            ...(body && { 'content-type': 'application/json', 'idempotency-key': input.idempotencyKey }) },
          ...(body && { body: JSON.stringify(body) }),
        }))
        expect(await tool(input, reader.token)).toMatchObject({ error: { code: -32602, message: 'Unknown tool' } })
        expect(await tool(input)).toMatchObject({ result: { isError: true, structuredContent: { error: 'plugin.unavailable' } } })
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
        const shape = v.object({ result: v.object({ structuredContent: v.strictObject({ id: v.string(), status: v.literal('queued') }) }) })
        const job = shape.parse(await tool(input)).result.structuredContent
        expect(shape.parse(await tool(input)).result.structuredContent).toEqual(job)
        const collection = '/api/v1/forms/' + formId + '/exports'
        const direct = await rest(collection, key.token, { format: 'csv' })
        expect(direct.status).toBe(202)
        expect(await direct.json()).toEqual(job)
        expect(await (await rest('/api/v1/exports/' + job.id)).json()).toMatchObject({ id: job.id, status: 'queued', format: 'csv' })
        expect((await rest('/api/v1/exports/' + job.id, other.token)).status).toBe(404)
        expect(await tool({ ...input, format: 'json' })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'conflict.idempotency_key' } } })
        expect(await tool({ ...input, formId: newId('frm') })).toMatchObject({
          result: { isError: true, structuredContent: { error: 'forms.not_found' } } })
        expect(await pool.query(`SELECT id, requested_by, requested_by_kind FROM core.exports WHERE tenant_id = $1`, [tenantId]))
          .toEqual([{ id: job.id, requested_by: key.id, requested_by_kind: 'apiKey' }])
        // Six calls reached the shared budget of twelve requests.
        for (let i = 0; i < 6; i++) expect((await rest(collection, key.token, { format: 'csv' })).status).toBe(202)
        expect(await tool(input)).toMatchObject({ result: { isError: true, structuredContent: { error: 'rate_limited' } } })
        expect((await rest(collection, key.token, { format: 'csv' })).status).toBe(429)

        // The audit record keeps its own list of tool names. Every advertised tool must be in it.
        const toolList = v.object({ result: v.object({ tools: v.array(v.object({ name: v.string() })) }) })
        const names = toolList.parse(await callRpc({ id: 1, method: 'tools/list' })).result.tools.map(({ name }) => name)
        expect(names).toHaveLength(12)
        for (const name of names) await callRpc(submissionTool(name, {}))
        const audited = await pool.query(`SELECT data->>'tool' AS tool FROM core.audit_log
          WHERE tenant_id = $1 AND action = 'mcp.request' ORDER BY seq DESC LIMIT $2`, [tenantId, names.length])
        expect(audited.map(({ tool: name }) => name).reverse()).toEqual(names)
      }, undefined, { exports: true, draftReviewKey: new Uint8Array(32).fill(27) })
    })
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('requires the MCP key creator’s member session to decide an assigned workflow task',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: assigned }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(assigned)])
      const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(source)
      const [form] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspaceId = v.string().parse(form?.workspace_id)
      await source.query("UPDATE core.tenants SET db_target = 'dedicated:mcp-fixture' WHERE id = $1", [tenantId])
      await assigned.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
      await assigned.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
      await assigned.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
      await assigned.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft',$4,$5)`, [formId, tenantId, workspaceId, emptySchema('en'), userId])
      await seedSnapshots(assigned, tenantId, formId, userId)
      const submissionId = await seedSubmission(assigned, tenantId, formId)
      const other = newId('usr')
      await source.query("INSERT INTO core.users (id,email,name) VALUES ($1,'other@example.test','Other')", [other])
      await source.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
        [newId('mem'), tenantId, other, roleId])
      const scopes = ['submissions:read', 'submissions:edit', 'forms:read']
      await source.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
      const key = await issueKey(source, tenantId, userId, scopes)
      const limited = await issueKey(source, tenantId, userId, ['forms:read'])
      const stepId = 'st_approval'
      const tokenId = 'tok_1'
      const workflowId = newId('wfl')
      const definition = { version: 1, start: stepId, trigger: { kind: 'manual' },
        steps: { [stepId]: { id: stepId, type: 'workflow-core-steps/approval', name: { en: 'Review' },
          config: { mode: 'any', assignees: [{ kind: 'user', userId }], requireComment: 'always' },
          transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
      }
      await assigned.query(`INSERT INTO core.workflows (id,tenant_id,form_id,name,draft)
        VALUES ($1,$2,$3,'Review',$4)`, [workflowId, tenantId, formId, definition])
      await assigned.query(`INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by)
        VALUES ($1,$2,1,$3,$4)`, [tenantId, workflowId, definition, userId])
      await assigned.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2",
        [tenantId, workflowId])
      async function seedTask(assigneeId: string) {
        const runId = newId('wfr')
        const id = newId('wft')
        const state = { tokens: [{ id: tokenId, stepId, status: 'waiting', enteredAt: '2026-01-01T00:00:00.000Z' }],
          forks: [], vars: {}, entries: 1, history: [] }
        await assigned.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
          VALUES ($1,$2,$3,1,$4,$1,'waiting',$5)`, [runId, tenantId, workflowId, submissionId, state])
        // The workflow may permit member corrections in REST. MCP should hide these keys.
        const spec = { title: { en: 'Review' }, allowedDecisions: ['approved', 'rejected'],
          form: { requireComment: 'always', editableKeys: ['private_field'] } }
        await assigned.query(`INSERT INTO core.workflow_tasks (id,tenant_id,run_id,token_id,step_id,kind,assignee_type,assignee_id,spec)
          VALUES ($1,$2,$3,$4,$5,'approval','user',$6,$7)`, [id, tenantId, runId, tokenId, stepId, assigneeId, spec])
        return { id, runId }
      }
      const own = await seedTask(userId)
      const peer = await seedTask(other)
      const database = identityDatabase(assigned)
      const content: Pick<TenantContentRouter, 'read' | 'write'> = {
        read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
        write: (id, _, run) => database.withTenant(id, run),
      }
      const invoke = async () => ({ complete: { outcome: 'approved' } })
      await withMcpApp(source, key.token, async ({ post, sessions }) => {
        await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'mcp',true)", [tenantId])
        async function signIn(id: string, selectTenant = true) {
          const session = await sessions.issue(id, { mfaSatisfied: false })
          if (selectTenant) await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return { cookie, 'x-wf-csrf': session.csrfToken, origin: origin.origin }
        }
        const member = await signIn(userId)
        const otherMember = await signIn(other)
        const outsideTenant = await signIn(userId, false)
        const list = (input = {}) => submissionTool('list_my_tasks', input)
        const complete = (input: object) => submissionTool('complete_task', input)
        const call = async (rpc: object, headers?: Record<string, string>, token?: string) => (await post(rpc, token, headers)).json()
        const action = { taskId: own.id, decision: 'approved', comment: 'Private decision note' }
        for (const [headers, token] of [[undefined, key.token], [member, limited.token], [otherMember, key.token], [outsideTenant, key.token],
          [{ ...member, 'x-wf-csrf': 'invalid' }, key.token]] as const) {
          expect(await call(list(), headers, token)).toMatchObject({ error: { code: -32602 } })
          expect(await call(complete(action), headers, token)).toMatchObject({ error: { code: -32602 } })
        }
        const listed = await call(list({ formId }), member)
        expect(listed).toMatchObject({ result: { structuredContent: { items: [{ id: own.id, runId: own.runId, formId, submissionId,
          allowedDecisions: ['approved', 'rejected'], requireComment: 'always',
        }] } } })
        expect(JSON.stringify(listed)).not.toMatch(/private_field|fixture-answer/u)
        expect(await call(complete({ ...action, taskId: peer.id }), member)).toMatchObject({
          result: { isError: true, structuredContent: { error: 'workflow.task.not_found' } },
        })
        expect(await call(complete({ ...action, values: { public_field: 'cannot edit' } }), member)).toMatchObject({ error: { code: -32602 } })
        expect(await call(complete({ ...action, comment: '' }), member)).toMatchObject({
          result: { isError: true, structuredContent: { error: 'validation.workflow_task_decision' } },
        })
        const completed = await call(complete(action), member)
        expect(completed).toMatchObject({ result: { structuredContent: { taskId: own.id, status: 'completed' } } })
        expect(JSON.stringify(completed)).not.toContain(action.comment)
        expect(await call(complete(action), member)).toMatchObject({
          result: { isError: true, structuredContent: { error: 'conflict.workflow_task_closed' } },
        })
        expect(await call(list({ status: 'completed' }), member)).toMatchObject({
          result: { structuredContent: { items: [{ id: own.id, completion: { decision: 'approved' } }] } },
        })
        const stored = 'SELECT completed_by, status FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2'
        expect(await assigned.query(stored, [tenantId, own.id])).toEqual([{ completed_by: userId, status: 'completed' }])
        expect(await source.query(stored, [tenantId, own.id])).toEqual([])
        expect(await assigned.query(`SELECT payload->'actor' AS actor FROM core.outbox
          WHERE tenant_id = $1 AND type = 'workflow.task.completed'`, [tenantId])).toEqual([{ actor: { type: 'user', id: userId } }])
        expect(await assigned.query("SELECT input_key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2",
          [tenantId, own.runId])).toEqual([{ input_key: 'task:' + tokenId }])
        await source.query("UPDATE core.roles SET permissions = array_remove(permissions,'submissions:read') WHERE tenant_id = $1 AND id = $2",
          [tenantId, roleId])
        expect(await call(list(), member)).toMatchObject({ error: { code: -32602 } })
      }, content, { workflowInvoke: invoke })
    }))
  })

for (const client of ['claude', 'sdk'] as const) {
  const enabled = client === 'claude' ? process.env.WRONGFORM_MCP_CLAUDE === '1' : Boolean(process.env.WRONGFORM_MCP_SDK_DIRECTORY)
  test.runIf(enabled && process.env.WRONGFORM_DATABASE_TESTS === '1')('runs the MCP authoring and respondent journey with ' + client,
    { timeout: 150_000 }, async () => {
      await withTestDatabase(async ({ pool }) => {
        await runCoreMigrations(pool)
        const { tenantId, roleId, userId } = await seedRealtimeFormRows(pool)
        const scopes = ['forms:read', 'forms:create', 'forms:edit', 'forms:publish', 'ai:use', 'submissions:read', 'submissions:read_sensitive']
        await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, scopes])
        const key = await issueKey(pool, tenantId, userId, scopes)
        const redactedAnswer = 'Synthetic protected response canary'
        const redactedLabel = 'Synthetic protected label canary'
        const field = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } }
        let generationCalls = 0
        const gateway: NonNullable<NonNullable<Parameters<typeof createMcpRoutes>[4]>['gateway']> = {
          async *chat() {
            generationCalls++
            const nodes = [
              { ...field, id: '$new:public_note', key: 'public_note', label: { en: 'Public note' } },
              { ...field, id: '$new:private_answer', key: 'private_answer', label: { en: redactedLabel }, sensitive: true },
            ]
            yield { type: 'toolCall', id: 'mcp-interop', name: 'propose_changes', inputDelta: JSON.stringify({
              summary: 'Create a public note and a private note', ops: nodes.map((node, index) => ({
                kind: 'node.insert', parent: { page: 'pg_01' }, index, descendants: [], node,
              })),
            }) }
            yield { type: 'done' }
          },
        }

        await withMcpApp(pool, key.token, async ({ app }) => {
          await pool.query(`INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled)
            VALUES ($1,'mcp',true), ($1,'core-fields',true)`, [tenantId])
          const calls = new Set<string>()
          let createdForm: string | undefined
          let responseId: string | undefined
          let queriedResponse = false
          const identity = v.object({ id: v.string() })
          const publication = v.object({ formId: v.string() })
          const receipts = v.object({ submissionId: v.string() })
          const request = (route: string, input: object, bearer?: string) => app.fetch(new Request(new URL(route, origin), {
            method: 'POST', headers: { 'content-type': 'application/json', ...(bearer && { authorization: `Bearer ${bearer}` }) },
            body: JSON.stringify(input),
          }))
          await runMcpInteropClient({ client, app, path, key: key.token,
            inspect(body) {
              for (const canary of [redactedAnswer, redactedLabel, 'private_answer']) {
                expect(body.includes(canary), 'MCP response disclosed a protected fixture').toBe(false)
              }
            },
            async afterTool(name, result) {
              calls.add(name)
              if (name === 'create_form') createdForm = identity.parse(result).id
              if (name === 'publish_form' && !responseId) {
                const { formId } = publication.parse(result)
                expect(formId).toBe(createdForm)
                const [published] = await pool.query(`SELECT f.slug, fv.schema->'pages'->0->>'id' AS "pageId" FROM core.forms f
                  JOIN core.form_versions fv ON fv.tenant_id = f.tenant_id AND fv.form_id = f.id AND fv.id = f.current_version_id
                  WHERE f.tenant_id = $1 AND f.id = $2`, [tenantId, formId])
                const { slug, pageId } = v.object({ slug: v.string(), pageId: v.string() }).parse(published)
                const start = await request('/api/public/v1/sessions', { link: { tenantSlug: 'realtime-test', slug } })
                expect(start.status, `Public session start (${start.status})`).toBe(201)
                const { sessionToken, bootstrap } = v.object({ sessionToken: v.string(),
                  bootstrap: v.object({ session: identity }) }).parse(await start.json())
                const submit = await request('/api/public/v1/sessions/' + bootstrap.session.id + '/submit', {
                  values: { public_note: 'Visible acceptance answer', private_answer: redactedAnswer },
                  visitedPages: [pageId], clientDurationMs: 2000,
                }, sessionToken)
                const submitted = await submit.json()
                const problem = v.object({ code: v.string().exactOptional() }).safeParse(submitted)
                expect(submit.status, `Public response submission: ${problem.data?.code ?? submit.status}`).toBe(200)
                responseId = receipts.parse(submitted).submissionId
              }
              if (name === 'query_submissions') {
                const page = v.object({ items: v.array(v.object({ id: v.string(), cells: v.record(v.string(), v.unknown()) })) }).parse(result)
                expect(page.items).toMatchObject([{ id: responseId, cells: { 'values.public_note': 'Visible acceptance answer' } }])
                queriedResponse = true
              }
              if (name === 'get_submission') {
                expect(result).toMatchObject({ id: responseId, values: { public_note: 'Visible acceptance answer' } })
              }
            },
          })
          for (const name of ['create_form', 'get_form', 'propose_form_changes', 'apply_form_changes', 'publish_form',
            'query_submissions', 'get_submission']) expect(calls.has(name), name).toBe(true)
          expect(generationCalls).toBe(1)
          expect(queriedResponse).toBe(true)
          expect(createdForm).toBeDefined()
          const [published] = await pool.query(`SELECT f.status, fv.schema FROM core.forms f
            JOIN core.form_versions fv ON fv.tenant_id = f.tenant_id AND fv.form_id = f.id AND fv.id = f.current_version_id
            WHERE f.tenant_id = $1 AND f.id = $2`, [tenantId, createdForm ?? null])
          expect(published?.status).toBe('published')
          const schema = v.object({ nodes: v.record(v.string(), v.unknown()) }).parse(published?.schema)
          expect(Object.values(schema.nodes)).toContainEqual(expect.objectContaining({
            key: 'public_note', label: { en: 'Reviewed public note' },
          }))
          expect(await pool.query("SELECT actor_id FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 AND source = 'mcp'",
            [tenantId, createdForm ?? null])).toEqual([{ actor_id: key.id }])
          expect(await pool.query(`SELECT s."values", s.encrypted_values IS NOT NULL AS protected
            FROM core.submissions s WHERE tenant_id = $1 AND form_id = $2 AND id = $3`,
          [tenantId, createdForm ?? null, responseId ?? null])).toEqual([{ values: { public_note: 'Visible acceptance answer' }, protected: true }])
        }, undefined, { gateway, draftReviewKey: new Uint8Array(32).fill(38), respondents: true }, true)
      })
    })
}

function submissionTool(name: string, input: object) {
  return { id: 8, method: 'tools/call', params: { name, arguments: input } }
}

async function readSubmissionTag(callRpc: (rpc: object) => Promise<unknown>, submissionId: string) {
  const shape = v.object({ result: v.object({ structuredContent: v.object({ revisionTag: v.string() }) }) })
  const value = await callRpc(submissionTool('get_submission', { submissionId }))
  return shape.parse(value).result.structuredContent.revisionTag
}

async function seedSubmission(pool: DatabasePool, tenantId: string, formId: string) {
  const id = newId('sub')
  await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
    SELECT $3,tenant_id,id,current_version_id,1,'{"public_field":"fixture-answer"}','{}' FROM core.forms
    WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, id])
  return id
}

function getForm(formId: string, input: { version?: number; includeSchema?: boolean } = {}) {
  return { id: 4, method: 'tools/call', params: { name: 'get_form', arguments: { formId, ...input } } }
}

function readResource(formId: string, suffix: string) {
  return { id: 5, method: 'resources/read', params: { uri: 'wrongform://forms/' + formId + suffix } }
}

async function seedSnapshots(pool: DatabasePool, tenantId: string, formId: string, userId: string) {
  const shape = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } }
  function schema(label: string) {
    const base = emptySchema('en')
    return { ...base, pages: base.pages.map(page => ({ ...page, children: ['nd_01', 'nd_04'] })), nodes: {
      nd_01: { id: 'nd_01', kind: 'section', type: 'core-fields/section', typeVersion: 1,
        props: {}, layout: { span: 12 }, children: ['nd_02', 'nd_03'] },
      nd_02: { ...shape, id: 'nd_02', key: 'public_field', label: { en: label } },
      nd_03: { ...shape, id: 'nd_03', key: 'private_field', sensitive: true,
        props: { fixture: 'Private props' }, logic: { default: '"Private default"' } },
      nd_04: { ...shape, id: 'nd_04', key: 'root_private', sensitive: true, label: { en: 'Hidden root' } },
    } }
  }
  const versionId = newId('fv')
  await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ($1,$2,$3,1,$4,'fixture','{}',2,$5)`, [versionId, tenantId, formId, schema('Published field'), userId])
  await pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published', draft_rev = 6, draft_schema = $4
    WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, versionId, schema('Draft field')])
}

async function issueKey(pool: DatabasePool, tenantId: string, userId: string, scopes: readonly string[]) {
  const id = newId('key')
  const key = createApiKeyToken(tenantId)
  await pool.query(`INSERT INTO core.api_keys (id,tenant_id,name,prefix,token_hash,scopes,created_by)
    VALUES ($1,$2,'Fixture',$3,$4,$5,$6)`, [id, tenantId, key.prefix, key.digest, scopes, userId])
  return { id, token: key.token }
}

type Post = (rpc: object, token?: string, extra?: Record<string, string>) => Promise<Response>

async function withMcpApp(pool: DatabasePool, key: string, run: (fixture: {
  post: Post
  callRpc: (rpc: object, token?: string) => Promise<unknown>
  app: ReturnType<typeof createHttpApp>
  sessions: ReturnType<typeof createIdentitySessions>
}) => Promise<void>, content?: Pick<TenantContentRouter, 'read'> & Partial<Pick<TenantContentRouter, 'write'>>,
  options?: Omit<NonNullable<Parameters<typeof createMcpRoutes>[4]>, 'workflow'> & {
    readonly respondents?: boolean
    readonly exports?: boolean
    readonly workflowInvoke?: NonNullable<NonNullable<Parameters<typeof createMcpRoutes>[4]>['workflow']>['invoke']
  }, fields = false) {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-mcp-'))
  try {
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    const documents = options?.documentStorageAvailable === true
    const files = options?.exports ? { name: 'local', driver: createLocalStorage(join(directory, 'files')) } : undefined
    const plugins = [plugin,
      ...(fields ? [{ id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.34.0', trust: 'core' as const }] : []),
      ...(options?.respondents ? [{ id: 'antiabuse', package: '@wrongform/plugin-antiabuse', version: '0.1.0', trust: 'core' as const }] : []),
      ...(files ? [{ id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' as const }] : []),
      ...(documents ? [{ id: 'pdf-chromium', package: '@wrongform/plugin-pdf-chromium', version: '0.1.0', trust: 'core' as const }] : []),
    ]
    for (const entry of plugins) {
      await symlink(fileURLToPath(new URL('../../../plugins/' + entry.id + '/', import.meta.url)), join(directory, 'node_modules', entry.package), 'junction')
    }
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: Object.fromEntries(
      plugins.map(({ id, ...entry }) => [id, { ...entry, permissions: id === 'antiabuse' ? ['storage:own'] : [] }]),
    ) }))
    const database = identityDatabase(pool, ['jobs', 'outbox', 'migrations', 'plugins', 'tenancy'])
    const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins,
      ...(documents && !options?.pdfWorkerRendering && { pdfRendererTransport: {
        async render() { throw new Error('The request must queue generation before rendering') },
        async rasterize() { throw new Error('The request must not rasterize a document') },
      } }),
      corePackages: new Map(plugins.map(entry => [entry.id, entry.package])), hookLogger: { warn() {}, error() {} } })
    try {
      expect(kernel.plugins.status(plugin.id)?.state).toBe('ready')
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
      const masterKey = new Uint8Array(32).fill(25)
      const sessions = createIdentitySessions(database, { masterKey })
      const protection = options?.respondents
        ? createProtectedResponseValues(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))) : undefined
      const guard = options?.respondents ? kernel.services.use('antiabuse.submit') : undefined
      if (options?.respondents && typeof guard !== 'function') throw new Error('Expected the form submission guard')
      const respondentRoutes = protection && typeof guard === 'function' ? [
        createRespondentStartRoute({ database, kernel }),
        createRespondentSubmitRoute({ database, kernel, masterKey, publicUrl: origin, protection, guard: guard as FormSubmissionGuard }),
      ] : []
      const documentContent = content?.write ? { read: content.read, write: content.write } : undefined
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl: origin.href, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
        ...((documents || files || options?.respondents) && { rateLimiter: createRateLimiter(database, { secret: new Uint8Array(32).fill(26) }) }),
        routes: [
          ...respondentRoutes,
          ...createMcpRoutes(kernel, () => {
            const transport = kernel.services.use('mcp.streamable-http')
            return typeof transport === 'function' ? transport as ReturnType<Parameters<typeof createMcpRoutes>[1]> : undefined
          }, async () => origin, content, { ...options, ...(files && { documentStorageAvailable: true }), ...(options?.workflowInvoke && {
            workflow: { invoke: options.workflowInvoke, authenticateMember: createSessionAuthenticator({ sessions, resolvePermissions }) },
          }) }),
          ...(files ? createResponseExportRoutes({ kernel, storage: files, masterKey, publicUrl: origin.href }) : []),
          ...(documents && (!content || documentContent)
            ? createDocumentRenderRoutes({ kernel, storageAvailable: true, pdfWorkerRendering: options?.pdfWorkerRendering === true,
              ...(documentContent && { content: documentContent }) }) : []),
        ],
      })
      const post: Post = async (rpc, token = key, extra = {}) => app.fetch(new Request(path, { method: 'POST', headers: {
        accept, 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...extra,
      }, body: JSON.stringify({ jsonrpc: '2.0', ...rpc }) }))
      await run({ post, callRpc: async (rpc, token) => (await post(rpc, token)).json(), app, sessions })
    } finally { await kernel.stop() }
  } finally { await rm(directory, { recursive: true, force: true }) }
}
