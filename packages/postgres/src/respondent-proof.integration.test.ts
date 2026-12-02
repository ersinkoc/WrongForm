import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { FormProofChallenge, FormProofFactory } from '@wrongform/kernel'
import { createHttpApp, createRespondentProofRoute, createRespondentStartRoute } from '@wrongform/server'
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

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('opens one form session with a solved proof and rejects replay and other publication scopes', async () => {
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
        security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: key }),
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
    } finally { await kernel.stop() }
  }) } finally { await rm(directory, { recursive: true, force: true }) }
}, 15_000)
