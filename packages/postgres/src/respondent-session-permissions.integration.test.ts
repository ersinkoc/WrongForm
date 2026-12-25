import { v } from '@oxog/vld'
import { choicePropsSchema, createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations,
  systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createMapService, createRespondentClockRoute, createRespondentDatasetRoute, createRespondentDataSourceRoute, createRespondentDraftRoute,
  createRespondentLocaleRoute, createRespondentMapRoutes, createRespondentReadRoute, createRespondentRemoteValidatorRoute, createRespondentStartRoute,
  createRespondentSubmitRoute, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = new URL('https://wrongform.test')
const plugin = 'respondent-boundary-fixture'
const validatorId = plugin + '/validate-answer'
const sourceName = 'locations'
const dataset = { kind: 'dataset', datasetKey: 'locations', valueColumn: 'code', labelColumn: 'label' }
const started = v.object({
  sessionToken: v.string(),
  bootstrap: v.object({ session: v.object({ id: v.string() }) }),
})

function requests(sessionId: string, pageId: string, answer: string) {
  const values = { answer }
  const base = `/sessions/${sessionId}`
  return {
    read: { path: base },
    locale: { path: base + '/locale', method: 'PATCH', body: { locale: 'tr' } },
    draft: { path: base + '/draft', method: 'PUT', body: { pageId, values } },
    clock: { path: base + '/clock', method: 'POST', body: { pageId } },
    mapTile: { path: base + '/map/tile', method: 'POST', body: { z: 0, x: 0, y: 0 } },
    mapSearch: { path: base + '/map/search', method: 'POST', body: { text: answer } },
    validator: { path: base + '/remote-validate', method: 'POST', body: { validatorId, path: ['answer'], params: { candidate: answer } } },
    options: { path: base + `/data-sources/${plugin}/${sourceName}`, method: 'POST', body: { path: ['location'], params: {} } },
    dataset: { path: base + '/data-sources/core/dataset', method: 'POST', body: { path: ['office'], q: '', values: {} } },
    submit: { path: base + '/submit', method: 'POST', body: { values, visitedPages: [pageId], clientDurationMs: 1 } },
  }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps form reads, validation and submissions inside the issuing respondent session', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['tenancy'])
    const masterKey = Buffer.alloc(32, 195)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('respondent-boundaries','Respondent roles','{}')")
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status)
        VALUES ($1,'1.0.0','core','{}','installed')`, [plugin])
      const text = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string', valueSchema: () => v.string(), usesMap: () => true }
      const choice = { ...text, name: 'choice', propsSchema: choicePropsSchema }
      kernel.registries.fields.registerForReload(plugin, text)
      kernel.registries.fields.registerForReload(plugin, choice)
      const validated: Array<{ tenantId: string; actorId: string | undefined }> = []
      const fetched: Array<{ tenantId: string; actorId: string | undefined }> = []
      const labels = new Map<string, string>()
      const validator = {
        name: 'validate-answer', paramsSchema: v.strictObject({ candidate: v.string().min(1) }), timeoutMs: 1_000, cacheTtlSeconds: 0,
        async run(_params: unknown, { tenantId }: { tenantId: string }) {
          validated.push({ tenantId, actorId: kernel.requests.require().actor?.id })
          return { valid: true, data: { label: labels.get(tenantId) ?? expect.unreachable('Expected the organization label') } }
        },
      }
      const source = {
        name: sourceName, static: true, paramsSchema: v.strictObject({}), cacheTtlSeconds: 0,
        async fetch(_params: unknown, { tenantId }: { tenantId: string }) {
          fetched.push({ tenantId, actorId: kernel.requests.require().actor?.id })
          return [{ value: 'primary', label: { en: labels.get(tenantId) ?? expect.unreachable('Expected the organization label') } }]
        },
      }
      kernel.registries.remoteValidators.registerForReload(plugin, validator)
      kernel.registries.dataSources.registerForReload(plugin, source)
      const mapRequests: string[] = []
      const maps = createMapService({ version: '1.0.0', publicUrl: publicUrl.href, config: {}, provider: {
        name: 'fixture', configSchema: v.strictObject({}), attribution: () => ({ text: 'Fixture map' }), maxZoom: () => 2,
        tileUrl: ({ z, x, y }) => `https://map.example.test/${z}/${x}/${y}`,
        search: () => ({ minIntervalMs: 0, url: ({ text: query }) => 'https://map.example.test/search?q=' + encodeURIComponent(query),
          places: () => [{ label: 'Place', latitude: 1, longitude: 2 }] }),
      }, fetch: async url => {
        mapRequests.push(url)
        return url.includes('/search') ? Response.json([]) : new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))
      } })
      const active = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) =>
        (id === plugin && candidate === null) || kernel.isCurrentPlugin?.(id, candidate) === true }
      const runtime = { database, kernel: active }
      const identity = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: identity, resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [createRespondentStartRoute(runtime), createRespondentReadRoute(runtime), createRespondentLocaleRoute(runtime),
          createRespondentDraftRoute({ database, requests: kernel.requests }), createRespondentClockRoute({ database, requests: kernel.requests }),
          ...createRespondentMapRoutes({ database, kernel: active, maps }), createRespondentRemoteValidatorRoute(runtime),
          createRespondentDatasetRoute(runtime), createRespondentDataSourceRoute(runtime),
          createRespondentSubmitRoute({ ...runtime, masterKey, publicUrl, guard: () => 'allow' })],
      })
      async function send({ path, method = 'GET', body }: { path: string; method?: string; body?: object }, status: number, headers?: Record<string, string>) {
        const response = await app.fetch(new Request(new URL('/api/public/v1' + path, publicUrl), { method,
          headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
          ...(body && { body: JSON.stringify(body) }),
        }), '192.0.2.21')
        const code = response.status === status ? '' : v.object({ code: v.string() }).safeParse(await response.json()).data?.code
        expect(response.status, `${method} ${path} ${code ?? ''}`).toBe(status)
        return response
      }
      async function seedOrganization(slug: string, officeLabel: string) {
        const tenantId = newId('tnt')
        const workspaceId = newId('ws')
        const formId = newId('frm')
        const versionId = newId('fv')
        const ownerId = newId('usr')
        const ownerRole = newId('rol')
        const dataId = newId('ds')
        const answer = newId('nd')
        const location = newId('nd')
        const office = newId('nd')
        const base = emptySchema('en')
        const pageId = base.pages[0]?.id ?? expect.unreachable('Expected a page')
        const field = { kind: 'field', typeVersion: 1, layout: { span: 12 }, props: {} }
        const schema = { ...base, settings: { ...base.settings, locales: ['en', 'tr'], saveAndResume: { enabled: true, emailLink: false, ttlDays: 2 } },
          pages: [{ id: pageId, children: [answer, location, office] }],
          nodes: {
            [answer]: { ...field, id: answer, type: plugin + '/text', key: 'answer', logic: { required: true },
              validations: [{ id: validatorId, params: { candidate: { $expr: 'answer' } } }] },
            [location]: { ...field, id: location, type: plugin + '/choice', key: 'location',
              props: { optionsSource: { kind: 'dataSource', id: plugin + '/' + sourceName, params: {} } } },
            [office]: { ...field, id: office, type: plugin + '/choice', key: 'office', props: { optionsSource: dataset } },
          },
        }
        labels.set(tenantId, officeLabel)
        await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status)
          VALUES ($1,$2,$2,'respondent-boundaries','active')`, [tenantId, slug])
        await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3)', [workspaceId, tenantId, slug])
        await pool.query('INSERT INTO core.users (id,email,name) VALUES ($1,$2,$3)', [ownerId, `owner@${slug}.example.test`, slug])
        await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,'owner','Owner',$3,true)",
          [ownerRole, tenantId, systemRolePermissions.owner])
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
          [newId('mem'), tenantId, ownerId, ownerRole])
        await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
          VALUES ($1,$2,$3,'intake',$4,'published',$5,$6)`, [formId, tenantId, workspaceId, slug, schema, ownerId])
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,$4,'fixture',$5,0,$6)`, [versionId, tenantId, formId, schema, { [plugin]: '1.0.0' }, ownerId])
        await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, versionId])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
        await pool.query(`INSERT INTO core.datasets (id,tenant_id,key,name,columns,row_key_column,active_version,row_count)
          VALUES ($1,$2,'locations','Locations',$3,'code',1,1)`, [dataId, tenantId,
          [{ key: 'code', label: 'Code', type: 'string' }, { key: 'label', label: 'Label', type: 'string' }]])
        await pool.query('INSERT INTO core.dataset_versions (tenant_id,dataset_id,version,row_count) VALUES ($1,$2,1,1)', [tenantId, dataId])
        await pool.query("INSERT INTO core.dataset_rows (tenant_id,dataset_id,version,row_key,data) VALUES ($1,$2,1,'main',$3)",
          [tenantId, dataId, { code: 'main', label: officeLabel }])
        await pool.query("INSERT INTO core.dataset_search (tenant_id,dataset_id,version,column_key,row_key,search_text) VALUES ($1,$2,1,'label','main',$3)",
          [tenantId, dataId, officeLabel.toLowerCase()])
        const owner = await identity.issue(ownerId, { mfaSatisfied: true })
        await identity.switchTenant(owner, tenantId)
        const ownerProof = { cookie: sessionCookies(owner).map(value => value.split(';', 1)[0]).join('; '), 'X-WF-CSRF': owner.csrfToken }
        const start = { path: '/sessions', method: 'POST', body: { link: { tenantSlug: slug, slug: 'intake' } } }
        async function open() {
          const response = await send(start, 201, { 'X-WF-Form-Version': versionId })
          expect(response.headers.get('cache-control')).toBe('no-store')
          const payload: unknown = await response.json()
          expect(payload).toMatchObject({ bootstrap: { form: { id: formId, versionId }, session: { locale: 'en' } } })
          const { sessionToken, bootstrap: { session: { id } } } = started.parse(payload)
          return { id, proof: { Authorization: 'Bearer ' + sessionToken } }
        }
        return { tenantId, formId, versionId, ownerProof, pageId, label: officeLabel, start, respondent: await open(), sibling: await open() }
      }

      const north = await seedOrganization('north-filling', 'North Office')
      const south = await seedOrganization('south-filling', 'South Office')
      for (const [current, foreign] of [[north, south], [south, north]] as const) {
        await send(current.start, 409, { 'X-WF-Form-Version': foreign.versionId })
        const { respondent, sibling, ownerProof, pageId, label, tenantId, formId, versionId } = current
        const local = requests(respondent.id, pageId, label)
        for (const entry of Object.values(local)) {
          for (const proof of [ownerProof, sibling.proof, foreign.respondent.proof]) {
            const denied = await send(entry, 401, proof)
            expect(await denied.json()).toMatchObject({ code: 'auth.unauthenticated' })
          }
        }
        expect(mapRequests.filter(url => url.endsWith(encodeURIComponent(label)))).toEqual([])
        expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await pool.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await (await send(local.locale, 200, respondent.proof)).json()).toMatchObject({
          session: { id: respondent.id, locale: 'tr' }, form: { id: formId, versionId },
        })
        await send(local.draft, 204, respondent.proof)
        expect(await (await send(local.read, 200, respondent.proof)).json()).toMatchObject({
          session: { id: respondent.id, locale: 'tr' }, draft: { pageId, values: { answer: label } },
        })
        expect(await (await send(local.clock, 200, respondent.proof)).json()).toEqual({ formMs: null, pageMs: null })
        expect((await send(local.mapTile, 200, respondent.proof)).headers.get('content-type')).toBe('image/png')
        expect(await (await send(local.mapSearch, 200, respondent.proof)).json()).toEqual({ places: [{ label: 'Place', latitude: 1, longitude: 2 }] })
        const other = await send({ path: `/sessions/${sibling.id}` }, 200, sibling.proof)
        const untouched: unknown = await other.json()
        expect(untouched).toMatchObject({ session: { id: sibling.id, locale: 'en' } })
        expect(untouched).not.toHaveProperty('draft')
        expect(await (await send(local.validator, 200, respondent.proof)).json()).toMatchObject({ valid: true, data: { label } })
        expect(await (await send(local.options, 200, respondent.proof)).json()).toEqual([{ value: 'primary', label: { en: label } }])
        expect(await (await send(local.dataset, 200, respondent.proof)).json()).toEqual([{ value: 'main', label: { en: label } }])
        const receipt = await send(local.submit, 200, respondent.proof)
        const { submissionId } = v.object({ submissionId: v.string() }).parse(await receipt.json())
        expect(await pool.query('SELECT id, form_id, form_version_id, session_id, "values" FROM core.submissions WHERE tenant_id = $1', [tenantId]))
          .toEqual([{ id: submissionId, form_id: formId, form_version_id: versionId, session_id: respondent.id,
            values: { answer: label, location: null, office: null } }])
        expect(await pool.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId])).toEqual([])
      }
      const actors = [north, south].map(({ tenantId, respondent }) => ({ tenantId, actorId: respondent.id }))
      expect(fetched).toEqual(actors)
      expect(validated).toEqual(actors.flatMap(actor => [actor, actor]))
    } finally { await kernel.stop() }
  })
})
