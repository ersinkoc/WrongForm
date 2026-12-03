import { v } from '@oxog/vld'
import { choicePropsSchema, createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentDataSourceRoute, createSessionAuthenticator, createSubmissionDetailRoute,
  createSubmissionEditOptionsRoute, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('returns private options only for the published field source', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 139)
    const { database, tenantId, formId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const pluginId = 'choice-fixture'
    const id = pluginId + '/locations'
    const base = emptySchema('tr')
    const region = newId('nd')
    const city = newId('nd')
    const node = { kind: 'field', type: pluginId + '/select', typeVersion: 1, props: {}, layout: { span: 12 }, label: { tr: 'Yer' } }
    const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: [region, city] })), nodes: {
      [region]: { ...node, id: region, key: 'region' },
      [city]: { ...node, id: city, key: 'city', props: { optionsSource: { kind: 'dataSource', id, params: { region: 'region' } } } },
    } }
    const versionId = newId('fv')
    const newer = newId('fv')
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ($1,'1.0.0','core','{}','installed')`, [pluginId])
    await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, pluginId])
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$3,$4,1,$5::jsonb,'fixture',$7::jsonb,0,'test'), ($2,$3,$4,2,$6::jsonb,'fixture','{}',0,'test')
    `, [versionId, newer, tenantId, formId, schema, base, { [pluginId]: '1.0.0' }])
    const publish = (version: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
    await publish(versionId)
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing fixture link')
    const session = await startRespondentSession({ database, location, expectedVersionId: versionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
    if (session.kind !== 'started') return expect.unreachable('Expected a respondent session')
    await publish(newer)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const invocations: unknown[] = []
    const option = { value: '06', label: { tr: 'Ankara', en: 'Ankara' } }
    const paramsSchema = v.strictObject({ region: v.enum(['TR', 'bad', 'duplicate', 'too-many', 'too-large']) })
    const provider = {
      name: 'locations', paramsSchema, static: true, cacheTtlSeconds: 100,
      async fetch({ region }: v.infer<typeof paramsSchema>, { tenantId: tenant, locale }: { tenantId: string; locale: string }) {
        invocations.push({ region, tenant, locale, actor: kernel.requests.require().actor })
        if (region === 'bad') return [{ value: 6, label: { tr: 'Ankara' } }]
        if (region === 'duplicate') return [option, option]
        if (region === 'too-many') return Array.from({ length: 1_001 }, (_, index) => ({ ...option, value: String(index) }))
        if (region === 'too-large') return [{ ...option, label: { tr: 'Ş'.repeat(140_000) } }]
        return [option]
      },
    }
    kernel.registries.dataSources.registerForReload(pluginId, provider)
    kernel.registries.dataSources.registerForReload(pluginId, { ...provider, name: 'unbound' })
    try {
      const limiter = createRateLimiter(database, { secret: masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate() { throw new Error('Public forms must not use a management session') } },
        rateLimiter: limiter, routes: [createRespondentDataSourceRoute({ database, kernel: { ...kernel, isCurrentPlugin: owner => owner === pluginId } })],
      })
      const input = { path: ['city'], params: { region: 'TR' } }
      const send = (body: object, source = id, token: string | null = session.token) => app.fetch(new Request(
        'https://forms.example.test/api/public/v1/sessions/' + session.session.id + '/data-sources/' + source, {
          method: 'POST', headers: { cookie, ...(token && { Authorization: 'Bearer ' + token }), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      ))
      expect((await send(input, id, null)).status).toBe(401)
      expect((await send(input, pluginId + '/unbound')).status).toBe(404)
      expect((await send({ ...input, path: ['region'] })).status).toBe(404)
      expect((await send({ ...input, params: { region: 'TR', unbound: true } })).status).toBe(422)
      expect((await send({ ...input, params: { region: 'EE' } })).status).toBe(422)
      expect(invocations).toEqual([])
      const result = await send(input)
      expect(result.status).toBe(200)
      expect(result.headers.get('cache-control')).toBe('no-store')
      expect(await result.json()).toEqual([option])
      expect(invocations).toEqual([{ region: 'TR', tenant: tenantId, locale: 'tr', actor: { kind: 'respondent', id: session.session.id } }])
      for (const region of ['bad', 'duplicate', 'too-many', 'too-large']) {
        expect((await send({ ...input, params: { region } })).status).toBe(503)
      }
      await pool.query("UPDATE core.plugin_installations SET version = '2.0.0' WHERE plugin_id = $1", [pluginId])
      expect((await send(input)).status).toBe(503)
      expect(invocations).toHaveLength(5)
      await pool.query("UPDATE core.plugin_installations SET version = '1.0.0' WHERE plugin_id = $1", [pluginId])
      for (let consumed = invocations.length; consumed < 60; consumed++) {
        expect((await limiter.consume({ namespace: 'respondent-remote-session', subject: session.session.id, limit: 60, windowMs: 60_000 })).allowed).toBe(true)
      }
      expect((await send(input)).status).toBe(429)
      expect(invocations).toHaveLength(5)

      const field = { name: 'select', kind: 'field', version: 1, propsSchema: choicePropsSchema,
        exprType: 'string', valueSchema: () => v.string() }
      kernel.registries.fields.registerForReload(pluginId, field)
      const responseId = newId('sub')
      await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, session_id, link_id, "values", meta)
        VALUES ($1,$2,$3,$4,1,$5,$6,'{"region":"TR","city":"06"}','{"locale":"tr"}')`,
      [responseId, tenantId, formId, versionId, session.session.id, session.link.id])
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization service')
      const managementKernel = { ...kernel, isCurrentPlugin: (owner: string) => owner === pluginId }
      const management = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        rateLimiter: limiter, routes: [createSubmissionDetailRoute(managementKernel), createSubmissionEditOptionsRoute(managementKernel)],
      })
      const url = 'https://forms.example.test/api/v1/submissions/' + responseId
      const tag = (await management.fetch(new Request(url, { headers: { cookie } }))).headers.get('etag') ?? expect.unreachable('Missing response revision')
      const search = (body: object, etag = tag) => management.fetch(new Request(url + '/edit-options', {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'if-match': etag }, body: JSON.stringify(body),
      }))
      const editorInput = { path: ['city'], q: '', values: {} }
      expect((await search(editorInput, '"' + '0'.repeat(64) + '"')).status).toBe(409)
      expect((await search({ ...editorInput, params: { region: 'TR' } })).status).toBe(422)
      expect((await search({ ...editorInput, values: { region: 'EE' } })).status).toBe(422)
      const searchResult = await search(editorInput)
      expect(searchResult.status).toBe(200)
      expect(await searchResult.json()).toEqual([option])
      expect(invocations.at(-1)).toMatchObject({ region: 'TR', tenant: tenantId, locale: 'tr', actor: { kind: 'user' } })
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await search(editorInput)).status).toBe(403)
      expect(invocations).toHaveLength(6)
    } finally { await kernel.stop() }
  })
})
