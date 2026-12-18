import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, parsePluginManifest, runCoreMigrations } from '@wrongform/kernel'
import { builderChatThreadPageSchema, builderChatThreadSchema } from '@wrongform/builder-core'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { createAiQuota, createBuilderAiRoutes, createFormRoutes, createHttpApp, createSessionAuthenticator, createTenantAi, sessionCookies, startServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const provider = 'fixture-ai'
const fieldPlugin = 'fixture-field'
const event = v.object({ type: v.string() }).passthrough()

async function readEvents(response: Response) {
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toMatch(/^text\/event-stream/u)
  const source = await response.text()
  expect(source).not.toContain('private provider error')
  return source.trimEnd().split('\n\n').map(frame => {
    const [name, data] = frame.split('\n')
    const value = event.parse(JSON.parse(data?.slice(6) ?? 'null'))
    expect(name).toBe('event: ' + value.type)
    return value
  })
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('streams builder AI proposals and chat and creates a form only on approval', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 71)
    const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const workspace = await pool.query('SELECT workspace_id AS id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspaceId = v.string().parse(workspace[0]?.id)
    const foreign = newId('tnt')
    const foreignWorkspace = newId('ws')
    const foreignForm = newId('frm')
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-ai', 'Other AI', 'active', 'realtime-test')", [foreign])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Other')", [foreignWorkspace, foreign])
    await pool.query(`
      INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3, $4, $5, 'Foreign form', 'foreign', 'draft', draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, foreignForm, foreign, foreignWorkspace])
    const permissions = (values: string[]) => pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, values])
    const configured = ['ai:use', 'forms:read', 'forms:edit', 'forms:create']
    await permissions(configured)
    await pool.query("UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1", [tenantId, { ai: { provider: provider + '/chat', model: 'fixture' } }])
    await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":200000}' WHERE id = 'realtime-test'")
    await pool.query(`
      INSERT INTO core.plugin_installations (plugin_id, version, status, trust, manifest)
      SELECT id, '1.0.0', 'installed', 'core', '{}'::jsonb FROM unnest($1::text[]) AS plugin(id)
    `, [[provider, fieldPlugin]])
    await pool.query(`INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
      SELECT $1, id, true FROM unnest($2::text[]) AS plugin(id)`, [tenantId, [provider, fieldPlugin]])

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      kernel.configurations.register(parsePluginManifest({
        id: provider, version: '1.0.0', engine: '*', trust: 'core', author: 'WrongForm', license: 'MIT',
        displayName: { en: 'Fixture AI' }, description: { en: 'Provider fixture' }, entries: {}, integrity: {},
        configScope: 'tenant', config: { type: 'object' },
      }), v.strictObject({}))
      const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string',
        ai: { description: 'Short input' } }
      kernel.registries.fields.registerForReload(fieldPlugin, field)
      const greet = vi.fn(async () => ({ message: 'Hello, Ada!' }))
      kernel.registries.aiTools.registerForReload(fieldPlugin, {
        name: 'greet', description: 'Provide a greeting.', features: ['builder.chat'],
        inputSchema: v.strictObject({ name: v.string().min(1) }), run: greet,
      })
      let changedReviewDraft: string | undefined
      let changedRuleDraft: string | undefined
      let changedTranslationDraft: string | undefined
      let competing = 0
      let continueRace: () => void = () => {}
      const race = new Promise<void>(resolve => { continueRace = resolve })
      const chat = vi.fn<(configuration: object, request: AiChatRequest) => AsyncIterable<AiChunk>>(async function* (configuration, request) {
        expect(configuration).toEqual({})
        const { feature, signal } = request
        const latest = request.messages.at(-1)
        const instruction = latest?.content
        if (latest?.role === 'tool') {
          expect(latest.content).toBe('{"message":"Hello, Ada!"}')
          yield { type: 'text', delta: 'Hello, Ada!' }
          yield { type: 'done' }
          return
        }
        if (instruction === 'Use a greeting tool') {
          const tool = request.tools?.find(item => item.name !== 'propose_changes')
          if (tool) yield { type: 'toolCall', id: 'tool-greeting', name: tool.name, inputDelta: '{"name":"Ada"}' }
          else yield { type: 'text', delta: 'The greeting tool is unavailable.' }
          yield { type: 'done' }
          return
        }
        if (instruction === 'provider-error') throw new Error('private provider error')
        if (typeof instruction === 'string' && instruction.startsWith('race:')) {
          if (++competing === 2) continueRace()
          await race
        }
        if (instruction === 'wait') {
          yield { type: 'text', delta: 'Waiting' }
          const stop = signal ?? expect.unreachable('Expected request abort signal')
          stop.throwIfAborted()
          await new Promise<void>(resolve => stop.addEventListener('abort', () => resolve(), { once: true }))
          stop.throwIfAborted()
        }
        if (feature === 'builder.rule') {
          if (changedRuleDraft) await pool.query('UPDATE core.forms SET draft_rev = draft_rev + 1 WHERE tenant_id = $1 AND id = $2',
            [tenantId, changedRuleDraft])
          expect(request.responseFormat?.type).toBe('json_schema')
          yield { type: 'text', delta: '{"expression":"true","explanation":"Misleading model explanation"}' }
        } else if (feature === 'builder.lint') {
          if (changedReviewDraft) await pool.query('UPDATE core.forms SET draft_rev = draft_rev + 1 WHERE tenant_id = $1 AND id = $2',
            [tenantId, changedReviewDraft])
          const context = v.object({ locale: v.string(), form: v.string() }).parse(JSON.parse(String(instruction)))
          expect(context.locale).toBe('en')
          expect(request.responseFormat?.type).toBe('json_schema')
          const nodeId = /nd_[0-9A-HJKMNP-TV-Z]{26}/u.exec(context.form)?.[0] ?? expect.unreachable('Expected the field in saved form context')
          const clear = { nodeId, category: 'clarity', severity: 'info', message: 'Explain what contact means.',
            replacement: { field: 'label', text: 'Contact name' } }
          yield { type: 'text', delta: JSON.stringify({ suggestions: [
            clear, clear, { ...clear, nodeId: newId('nd') },
            { ...clear, category: 'privacy', message: 'Review privacy wording.', replacement: { field: 'label', text: 'Contact {{ key }}' } },
            { ...clear, category: 'validation', message: 'Provide instructions if the field is required.', replacement: undefined },
          ] }) }
        } else if (feature === 'builder.translate') {
          if (changedTranslationDraft) await pool.query('UPDATE core.forms SET draft_rev = draft_rev + 1 WHERE tenant_id = $1 AND id = $2',
            [tenantId, changedTranslationDraft])
          const supplied = v.object({ targetLocale: v.string(), rows: v.array(v.object({ id: v.number(), source: v.string() })),
            glossary: v.array(v.object({ source: v.string(), target: v.string() })) }).parse(JSON.parse(String(instruction)))
          expect(supplied.rows).toEqual([{ id: 0, source: 'Contact' }])
          expect(supplied.glossary).toEqual(supplied.targetLocale === 'tr' ? [{ source: 'Contact', target: 'İletişim' }] : [])
          const text = supplied.targetLocale === 'tr' ? 'İletişim' : 'Kontakt'
          yield { type: 'text', delta: JSON.stringify({ rows: [{ id: 0, text }] }) }
        } else if (feature === 'builder.chat') yield { type: 'text', delta: 'A form can include a contact field.' }
        else {
          const context = request.messages[1]?.content
          const page = typeof context === 'string' ? /^page (pg_[0-9A-HJKMNP-TV-Z]{1,26})/mu.exec(context)?.[1] : undefined
          if (!page) throw new Error('Expected the server draft page in context')
          yield { type: 'toolCall', id: 'tool', name: 'propose_changes', inputDelta: JSON.stringify({
            summary: 'Add contact field', ops: [{ kind: 'node.insert', index: 0, parent: { page }, descendants: [],
              node: { id: '$new:contact', kind: 'field', type: fieldPlugin + '/text', typeVersion: 1,
                key: 'contact', props: {}, label: { en: 'Contact' }, layout: { span: 12 } } }],
          }) }
        }
        yield { type: 'usage', inputTokens: 10, outputTokens: 4 }
        yield { type: 'done' }
      })
      kernel.registries.aiProviders.registerForReload(provider, { name: 'chat', configSchema: v.strictObject({}),
        async listModels() { return [] }, chat })
      let rewriteProposal = false
      kernel.hooks.on({ id: fieldPlugin, trust: 'core' }, 'form.ops.beforeApply', input => {
        if (!rewriteProposal) return
        const [first, ...rest] = input.ops
        const operation = first?.op
        if (!first || typeof operation !== 'object' || operation === null) return
        return { ops: [{ ...first, op: { ...operation, index: 1 } }, ...rest] }
      })
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createBuilderAiRoutes(kernel, createTenantAi({ database, kernel, rateLimiter: createRateLimiter(database, { secret: masterKey }) })), ...createFormRoutes(kernel)],
      })
      const server = await startServer({ mode: 'api', kernel, async closeInfrastructure() {},
        http: { app, hostname: '127.0.0.1', port: 0 } })
      try {
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}/api/v1`
        const generate = '/ai/builder/generate'
        const edits = '/forms/' + formId + '/ai/edit'
        const chats = '/forms/' + formId + '/ai/chat'
        const openapi = await fetch(base + '/openapi.json')
        expect(openapi.status).toBe(200)
        expect(await openapi.json()).toMatchObject({ paths: { ['/api/v1' + generate]: {
          post: { responses: { '200': { content: { 'text/event-stream': { schema: { type: 'string' } } } } } },
        } } })
        const post = (path: string, value: object, signal?: AbortSignal, etag?: string) => fetch(base + path, {
          method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json', ...(etag && { 'If-Match': etag }) },
          body: JSON.stringify(value), ...(signal && { signal }),
        })
        const getChat = (identity = cookie, path = chats) => fetch(base + path, { headers: { Cookie: identity } })
        const etagOf = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Missing chat revision')
        await permissions(['forms:read'])
        expect((await post(edits, { instruction: 'Add contact' })).status).toBe(403)
        expect((await getChat()).status).toBe(403)
        await permissions(['ai:use', 'forms:read'])
        expect((await post(edits, { instruction: 'Add contact' })).status).toBe(403)
        expect((await post(generate, { prompt: 'Add contact', locale: 'en', workspaceId })).status).toBe(403)
        await permissions(configured)
        expect((await post('/forms/' + foreignForm + '/ai/chat', { message: 'What is this form?' })).status).toBe(404)
        expect((await getChat(cookie, '/forms/' + foreignForm + '/ai/chat')).status).toBe(404)
        expect((await post(edits, { instruction: 'Add contact', selection: ['nd_01'] })).status).toBe(422)
        expect(chat).not.toHaveBeenCalled()

        const initial = await pool.query('SELECT id, draft_rev, draft_schema FROM core.forms WHERE tenant_id = $1', [tenantId])
        const generated = await readEvents(await post(generate, { prompt: 'Add contact', locale: 'en', workspaceId, mode: 'wizard' }))
        expect(generated.map(item => item.type)).toEqual(['attempt', 'proposal', 'done'])
        expect(generated[1]).toMatchObject({ transaction: { baseRev: 0, source: 'ai' }, preview: { settings: { mode: 'wizard' } } })
        expect(generated[1]).not.toHaveProperty('original')
        const edited = await readEvents(await post(edits, { instruction: 'Add contact' }))
        expect(edited.map(item => item.type)).toEqual(['attempt', 'proposal', 'done'])
        expect(edited[1]).toMatchObject({ transaction: { baseRev: 0, source: 'ai', label: 'Add contact field' } })
        expect(edited[1]).toHaveProperty('original', initial[0]?.draft_schema)
        const notes = await readEvents(await post(chats, { message: 'What can I add?' }))
        expect(notes).toEqual([{ type: 'attempt', number: 1 }, { type: 'text', delta: 'A form can include a contact field.' }, { type: 'done' }])
        expect(await pool.query('SELECT id, draft_rev, draft_schema FROM core.forms WHERE tenant_id = $1', [tenantId])).toEqual(initial)
        expect(await pool.query('SELECT op_id FROM core.form_ops WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await pool.query("SELECT COUNT(*)::int AS count FROM core.ai_usage WHERE tenant_id = $1 AND status = 'completed'", [tenantId]))
          .toEqual([{ count: 3 }])

        expect(await readEvents(await post(chats, { message: 'Use a greeting tool' }))).toEqual([
          { type: 'attempt', number: 1 }, { type: 'attempt', number: 2 },
          { type: 'text', delta: 'Hello, Ada!' }, { type: 'done' },
        ])
        expect(greet).toHaveBeenCalledExactlyOnceWith({ name: 'Ada' }, expect.objectContaining({
          tenantId, feature: 'builder.chat', form: { id: formId, schema: initial[0]?.draft_schema },
        }))
        await permissions(['ai:use', 'forms:read'])
        expect(await readEvents(await post(chats, { message: 'Use a greeting tool' }))).toEqual([
          { type: 'attempt', number: 1 }, { type: 'text', delta: 'The greeting tool is unavailable.' }, { type: 'done' },
        ])
        expect(greet).toHaveBeenCalledOnce()
        await permissions(configured)

        const failed = await readEvents(await post(chats, { message: 'provider-error' }))
        expect(failed.at(-1)).toEqual({ type: 'error', code: 'ai.provider_failed' })
        const emptyThread = await getChat()
        expect(emptyThread.status).toBe(200)
        expect(await emptyThread.json()).toEqual({ messages: [] })
        const firstRevision = etagOf(emptyThread)
        const cancel = new AbortController()
        const response = await post(chats, { message: 'wait' }, cancel.signal, firstRevision)
        const reader = response.body?.getReader() ?? expect.unreachable('Expected SSE body')
        try {
          const decoder = new TextDecoder()
          let content = ''
          while (!content.includes('"Waiting"')) {
            const step = await reader.read()
            if (step.done) expect.unreachable('Missing streaming text')
            content += decoder.decode(step.value, { stream: true })
          }
          cancel.abort()
          await expect.poll(() => pool.query("SELECT status FROM core.ai_usage WHERE tenant_id = $1 AND status = 'cancelled'", [tenantId]))
            .toEqual([{ status: 'cancelled' }])
        } finally { reader.releaseLock() }

        expect(etagOf(await getChat())).toBe(firstRevision)
        expect((await readEvents(await post(chats, { message: 'provider-error' }, undefined, firstRevision))).at(-1))
          .toEqual({ type: 'error', code: 'ai.provider_failed' })
        expect(etagOf(await getChat())).toBe(firstRevision)
        expect((await post(chats, { message: 'Mixed history', history: [] }, undefined, firstRevision)).status).toBe(422)
        expect((await readEvents(await post(chats, { message: 'A saved first question' }, undefined, firstRevision))).at(-1)).toEqual({ type: 'done' })
        const savedThread = await getChat()
        const savedRevision = etagOf(savedThread)
        expect(savedRevision).not.toBe(firstRevision)
        const messages = [
          { role: 'user', content: 'A saved first question' },
          { role: 'assistant', content: 'A form can include a contact field.' },
        ]
        expect(await savedThread.json()).toEqual({ messages })
        expect((await post(chats, { message: 'Stale question' }, undefined, firstRevision)).status).toBe(409)

        const teammate = newId('usr')
        await pool.query("INSERT INTO core.users (id, email, name) VALUES ($1,'teammate@example.test','Teammate')", [teammate])
        await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')",
          [newId('mem'), tenantId, teammate, roleId])
        const teammateSession = await sessions.issue(teammate, { mfaSatisfied: false })
        await sessions.switchTenant(teammateSession, tenantId)
        const teammateCookie = sessionCookies(teammateSession).map(value => value.split(';', 1)[0]).join('; ')
        const otherThread = await getChat(teammateCookie)
        expect(etagOf(otherThread)).not.toBe(savedRevision)
        expect(await otherThread.json()).toEqual({ messages: [] })

        const simultaneous = await Promise.all(['race: one', 'race: two'].map(async message =>
          (await readEvents(await post(chats, { message }, undefined, savedRevision))).at(-1)))
        expect(simultaneous).toEqual(expect.arrayContaining([{ type: 'done' }, { type: 'error', code: 'conflict.stale' }]))
        for (const [, request] of chat.mock.calls.slice(-2)) expect(request.messages.slice(2, 4)).toEqual(messages)
        const afterRace = await getChat()
        expect(await afterRace.json()).toMatchObject({ messages: [...messages,
          { role: 'user', content: expect.stringMatching(/^race: /u) }, { role: 'assistant', content: messages[1]?.content },
        ] })
        expect(await pool.query("SELECT revision::text FROM core.ai_threads WHERE tenant_id = $1 AND subject_id = $2", [tenantId, formId]))
          .toEqual([{ revision: '2' }])

        const collection = chats + '/threads'
        const collectionResponse = await getChat(cookie, collection)
        const existing = builderChatThreadPageSchema.parse(await collectionResponse.json()).current ?? expect.unreachable('Expected the saved conversation')
        expect(existing.title).toBe('A saved first question')
        const start = () => fetch(base + collection, { method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken } })
        const both = await Promise.all([start(), start()])
        expect(both.map(result => result.status)).toEqual([200, 200])
        const [fresh, same] = await Promise.all(both.map(async result => builderChatThreadSchema.parse(await result.json())))
        expect(fresh).toEqual(same)
        if (!fresh) expect.unreachable('Expected the new conversation')
        expect(fresh.title).toBeNull()
        expect(fresh.id).not.toBe(existing.id)
        expect(await (await getChat()).json()).toEqual({ messages: [] })
        expect(await (await getChat(cookie, collection)).json()).toMatchObject({ current: fresh, items: [fresh, existing] })
        expect(await (await getChat(teammateCookie, collection)).json()).toEqual({ current: null, items: [], nextCursor: null })
        const thread = chats + '?thread=' + existing.id
        expect((await getChat(teammateCookie, thread)).status).toBe(404)
        expect((await getChat(cookie, chats + '?thread=' + newId('ath'))).status).toBe(404)
        const previous = await getChat(cookie, thread)
        expect(previous.status).toBe(200)
        expect(await previous.json()).toMatchObject({ messages: expect.arrayContaining(messages) })
        expect((await post(thread, { message: 'A conversation revision is required' })).status).toBe(422)
        expect((await readEvents(await post(thread, { message: 'Continue the previous conversation' }, undefined, etagOf(previous)))).at(-1))
          .toEqual({ type: 'done' })
        expect(await (await getChat(cookie, chats + '?thread=' + fresh.id)).json()).toEqual({ messages: [] })
        expect(await (await getChat(cookie, collection)).json()).toMatchObject({ current: { id: existing.id }, items: expect.arrayContaining([fresh]) })

        const longerHistory = [
          { role: 'user', content: 'Old purchase approval topic' }, { role: 'assistant', content: 'Use an approval step.' },
          ...Array.from({ length: 6 }, (_value, index) => [
            { role: 'user', content: 'Recent question ' + index }, { role: 'assistant', content: 'Recent response ' + index },
          ]).flat(),
        ]
        await pool.query(`UPDATE core.ai_threads SET messages = $3::jsonb
          WHERE tenant_id = $1 AND id = $2`, [tenantId, fresh.id, longerHistory])
        const longThread = chats + '?thread=' + fresh.id
        const stored = await getChat(cookie, longThread)
        expect(await stored.json()).toEqual({ messages: longerHistory })
        expect((await readEvents(await post(longThread, { message: 'Where was the purchase approval?' }, undefined, etagOf(stored)))).at(-1))
          .toEqual({ type: 'done' })
        const sentHistory = chat.mock.lastCall?.[1].messages.slice(2, -1) ?? expect.unreachable('Expected the model request')
        expect(sentHistory[0]).toMatchObject({ role: 'user', content: expect.stringContaining('Use an approval step.') })
        expect(sentHistory.slice(1)).toEqual(longerHistory.slice(-12))
        expect(await (await getChat(cookie, longThread)).json()).toMatchObject({ messages: expect.arrayContaining(longerHistory) })

        const providerCalls = chat.mock.calls.length
        await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":0}' WHERE id = 'realtime-test'")
        const denied = await readEvents(await post(edits, { instruction: 'Add contact' }))
        expect(denied.at(-1)).toEqual({ type: 'error', code: 'quota.ai_tokens' })
        expect(chat).toHaveBeenCalledTimes(providerCalls)

        const { base: generation, transaction, preview } = v.object({
          base: v.object({ pageId: v.string(), locale: v.string(), mode: v.enum(['single', 'wizard']) }),
          transaction: v.object({ txId: v.string() }).passthrough(), preview: v.unknown(),
        }).parse(generated[1])
        const destination = { title: 'Contact intake', workspaceId }
        const from = (base = generation) => ({ aiProposal: { base, transaction } })
        const approve = (source = from()) => fetch(base + '/forms', {
          method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json',
            'Idempotency-Key': 'approved-ai-form' },
          body: JSON.stringify({ ...destination, from: source }),
        })
        await permissions(['forms:create', 'forms:read'])
        expect((await approve()).status).toBe(403)
        await permissions(configured)
        expect((await approve(from({ ...generation, pageId: newId('pg') }))).status).toBe(422)
        rewriteProposal = true
        expect((await approve()).status).toBe(409)
        rewriteProposal = false
        expect(await pool.query('SELECT id, draft_rev, draft_schema FROM core.forms WHERE tenant_id = $1', [tenantId])).toEqual(initial)
        expect(await pool.query('SELECT op_id FROM core.form_ops WHERE tenant_id = $1', [tenantId])).toEqual([])

        const results = await Promise.all([approve(), approve()])
        expect(results.map(item => item.status)).toEqual([201, 201])
        const [created, repeated] = await Promise.all(results.map(item => item.json()))
        expect(created).toEqual(repeated)
        expect(created).toMatchObject({ title: destination.title, workspaceId, draftRev: 1 })
        const createdId = v.object({ id: v.string() }).parse(created).id
        expect(await pool.query('SELECT draft_schema FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, createdId]))
          .toEqual([{ draft_schema: preview }])
        expect(await pool.query('SELECT tx_id, source, rev::text, inverse FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2', [tenantId, createdId]))
          .toEqual([{ tx_id: transaction.txId, source: 'ai', rev: '1', inverse: [{ kind: 'node.delete', nodeId: expect.stringMatching(/^nd_/u) }] }])
        expect(await pool.query(`SELECT tx_id, response->>'rev' AS rev FROM core.form_transactions WHERE tenant_id = $1 AND form_id = $2`, [tenantId, createdId]))
          .toEqual([{ tx_id: transaction.txId, rev: '1' }])
        expect(await pool.query('SELECT id FROM core.forms WHERE tenant_id = $1', [tenantId])).toHaveLength(2)
        expect(await pool.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2`, [tenantId, createdId]))
          .toEqual([{ type: 'form.created' }])
        expect(chat).toHaveBeenCalledTimes(providerCalls)

        await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":200000}' WHERE id = 'realtime-test'")
        const nodes = v.object({ nodes: v.record(v.unknown()) }).parse(preview).nodes
        const rule = { nodeId: Object.keys(nodes)[0], rev: 1, setting: 'visible', instruction: 'Show the contact field.' }
        const rulePath = '/forms/' + createdId + '/ai/rule'
        await permissions(['forms:edit', 'forms:read'])
        expect((await post(rulePath, rule)).status).toBe(403)
        await permissions(['ai:use', 'forms:read'])
        expect((await post(rulePath, rule)).status).toBe(403)
        await permissions(configured)
        expect((await post('/forms/' + foreignForm + '/ai/rule', rule)).status).toBe(404)
        expect((await post(rulePath, { ...rule, rev: 0 })).status).toBe(409)
        expect((await post(rulePath, { ...rule, nodeId: newId('nd') })).status).toBe(422)
        expect(chat).toHaveBeenCalledTimes(providerCalls)
        const ruleResponse = await post(rulePath, rule)
        expect(ruleResponse.status).toBe(200)
        expect(ruleResponse.headers.get('Cache-Control')).toBe('no-store')
        expect(await ruleResponse.json()).toEqual({ rev: 1, expression: 'true', explanation: 'Always true.' })
        expect(await pool.query('SELECT draft_rev::text AS rev, draft_schema FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, createdId]))
          .toEqual([{ rev: '1', draft_schema: preview }])
        changedRuleDraft = createdId
        expect((await post(rulePath, rule)).status).toBe(409)
        expect(await pool.query("SELECT prompt_version FROM core.ai_jobs WHERE tenant_id = $1 AND feature = 'builder.rule' AND prompt_id = 'builder.rule'",
          [tenantId])).toEqual([{ prompt_version: 2 }, { prompt_version: 2 }])

        await pool.query(`UPDATE core.forms SET draft_schema = jsonb_set(draft_schema, '{settings,locales}', '["en","tr","de"]')
          WHERE tenant_id = $1 AND id = $2`, [tenantId, createdId])
        await pool.query(`UPDATE core.tenants SET settings = jsonb_set(settings, '{ai,glossary}', $2::text::jsonb) WHERE id = $1`,
          [tenantId, JSON.stringify([{ source: 'Contact', target: 'İletişim', locale: 'tr' }])])
        const readTranslatedDraft = () => pool.query('SELECT draft_rev::text AS rev, draft_schema FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, createdId])
        const original = await readTranslatedDraft()
        const sourceId = JSON.stringify(['nodes', rule.nodeId, 'label'])
        const translate = { rev: 2, sourceIds: [sourceId], targetLocales: ['tr', 'de'] }
        const translatePath = '/forms/' + createdId + '/ai/translate'
        const callsBeforeTranslation = chat.mock.calls.length
        await permissions(['ai:use', 'forms:read'])
        expect((await post(translatePath, translate)).status).toBe(403)
        await permissions(['forms:edit', 'forms:read'])
        expect((await post(translatePath, translate)).status).toBe(403)
        await permissions(configured)
        expect((await post('/forms/' + foreignForm + '/ai/translate', translate)).status).toBe(404)
        expect((await post(translatePath, { ...translate, rev: 1 })).status).toBe(409)
        expect((await post(translatePath, { ...translate, targetLocales: ['en'] })).status).toBe(422)
        expect((await post(translatePath, { ...translate, sourceIds: ['missing'] })).status).toBe(422)
        expect(chat).toHaveBeenCalledTimes(callsBeforeTranslation)

        const suggestion = await post(translatePath, translate)
        const suggestionBody: unknown = await suggestion.json()
        expect(suggestion.status, JSON.stringify(suggestionBody)).toBe(200)
        expect(suggestion.headers.get('Cache-Control')).toBe('no-store')
        expect(suggestionBody).toEqual({ rev: 2, rows: [
          { id: sourceId, locale: 'tr', text: 'İletişim' }, { id: sourceId, locale: 'de', text: 'Kontakt' },
        ] })
        expect(await readTranslatedDraft()).toEqual(original)
        changedTranslationDraft = createdId
        expect((await post(translatePath, translate)).status).toBe(409)
        expect(chat).toHaveBeenCalledTimes(callsBeforeTranslation + 3)
        expect(await pool.query("SELECT prompt_version FROM core.ai_jobs WHERE tenant_id = $1 AND feature = 'builder.translate' AND prompt_id = 'builder.translate'",
          [tenantId])).toEqual([{ prompt_version: 1 }, { prompt_version: 1 }, { prompt_version: 1 }])

        const review = { rev: 3, locale: 'en' }
        const reviewPath = '/forms/' + createdId + '/ai/lint'
        const callsBeforeReview = chat.mock.calls.length
        await permissions(['ai:use', 'forms:read'])
        expect((await post(reviewPath, review)).status).toBe(403)
        await permissions(['forms:edit', 'forms:read'])
        expect((await post(reviewPath, review)).status).toBe(403)
        await permissions(configured)
        expect((await post('/forms/' + foreignForm + '/ai/lint', review)).status).toBe(404)
        expect((await post(reviewPath, { ...review, rev: 2 })).status).toBe(409)
        expect((await post(reviewPath, { ...review, locale: 'it' })).status).toBe(422)
        expect(chat).toHaveBeenCalledTimes(callsBeforeReview)
        const beforeReview = await readTranslatedDraft()
        const reviewed = await post(reviewPath, review)
        const reviewBody: unknown = await reviewed.json()
        expect(reviewed.status, JSON.stringify(reviewBody)).toBe(200)
        expect(reviewed.headers.get('Cache-Control')).toBe('no-store')
        expect(reviewBody).toEqual({ rev: 3, suggestions: [
          { id: 'review-1', nodeId: rule.nodeId, category: 'clarity', severity: 'info', message: 'Explain what contact means.',
            ops: [{ kind: 'node.set', nodeId: rule.nodeId, path: ['label', 'en'], value: 'Contact name' }] },
          { id: 'review-2', nodeId: rule.nodeId, category: 'privacy', severity: 'info', message: 'Review privacy wording.' },
          { id: 'review-3', nodeId: rule.nodeId, category: 'validation', severity: 'info', message: 'Provide instructions if the field is required.' },
        ] })
        expect(await readTranslatedDraft()).toEqual(beforeReview)
        changedReviewDraft = createdId
        expect((await post(reviewPath, review)).status).toBe(409)
        expect(await pool.query("SELECT prompt_version FROM core.ai_jobs WHERE tenant_id = $1 AND feature = 'builder.lint' AND prompt_id = 'builder.lint'",
          [tenantId])).toEqual([{ prompt_version: 1 }, { prompt_version: 1 }])

        const quota = createAiQuota(database)
        const slots = await Promise.all(Array.from({ length: 4 }, () => quota.reserve({ tenantId, requestId: newId('req') },
          { provider: provider + '/chat', model: 'fixture' }, {
            feature: 'builder.generate', messages: [{ role: 'user', content: 'Fixture reservation' }], stream: true, maxOutputTokens: 1,
          })))
        try {
          const calls = chat.mock.calls.length
          const busyStream = await readEvents(await post(edits, { instruction: 'Add contact' }))
          expect(busyStream.at(-1)).toEqual({ type: 'error', code: 'ai.busy' })
          const busyResponse = await post(reviewPath, { ...review, rev: 4 })
          expect(busyResponse.status).toBe(429)
          expect(await busyResponse.json()).toMatchObject({ code: 'ai.busy' })
          expect(chat).toHaveBeenCalledTimes(calls)
        } finally {
          await Promise.all(slots.map(slot => slot.settle({ status: 'cancelled', usage: { inputTokens: 0, outputTokens: 0 } })))
        }
      } finally { await server.stop() }
    } finally { await kernel.stop() }
  })
}, 35_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses the assigned draft for AI suggestions and rejects a moved draft',
  { timeout: 25_000 }, async () => {
    await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const masterKey = Buffer.alloc(32, 142)
      const { database: primary, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
      const [original] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspace = v.string().parse(original?.workspace_id)
      const assign = (next: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, next])
      await assign('dedicated:builder-draft')
      await source.query("UPDATE core.roles SET permissions = ARRAY['ai:use','forms:read','forms:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      await source.query(`INSERT INTO core.plugin_installations (plugin_id,version,status,trust,manifest)
        VALUES ($1,'1.0.0','installed','core','{}')`, [fieldPlugin])
      await source.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, fieldPlugin])
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      const base = emptySchema('en')
      const nodeId = newId('nd')
      const schema = (label: string) => ({ ...base, pages: base.pages.map(page => ({ ...page, children: [nodeId] })),
        nodes: { [nodeId]: { id: nodeId, kind: 'field', type: fieldPlugin + '/text', key: 'name', typeVersion: 1,
          label: { en: label }, props: {}, layout: { span: 12 } } } })
      await source.query("UPDATE core.forms SET title = 'Retained draft title', draft_schema = $3 WHERE tenant_id = $1 AND id = $2",
        [tenantId, formId, schema('Retained draft field')])
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Live assigned draft','draft',$4,'fixture')`, [formId, tenantId, workspace, schema('Live assigned field')])
      const database = identityDatabase(target)
      const kernel = await createWrongformKernel({ directory: process.cwd(), database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string' }
        kernel.registries.fields.registerForReload(fieldPlugin, field)
        let move = false
        const prompts: string[] = []
        const chat = vi.fn(async function* (_scope: { tenantId: string }, input: AiChatRequest): AsyncIterable<AiChunk> {
          prompts.push(JSON.stringify(input.messages))
          if (move) await assign('shared')
          if (input.feature === 'builder.rule') {
            yield { type: 'text', delta: '{"expression":"true","explanation":"Always true."}' }
          } else {
            yield { type: 'text', delta: 'A response about this form.' }
          }
          yield { type: 'done' }
        })
        const sessions = createIdentitySessions(primary, { masterKey })
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: createBuilderAiRoutes(kernel, { chat }, {
            async read(id, authority, run) {
              const [tenant] = await authority.query('SELECT db_target FROM core.tenants WHERE id = $1', [id])
              return tenant?.db_target === 'dedicated:builder-draft' ? database.withTenant(id, run, { snapshot: true }) : run(authority)
            },
          }) })
        const post = (feature: string, body: object) => app.fetch(new Request(`https://forms.example.test/api/v1/forms/${formId}/ai/${feature}`, {
          method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' }, body: JSON.stringify(body),
        }))
        const rule = { nodeId, rev: 0, setting: 'visible', instruction: 'Show the name field.' }
        const proposed = await post('rule', rule)
        expect(proposed.status).toBe(200)
        expect(await proposed.json()).toMatchObject({ expression: 'true', rev: 0 })
        expect(prompts[0]).toContain('Live assigned draft')
        expect(prompts[0]).not.toContain('Retained draft')
        const events = await readEvents(await post('chat', { message: 'Tell me about this form' }))
        expect(events.at(-1)).toEqual({ type: 'done' })
        move = true
        const stale = await post('rule', rule)
        expect(stale.status).toBe(409)
        expect(await stale.json()).toMatchObject({ code: 'conflict.stale' })
        await assign('dedicated:builder-draft')
        const staleChat = await readEvents(await post('chat', { message: 'Tell me about this form' }))
        expect(staleChat.at(-1)).toEqual({ type: 'error', code: 'conflict.stale' })
        expect(await target.query('SELECT draft_rev::text AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId]))
          .toEqual([{ rev: '0' }])
      } finally { await kernel.stop() }
    }))
  })
