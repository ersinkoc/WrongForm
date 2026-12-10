import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import { createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePools, FormProofChallenge, FormProofFactory, WrongformKernel } from '@wrongform/kernel'
import { createCustomDomainRouter, createHttpApp, createPluginAssets, createRespondentProofRoute, createRespondentStartRoute,
  createRuntimeLinkRoutes, loadBrowserAssets, loadRuntimeSpa, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const plugin = { id: 'antiabuse', package: '@wrongform/plugin-antiabuse', version: '0.1.0', trust: 'core' } as const
const challengeSchema = v.strictObject({ challenge: v.string(), difficulty: v.literal(16), expiresAt: v.string(), sig: v.string() })

function solve(challenge: FormProofChallenge) {
  const bytes = Buffer.alloc(20)
  Buffer.from(challenge.challenge, 'base64url').copy(bytes)
  for (let nonce = 0; nonce <= 0xffff_ffff; nonce++) {
    bytes.writeUInt32BE(nonce, 16)
    if (createHash('sha256').update(bytes).digest().readUInt32BE() >>> (32 - challenge.difficulty) === 0) return { ...challenge, nonce }
  }
  throw new Error('No matching nonce in the fixture')
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('opens scoped form sessions and keeps entry proofs separate across organization domains', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-form-proof-'))
  try { await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const key = Buffer.alloc(32, 117)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, key)
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    await symlink(fileURLToPath(new URL('../../../plugins/antiabuse/', import.meta.url)), join(directory, 'node_modules', plugin.package), 'junction')
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
      [plugin.id]: { package: plugin.package, version: plugin.version, trust: plugin.trust, permissions: ['storage:own'] },
    } }))
    const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: [plugin],
      corePackages: new Map([[plugin.id, plugin.package]]), enabledPluginIds: () => new Set([plugin.id]), hookLogger: { warn() {}, error() {} } })
    try {
      expect(kernel.plugins.status(plugin.id)).toEqual({ state: 'ready' })
      kernel.hooks.on(plugin, 'session.beforeStart', ({ request }, ctx) => {
        if (request.userAgent === 'blocked-fixture') ctx.veto('auth.forbidden', 'Blocked by fixture policy')
      })
      const factory = kernel.services.use('antiabuse.proof') as FormProofFactory
      const proof = factory(key)
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, customDomains: createCustomDomainRouter(database, new URL(origin)) },
        rateLimiter: createRateLimiter(database, { secret: key }),
        routes: [createRespondentProofRoute({ database, requests: kernel.requests, proof }), createRespondentStartRoute({ database, kernel, proof })],
      })
      const base = emptySchema('en')
      const first = newId('fv')
      const second = newId('fv')
      const off = newId('fv')
      const protectedSchema = { ...base, settings: { ...base.settings, antiAbuse: { ...base.settings.antiAbuse, pow: 'low' } } }
      await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'first','{}',0,'test'), ($5,$2,$3,2,$4::jsonb,'second','{}',0,'test'), ($6,$2,$3,3,$7::jsonb,'third','{}',0,'test')`,
      [first, tenantId, formId, protectedSchema, second, off, base])
      const setVersion = (id: string) => pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published'
        WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, id])
      await setVersion(first)
      const secretLink = Buffer.alloc(32, 31).toString('base64url')
      await pool.query(`INSERT INTO core.access_links (id, tenant_id, form_id, kind, token_hash, max_submissions, created_by)
        VALUES ($1,$2,$3,'single_use',$4,1,'test')`, [newId('lnk'), tenantId, formId, digestOpaqueToken(secretLink)])
      const locator = { tenantSlug: 'realtime-test', slug: 'realtime-form' }
      const route = `${origin}/api/public/v1/pow/challenge`
      const request = (url: string, init?: RequestInit) => app.fetch(new Request(url, init), '127.0.0.1')
      const challenge = (version: string) => request(`${route}?${new URLSearchParams(locator)}`, { headers: { 'X-WF-Form-Version': version } })
      const start = (link: typeof locator | { token: string }, pow?: ReturnType<typeof solve>, agent = 'fixture') => request(`${origin}/api/public/v1/sessions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'user-agent': agent }, body: JSON.stringify({ link, ...(pow && { pow }) }),
      })
      expect((await request(route)).status).toBe(422)
      expect((await challenge(newId('fv'))).status).toBe(409)
      const issued = await challenge(first)
      expect(issued.status).toBe(200)
      expect(issued.headers.get('Cache-Control')).toBe('no-store')
      const publicSolution = solve(challengeSchema.parse(await issued.json()))
      expect(await (await start(locator)).json()).toMatchObject({ status: 422, code: 'validation.pow_required' })
      expect(await (await start({ token: secretLink }, publicSolution)).json()).toMatchObject({ status: 422, code: 'validation.pow_invalid' })
      expect((await start(locator, publicSolution, 'blocked-fixture')).status).toBe(403)
      const results = await Promise.all([start(locator, publicSolution), start(locator, publicSolution)])
      expect(results.map(response => response.status).sort()).toEqual([201, 422])
      const secretChallenge = await request(route, { headers: { Authorization: `Bearer ${secretLink}`, 'X-WF-Form-Version': first } })
      expect(secretChallenge.status).toBe(200)
      const privateSolution = solve(challengeSchema.parse(await secretChallenge.json()))
      await setVersion(second)
      expect(await (await start({ token: secretLink }, privateSolution)).json()).toMatchObject({ status: 422, code: 'validation.pow_invalid' })
      expect(await pool.query('SELECT form_version_id FROM core.respondent_sessions WHERE tenant_id = $1', [tenantId])).toEqual([{ form_version_id: first }])
      await setVersion(off)
      expect((await challenge(off)).status).toBe(404)
      expect((await start(locator)).status).toBe(201)
      await setVersion(second)
      const otherTenant = newId('tnt')
      const otherWorkspace = newId('ws')
      const otherForm = newId('frm')
      const otherVersion = newId('fv')
      const otherToken = Buffer.alloc(32, 32).toString('base64url')
      await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other','Other','realtime-test','active')", [otherTenant])
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Other')", [otherWorkspace, otherTenant])
      await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by,current_version_id)
        VALUES ($1,$2,$3,'realtime-form','Other form','published',$4,'fixture',$5)`,
      [otherForm, otherTenant, otherWorkspace, protectedSchema, otherVersion])
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'other','{}',0,'fixture')`, [otherVersion, otherTenant, otherForm, protectedSchema])
      await pool.query(`INSERT INTO core.access_links (id,tenant_id,form_id,kind,token_hash,max_submissions,created_by)
        VALUES ($1,$2,$3,'single_use',$4,1,'fixture')`, [newId('lnk'), otherTenant, otherForm, digestOpaqueToken(otherToken)])
      for (const [id, hostname] of [[tenantId, 'first.example.test'], [otherTenant, 'other.example.test']] as const) {
        await pool.query(`INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
          VALUES ($1,$2,$3,$4,now())`, [newId('dom'), id, hostname, '0'.repeat(64)])
      }
      const firstDomain = 'https://first.example.test'
      const otherDomain = 'https://other.example.test'
      const proofPath = '/api/public/v1/pow/challenge'
      const publicPath = proofPath + '?' + new URLSearchParams(locator)
      const otherPublicPath = proofPath + '?' + new URLSearchParams({ ...locator, tenantSlug: 'other' })
      const otherHeaders = { Authorization: 'Bearer ' + otherToken, 'X-WF-Form-Version': otherVersion }
      expect((await request(otherDomain + publicPath)).status).toBe(404)
      expect((await request(firstDomain + otherPublicPath)).status).toBe(404)
      expect((await request(otherDomain + otherPublicPath, { headers: { 'X-WF-Form-Version': otherVersion } })).status).toBe(200)
      expect((await request(otherDomain + proofPath, { headers: otherHeaders })).status).toBe(404)
      const localProof = await request(firstDomain + publicPath, { headers: { 'X-WF-Form-Version': second } })
      const otherProof = await request(origin + proofPath, { headers: otherHeaders })
      expect(localProof.status).toBe(200)
      expect(otherProof.status).toBe(200)
      const firstSolution = solve(challengeSchema.parse(await localProof.json()))
      const otherSolution = solve(challengeSchema.parse(await otherProof.json()))
      const beginAt = (host: string, link: typeof locator | { token: string }, pow: ReturnType<typeof solve>) =>
        request(host + '/api/public/v1/sessions', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link, pow }),
        })
      for (const [host, link, solution] of [[firstDomain, locator, otherSolution], [origin, { token: otherToken }, firstSolution]] as const) {
        expect(await (await beginAt(host, link, solution)).json()).toMatchObject({ status: 422, code: 'validation.pow_invalid' })
      }
      expect(await pool.query('SELECT form_version_id FROM core.respondent_sessions WHERE tenant_id = $1', [otherTenant])).toEqual([])
      const beginFirst = () => beginAt(firstDomain, locator, firstSolution)
      const beginOther = () => beginAt(origin, { token: otherToken }, otherSolution)
      expect((await beginFirst()).status).toBe(201)
      expect((await beginOther()).status).toBe(201)
      expect((await beginFirst()).status).toBe(422)
      expect((await beginOther()).status).toBe(422)
      expect(await pool.query('SELECT form_version_id FROM core.respondent_sessions WHERE tenant_id = $1 AND form_version_id = $2',
        [tenantId, second])).toEqual([{ form_version_id: second }])
      expect(await pool.query('SELECT form_version_id FROM core.respondent_sessions WHERE tenant_id = $1',
        [otherTenant])).toEqual([{ form_version_id: otherVersion }])
      await checkBrowserProof({ database, kernel, proof, key, enable: () => setVersion(first), disable: () => setVersion(off) })
    } finally { await kernel.stop() }
  }) } finally { await rm(directory, { recursive: true, force: true }) }
}, 45_000)

