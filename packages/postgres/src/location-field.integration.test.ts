import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFileAccessRoutes, createFormPublicationRoutes, createHttpApp, createLocalStorage, createResponseExportJob, createResponseExportRoutes,
  createMapService, createRespondentDraftRoute, createRespondentMapRoutes, createRespondentReadRoute, createRespondentStartRoute, createRespondentSubmitRoute, createTenantAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://location-field.example.test'
const masterKey = Buffer.alloc(32, 51)
const plugins = [
  { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' },
  { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' },
  { id: 'map-osm', package: '@wrongform/plugin-map-osm', version: '0.1.0', trust: 'core' },
] as const
const directory = fileURLToPath(new URL('../../../deploy', import.meta.url))
const startedSchema = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }), map: v.unknown().optional() }) })
const created = v.object({ id: v.string() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('shows the installation map only to forms that use it and stores no exact point for an approximate field', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({
      directory, database, installationPool: pool, plugins: [...plugins],
      corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
    })
    const root = await mkdtemp(join(tmpdir(), 'wrongform-location-test-'))
    try {
      for (const { id } of plugins.slice(0, 2)) await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, id])
      await pool.query("UPDATE core.roles SET permissions = '{forms:publish,submissions:read,submissions:export}' WHERE id = $1", [roleId])
      const requested: string[] = []
      // The map belongs to the installation, so the organization does not enable the provider plugin.
      const maps = createMapService({ provider: kernel.registries.mapProviders.get('map-osm/osm'), version: '1.0.0', publicUrl: origin,
        config: { tileUrl: 'https://tiles.example.test/{z}/{x}/{y}.png', searchUrl: 'https://search.example.test/search', searchIntervalMs: 0 },
        fetch: async url => {
          requested.push(url)
          return url.startsWith('https://tiles.') ? new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))
            : Response.json([{ lat: '40.9903', lon: '29.0205', display_name: 'Kadıköy' }])
        } })
      const storage = { name: 'local', driver: createLocalStorage(root) }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing authorization')
      const routeOptions = { database, kernel, storage, masterKey, publicUrl: origin }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        security: { requests: kernel.requests, publicUrl: origin,
          authenticate: createTenantAuthenticator({ database, sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: [...createFormPublicationRoutes(kernel), createRespondentStartRoute({ database, kernel, maps }), createRespondentReadRoute({ database, kernel, maps }),
          ...createRespondentMapRoutes({ database, kernel, maps }), createRespondentDraftRoute({ database, requests: kernel.requests }),
          createRespondentSubmitRoute({ database, kernel, publicUrl: new URL(origin), masterKey, guard: () => 'allow',
            rejectedSpam: () => expect.unreachable('Unexpected spam'), failureLogger: { warn() {} } }),
          ...createResponseExportRoutes(routeOptions), ...createFileAccessRoutes(routeOptions)] })
      const account = { origin, cookie, 'x-wf-csrf': csrfToken }
      const get = (path: string, headers: Record<string, string> = account) => app.fetch(new Request(new URL(path, origin), { headers }))
      const post = (path: string, body: unknown, headers: Record<string, string> = account) => app.fetch(new Request(new URL(path, origin), {
        method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }))
      const site = newId('nd')
      const base = emptySchema('en')
      let rev = 5
      async function publish(props: object) {
        rev += 1
        const schema = { ...base, settings: { ...base.settings, antiAbuse: { pow: 'off', honeypot: false, minFillSeconds: 0 } },
          pages: base.pages.map(page => ({ ...page, children: [site] })),
          nodes: { [site]: { id: site, kind: 'field', type: 'core-fields/location', typeVersion: 1, key: 'site', props, layout: { span: 12 }, label: { en: 'Site' }, logic: { required: true } } } }
        await pool.query('UPDATE core.forms SET draft_schema = $3::jsonb, draft_rev = $4 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, schema, rev])
        const published = await post(`/api/v1/forms/${formId}/publish`, { expectedDraftRev: rev })
        expect(published.status, await published.clone().text()).toBe(201)
      }
      async function open() {
        const started = await post('/api/public/v1/sessions', { link: { tenantSlug: 'realtime-test', slug: 'realtime-form' }, locale: 'en' }, {})
        expect(started.status).toBe(201)
        const { sessionToken, bootstrap: { session: { id }, map } } = startedSchema.parse(await started.json())
        const path = `/api/public/v1/sessions/${id}`
        const proof = { authorization: `Bearer ${sessionToken}` }
        return { map, reopen: async () => (await get(path, proof)).json(),
          send: (part: string, body: unknown) => post(`${path}/${part}`, body, proof),
          submit: (value: unknown) => post(path + '/submit', { values: { site: value }, visitedPages: base.pages.map(page => page.id), clientDurationMs: 1 }, proof) }
      }
      const info = { attribution: { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }, maxZoom: 19, search: true }

      await publish({ showMap: false })
      const plain = await open()
      expect(plain.map).toBeUndefined()
      expect((await plain.send('map/tile', { z: 0, x: 0, y: 0 })).status).toBe(404)
      expect((await plain.send('map/search', { text: 'Kadıköy' })).status).toBe(404)
      expect(requested).toEqual([])
      for (const wrong of [{ latitude: 90.5, longitude: 0 }, { latitude: 0, longitude: -181 }, '41; ', null]) expect((await plain.submit(wrong)).status).toBe(422)
      expect((await plain.submit({ latitude: 41.00823456, longitude: 28.9784, accuracy: 7.6 })).status).toBe(200)

      await publish({ precision: 'approximate' })
      const mapped = await open()
      expect(mapped.map).toEqual(info)
      expect(await mapped.reopen()).toMatchObject({ map: info })
      const tile = await mapped.send('map/tile', { z: 3, x: 4, y: 2 })
      expect([tile.status, tile.headers.get('content-type'), tile.headers.get('cache-control')]).toEqual([200, 'image/png', 'no-store'])
      expect((await mapped.send('map/tile', { z: 1, x: 2, y: 0 })).status).toBe(422)
      expect((await mapped.send('map/search', { text: 'x' })).status).toBe(422)
      expect(await (await mapped.send('map/search', { text: 'Kadıköy' })).json()).toEqual({ places: [{ label: 'Kadıköy', latitude: 40.9903, longitude: 29.0205 }] })
      expect(requested).toEqual(['https://tiles.example.test/3/4/2.png', expect.stringContaining('https://search.example.test/search?q=')])
      // Another client may send the exact point. The server still stores the area only.
      expect((await mapped.submit({ latitude: 41.00823456, longitude: 28.9784, accuracy: 7.6 })).status).toBe(200)
      const rows = await pool.query('SELECT "values"->\'site\' AS site FROM core.submissions WHERE tenant_id = $1 ORDER BY number', [tenantId])
      expect(rows).toEqual([{ site: { latitude: 41.008235, longitude: 28.9784, accuracy: 8 } }, { site: { latitude: 41.005, longitude: expect.any(Number) } }])
      expect(JSON.stringify(rows[1])).not.toContain('28.9784')

      const accepted = await post(`/api/v1/forms/${formId}/exports`, { format: 'csv', columns: ['number', 'values.site'] })
      expect(accepted.status).toBe(202)
      const { id } = created.parse(await accepted.json())
      await createResponseExportJob({ database, kernel, storage, progress: false, report: () => expect.unreachable('Export cleanup failure') })
        .handle({ tenantId, exportId: id }, new AbortController().signal)
      const [header, first] = (await (await get(`/api/v1/exports/${id}/content?tenant=${tenantId}`)).text()).trim().split(/\r?\n/u)
      for (const label of ['Site · latitude', 'Site · longitude', 'Site · accuracy (m)']) expect(header).toContain(label)
      expect(first).toMatch(/41\.008235\D+28\.9784\D+8/u)
    } finally { await kernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})
