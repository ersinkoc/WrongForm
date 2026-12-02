import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentRemoteValidatorRoute, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('runs only pinned respondent rules with scoped paths, trusted constants and a deadline', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 132)
    const { database, tenantId, formId, cookie } = await seedRealtimeForm(pool, masterKey)
    const pluginId = 'validator-fixture'
    const validatorId = pluginId + '/eligible'
    const older = newId('fv')
    const newer = newId('fv')
    const base = emptySchema('tr')
    const group = newId('nd')
    const section = newId('nd')
    const code = newId('nd')
    const other = newId('nd')
    const node = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 }, label: { tr: 'Kod' } }
    const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: [group, other] })), nodes: {
      [group]: { ...node, id: group, kind: 'repeat', type: 'core-fields/repeat', key: 'team', children: [section], props: { max: 3 } },
      [section]: { ...node, id: section, kind: 'section', type: 'core-fields/section', children: [code] },
      [code]: { ...node, id: code, key: 'code', validations: [{ id: validatorId, params: { candidate: { $expr: 'code' }, region: 'TR' } }] },
      [other]: { ...node, id: other, key: 'other' },
    } }
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ($1,'1.0.0','core','{}','installed')`, [pluginId])
    await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, pluginId])
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$3,$4,1,$5::jsonb,'fixture',$7::jsonb,0,'test'), ($2,$3,$4,2,$6::jsonb,'fixture','{}',0,'test')
    `, [older, newer, tenantId, formId, schema, base, { [pluginId]: '1.0.0' }])
    const publish = (version: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
    await publish(older)
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing fixture link')
    async function issue(expectedVersionId: string) {
      const result = await startRespondentSession({ database, location, expectedVersionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
      return result.kind === 'started' ? result : expect.unreachable('Expected a respondent session')
    }
    const original = await issue(older)
    await publish(newer)
    const current = await issue(newer)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const invocations: unknown[] = []
    let interrupted = false
    let loadedVersionAvailable = true
    const paramsSchema = v.strictObject({ candidate: v.string().min(1), region: v.literal('TR') })
    const validate = {
      name: 'eligible', paramsSchema, timeoutMs: 200, cacheTtlSeconds: 0,
      async run(params: v.infer<typeof paramsSchema>, { tenantId: tenant, locale, signal }: { tenantId: string; locale: string; signal: AbortSignal }) {
        invocations.push({ params, tenant, locale, actor: kernel.requests.require().actor })
        if (params.candidate === 'wait') {
          return new Promise<never>((_, reject) => signal.addEventListener('abort', () => {
            interrupted = true
            reject(signal.reason)
          }, { once: true }))
        }
        await pool.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2 FOR UPDATE NOWAIT',
          [tenantId, original.session.id])
        return params.candidate === 'approved' ? { valid: true, data: { jurisdiction: 'TR' } }
          : { valid: false, messageKey: 'fixture.invalid' }
      },
    }
    kernel.registries.remoteValidators.registerForReload(pluginId, validate)
    kernel.registries.remoteValidators.registerForReload(pluginId, { ...validate, name: 'unbound' })
    try {
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate() { throw new Error('Public forms must not use a management session') } },
        rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: [createRespondentRemoteValidatorRoute({ database, kernel: { ...kernel, isCurrentPlugin: id => id === pluginId && loadedVersionAvailable } })],
      })
      const input = { validatorId, path: ['team', 0, 'code'], params: { candidate: 'approved', region: 'TR' } }
      const send = (body: object, bearer: string | null = original.token, sessionId = original.session.id) => app.fetch(new Request(
        'https://forms.example.test/api/public/v1/sessions/' + sessionId + '/remote-validate', {
          method: 'POST', headers: { cookie, ...(bearer && { Authorization: 'Bearer ' + bearer }), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      ))
      expect((await send(input, null)).status).toBe(401)
      expect((await send(input, current.token)).status).toBe(401)
      expect((await send(input, current.token, current.session.id)).status).toBe(404)
      expect((await send({ ...input, validatorId: pluginId + '/unbound' })).status).toBe(404)
      expect((await send({ ...input, path: ['code'] })).status).toBe(404)
      expect((await send({ ...input, path: ['team', 3, 'code'] })).status).toBe(404)
      expect((await send({ ...input, path: ['team', '0', 'code'] })).status).toBe(422)
      expect((await send({ ...input, params: { candidate: 7 } })).status).toBe(422)
      expect((await send({ ...input, params: { ...input.params, region: 'US' } })).status).toBe(422)
      expect((await send({ ...input, params: { ...input.params, extra: true } })).status).toBe(422)
      expect(invocations).toEqual([])

      const result = await send({ ...input, params: { candidate: 'approved' } })
      expect(result.status).toBe(200)
      expect(result.headers.get('cache-control')).toBe('no-store')
      expect(await result.json()).toEqual({ status: 'done', valid: true, data: { jurisdiction: 'TR' } })
      expect(invocations).toEqual([{ params: input.params, tenant: tenantId, locale: 'tr', actor: { kind: 'respondent', id: original.session.id } }])
      expect(await (await send({ ...input, params: { candidate: 'declined' } })).json())
        .toEqual({ status: 'done', valid: false, data: null, messageKey: 'fixture.invalid' })
      expect((await send({ ...input, params: { candidate: 'wait' } })).status).toBe(503)
      expect(interrupted).toBe(true)

      loadedVersionAvailable = false
      expect((await send(input)).status).toBe(503)
      loadedVersionAvailable = true
      await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, pluginId])
      expect((await send(input)).status).toBe(503)
      await pool.query('UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, pluginId])
      await pool.query("UPDATE core.plugin_installations SET version = '2.0.0' WHERE plugin_id = $1", [pluginId])
      expect((await send(input)).status).toBe(503)
      expect(invocations).toHaveLength(3)
    } finally { await kernel.stop() }
  })
})