interface WorkerHandle {
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  postMessage(value: { challenge: string; difficulty: number }): void
  terminate(): void
}

async function checkBrowserProof({ database, kernel, proof, key, enable, disable }: {
  readonly database: DatabasePools
  readonly kernel: WrongformKernel
  readonly proof: ReturnType<FormProofFactory>
  readonly key: Uint8Array
  readonly enable: () => Promise<unknown>
  readonly disable: () => Promise<unknown>
}) {
  const runtimeDirectory = fileURLToPath(new URL('../../../apps/runtime/dist/', import.meta.url))
  const shared = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
  const assets = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity, development: false })
  const runtime = await loadRuntimeSpa(runtimeDirectory, assets)
  const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: key }),
    routes: [shared.route, assets.route, runtime.route, ...createRuntimeLinkRoutes({ database, requests: kernel.requests, runtime }),
      createRespondentProofRoute({ database, requests: kernel.requests, proof }), createRespondentStartRoute({ database, kernel, proof })],
  })
  const server = await startServer({ mode: 'api', kernel, http: { app, hostname: '127.0.0.1', port: 0 }, async closeInfrastructure() {} })
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    const url = `http://127.0.0.1:${server.address?.port}/f/realtime-test/realtime-form`
    await enable()
    const messages: string[] = []
    let workerStarts = 0
    page.on('worker', () => { workerStarts++ })
    page.on('pageerror', error => messages.push(error.message))
    const issued: string[] = []
    page.on('response', async response => {
      if (new URL(response.url()).pathname === '/api/public/v1/pow/challenge' && response.status() === 200) {
        issued.push(challengeSchema.parse(await response.json()).sig)
      }
    })
    let submissions = 0
    await page.route('**/api/public/v1/sessions', async route => {
      if (route.request().method() === 'POST' && ++submissions === 1) {
        await route.fulfill({ status: 422, json: { code: 'validation.pow_invalid', requestId: 'fixture' } })
      } else await route.continue()
    })
    await page.goto(url)
    await browserExpect(page.locator('main.wf-respondent-form')).toBeVisible()
    expect(submissions).toBe(2)
    expect(new Set(issued).size).toBe(2)
    expect(messages).toEqual([])

    const worker = (await readdir(join(runtimeDirectory, 'assets'))).find(name => /^pow-worker-.+\.js$/u.test(name)) ?? expect.unreachable('Missing proof worker')
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const high = await page.evaluate(async path => {
      const browser = globalThis as typeof globalThis & { Worker: new (path: string, opts: { type: 'module' }) => WorkerHandle }
      const challenge = 'uMXS3-z5BhMgLTpHVGFuew'
      const started = performance.now()
      const worker = new browser.Worker(path, { type: 'module' })
      try {
        const nonce = await new Promise<unknown>((resolve, reject) => {
          worker.onmessage = event => resolve(event.data)
          worker.onerror = reject
          worker.postMessage({ challenge, difficulty: 20 })
        })
        return { nonce, elapsed: performance.now() - started }
      } finally { worker.terminate() }
    }, `/_runtime/assets/${worker}`)
    expect(high.nonce).toBe(1_145_621)
    expect(high.elapsed).toBeLessThan(3_000)
    process.stdout.write(JSON.stringify({ proofDifficulty: 20, workerElapsedMs: high.elapsed, cpuThrottle: 4 }) + '\n')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await disable()
    const afterProof = issued.length
    const afterWorkers = workerStarts
    await page.reload()
    await browserExpect(page.locator('main.wf-respondent-form')).toBeVisible()
    expect(submissions).toBe(3)
    expect(issued).toHaveLength(afterProof)
    expect(workerStarts).toBe(afterWorkers)
  } finally { await browser.close(); await server.stop() }
}
