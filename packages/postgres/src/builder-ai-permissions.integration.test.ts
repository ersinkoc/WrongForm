import { v } from '@oxog/vld'
import { builderChatThreadPageSchema, builderChatThreadSchema } from '@wrongform/builder-core'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { createBuilderAiRoutes, createHttpApp, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const designer = 'pdf-designer'
const candidate = 'fixture-designer'
const fieldPlugin = 'fixture-field'
const threadPath = '/chat/threads'
const title = 'verifies builder AI proposals and private conversations for every default role'

function proposalRequests(formId: string, workspaceId: string, nodeId: string) {
  const base = `/forms/${formId}/ai`
  return [
    { path: '/ai/builder/generate', feature: 'builder.generate', body: { prompt: 'Name this form', locale: 'en', workspaceId } },
    { path: base + '/edit', feature: 'builder.edit', body: { instruction: 'Rename the first page' } },
    { path: base + '/rule', feature: 'builder.rule', body: { rev: 0, nodeId, setting: 'visible', instruction: 'Always show contact' } },
    { path: base + '/lint', feature: 'builder.lint', body: { rev: 0, locale: 'en' } },
    { path: base + '/translate', feature: 'builder.translate',
      body: { rev: 0, targetLocales: ['tr'], sourceIds: [JSON.stringify(['nodes', nodeId, 'label'])] } },
    { path: base + '/template', feature: 'template.generate', body: { rev: 0, locale: 'en', instruction: 'Design the contact sheet' } },
  ] as const
}

const chatReply = 'The form asks for a contact name.'
const proposals = {
  'builder.rule': { expression: 'true', explanation: 'Always visible.' },
  'builder.lint': { suggestions: [] },
  'builder.translate': { rows: [{ id: 0, text: 'İletişim' }] },
  'template.generate': { body: ['Contact sheet'] },
}

async function expectStream(response: Response, event: 'proposal' | 'text') {
  expect(response.headers.get('content-type')).toMatch(/^text\/event-stream/u)
  const stream = await response.text()
  expect(stream).toContain(`event: ${event}\n`)
  expect(stream).toMatch(/event: done\n/u)
  expect(stream).not.toContain('event: error\n')
  return stream
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(title, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const masterKey = Buffer.alloc(32, 190)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('builder-roles','Builder roles','{}')")
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
        VALUES ($1,'1.0.0','core','{}','installed',$2),($3,'1.0.0','core','{}','installed',NULL)`, [designer, candidate, fieldPlugin])
      const field = { name: 'text', kind: 'field', version: 1,
        propsSchema: v.strictObject({}), exprType: 'string', ai: { description: 'Short input' } }
      kernel.registries.fields.registerForReload(fieldPlugin, field)
      kernel.registries.pdfLayouts.registerForReload(designer, { name: 'designed',
        definitionSchema: v.strictObject({ body: v.array(v.string()) }),
        plan: () => ({ publishedFileIds: [], tenantLogo: false, verification: false }),
        render: () => ({ html: '<p>Contact sheet</p>', paper: 'A4', orientation: 'portrait',
          marginsMm: { top: 10, bottom: 10, left: 10, right: 10 }, assets: {} }) })
      const chat = vi.fn(async function* (_scope: { tenantId: string }, input: AiChatRequest): AsyncIterable<AiChunk> {
        switch (input.feature) {
          case 'builder.generate':
          case 'builder.edit': {
            const context = input.messages[1]?.content
            const pageId = typeof context === 'string' ? /^page (pg_[0-9A-HJKMNP-TV-Z]{1,26})/mu.exec(context)?.[1] : undefined
            if (!pageId) expect.unreachable('Expected the form page in model context')
            yield { type: 'toolCall', id: 'tool', name: 'propose_changes', inputDelta: JSON.stringify({
              summary: 'Name the first page', ops: [{ kind: 'page.set', pageId, path: ['title'], value: { en: 'Proposed contact' } }],
            }) }
            break
          }
          case 'builder.chat':
            yield { type: 'text', delta: chatReply }
            break
          case 'builder.rule':
          case 'builder.lint':
          case 'builder.translate':
          case 'template.generate':
            yield { type: 'text', delta: JSON.stringify(proposals[input.feature]) }
            break
          default:
            expect.unreachable('Unexpected model feature: ' + input.feature)
        }
        yield { type: 'done' }
      })
      const active = { ...kernel, isCurrentPlugin: (id: string, digest: string | null) =>
        (id === designer && digest === candidate) || kernel.isCurrentPlugin?.(id, digest) === true }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createBuilderAiRoutes(active, { chat }),
      })

      async function seedOrganization(name: string) {
        const tenantId = newId('tnt')
        const workspaceId = newId('ws')
        const formId = newId('frm')
        const nodeId = newId('nd')
        const empty = emptySchema('en')
        const schema = { ...empty, settings: { ...empty.settings, locales: ['en', 'tr'] },
          pages: empty.pages.map(page => ({ ...page, children: [nodeId] })),
          nodes: { [nodeId]: { id: nodeId, kind: 'field', key: 'contact', type: fieldPlugin + '/text',
            typeVersion: 1, props: {}, label: { en: 'Contact' }, layout: { span: 12 } } } }
        await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status)
          VALUES ($1,$2,$2,'builder-roles','active')`, [tenantId, name])
        await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3)', [workspaceId, tenantId, name])
        await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
          VALUES ($1,$2,$3,'contact',$4,'draft',$5,'fixture')`, [formId, tenantId, workspaceId, name, schema])
        await pool.query(`INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled)
          VALUES ($1,$2,true),($1,$3,true)`, [tenantId, designer, fieldPlugin])
        const users = []
        for (const role of roles) {
          const userId = newId('usr')
          const roleId = newId('rol')
          await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, role, `${role}@${name}.example.test`])
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, tenantId, role, systemRolePermissions[role]])
          await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
            [newId('mem'), tenantId, userId, roleId])
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          const request = async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request('https://wrongform.test/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: JSON.stringify(body) }),
            }))
            const failure = response.status === status ? '' : await response.text()
            expect(response.status, `${role} ${method} ${path} ${failure}`).toBe(status)
            return response
          }
          users.push({ role, request })
        }
        return { tenantId, formId, workspaceId, nodeId, users, schema }
      }

      const north = await seedOrganization('north-builder')
      const south = await seedOrganization('south-builder')
      for (const [current, foreign] of [[north, south], [south, north]] as const) {
        const base = `/forms/${current.formId}/ai`
        const other = `/forms/${foreign.formId}/ai`
        const threads: string[] = []
        for (const { role, request } of current.users) {
          const allowed = role === 'owner' || role === 'admin' || role === 'editor'
          const status = allowed ? 200 : 403
          const foreignStatus = allowed ? 404 : 403
          const before = chat.mock.calls.length
          const requests = proposalRequests(current.formId, current.workspaceId, current.nodeId)
          for (const { path, feature, body } of requests) {
            const response = await request(path, status, 'POST', body)
            if (!allowed) continue
            if (feature === 'builder.generate' || feature === 'builder.edit') {
              expect(await expectStream(response, 'proposal')).toContain('Proposed contact')
            } else {
              const result: unknown = await response.json()
              expect(result).toHaveProperty('rev', 0)
              if (feature === 'builder.rule') expect(result).toHaveProperty('expression', 'true')
              if (feature === 'builder.lint') expect(result).toHaveProperty('suggestions', [])
              if (feature === 'builder.translate') expect(result).toHaveProperty('rows', [
                { id: JSON.stringify(['nodes', current.nodeId, 'label']), locale: 'tr', text: 'İletişim' },
              ])
              if (feature === 'template.generate') expect(result).toHaveProperty('definition', proposals[feature])
            }
          }
          const initial = await request(base + '/chat', status)
          const listed = await request(base + threadPath, status)
          const started = await request(base + threadPath, status, 'POST')
          const message = { message: `Question from ${role}` }
          if (allowed) {
            expect(await initial.json()).toEqual({ messages: [] })
            expect(builderChatThreadPageSchema.parse(await listed.json()).current).toBeNull()
            const { id } = builderChatThreadSchema.parse(await started.json())
            const selected = `?thread=${id}`
            const own = await request(base + '/chat' + selected, 200)
            const etag = own.headers.get('etag') ?? expect.unreachable('Expected conversation ETag')
            expect(await expectStream(await request(base + '/chat' + selected, 200, 'POST', message, { 'If-Match': etag }), 'text'))
              .toContain(chatReply)
            expect(await (await request(base + '/chat' + selected, 200)).json()).toEqual({
              messages: [{ role: 'user', content: message.message }, { role: 'assistant', content: chatReply }],
            })
            const history = builderChatThreadPageSchema.parse(await (await request(base + threadPath, 200)).json())
            expect(history.items.map(item => item.id)).toEqual([id])
            for (const earlier of threads) {
              await request(base + `/chat?thread=${earlier}`, 404)
              await request(base + `/chat?thread=${earlier}`, 404, 'POST', message, { 'If-Match': etag })
            }
            threads.push(id)
          } else {
            await request(base + '/chat', 403, 'POST', message)
          }
          for (const { path, body } of proposalRequests(foreign.formId, foreign.workspaceId, foreign.nodeId)) {
            await request(path, foreignStatus, 'POST', body)
          }
          await request(other + '/chat', foreignStatus)
          await request(other + '/chat', foreignStatus, 'POST', message)
          await request(other + threadPath, foreignStatus)
          await request(other + threadPath, foreignStatus, 'POST')
          expect(chat.mock.calls.slice(before).map(([scope, input]) => [scope.tenantId, input.feature])).toEqual(
            allowed ? [...requests.map(item => [current.tenantId, item.feature]), [current.tenantId, 'builder.chat']] : [],
          )
        }
        expect(await pool.query('SELECT id, draft_rev::int AS rev, draft_schema FROM core.forms WHERE tenant_id = $1', [current.tenantId]))
          .toEqual([{ id: current.formId, rev: 0, draft_schema: current.schema }])
        expect(await pool.query('SELECT op_id FROM core.form_ops WHERE tenant_id = $1', [current.tenantId])).toEqual([])
        expect(await pool.query('SELECT id FROM core.document_templates WHERE tenant_id = $1', [current.tenantId])).toEqual([])
        expect(await pool.query('SELECT id FROM core.ai_threads WHERE tenant_id = $1 ORDER BY id', [current.tenantId]))
          .toEqual([...threads].sort().map(id => ({ id })))
      }
    } finally { await kernel.stop() }
  })
})
