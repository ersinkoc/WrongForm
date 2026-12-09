import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createWrongformKernel, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import { createHttpApp, createResponseKeyCheckRoute, createResponseKeyInitializationRoute, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('checks only the selected organization’s active response key and audits safe results', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 77)
    const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const directory = await mkdtemp(join(tmpdir(), 'wf-response-key-check-'))
    try {
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const sessions = createIdentitySessions(database, { masterKey })
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const keys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [createResponseKeyCheckRoute(kernel, keys), createResponseKeyInitializationRoute(kernel, keys)],
        })
        const address = 'https://forms.example.test/api/v1/tenant/response-encryption/check'
        const check = (csrf = csrfToken) => app.fetch(new Request(address, { method: 'POST', headers: { cookie, 'x-wf-csrf': csrf } }))
        const initialize = (csrf = csrfToken) => app.fetch(new Request(address.replace('/check', '/initialize'),
          { method: 'POST', headers: { cookie, 'x-wf-csrf': csrf } }))
        expect((await check()).status).toBe(403)
        expect((await initialize()).status).toBe(403)
        await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await check('invalid')).status).toBe(403)
        expect((await initialize('invalid')).status).toBe(403)
        const other = newId('tnt')
        await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
          SELECT $2, 'other-response-key', 'Other key', 'active', plan_id FROM core.tenants WHERE id = $1`, [tenantId, other])
        await database.withTenant(other, async tx => { (await keys.current(tx, other)).key.fill(0) })
        expect(await (await check()).json()).toEqual({ status: 'uninitialized' })
        expect(await pool.query('SELECT version FROM core.encryption_keys WHERE tenant_id = $1', [tenantId])).toEqual([])
        await pool.query("UPDATE core.tenants SET db_target = 'dedicated:key-fixture' WHERE id = $1", [tenantId])
        const requests = await Promise.all([initialize(), initialize()])
        for (const result of requests) {
          expect(result.status).toBe(200)
          expect(result.headers.get('cache-control')).toBe('no-store')
          expect(await result.json()).toEqual({ status: 'ready', version: 1 })
        }
        expect(await pool.query('SELECT version FROM core.encryption_keys WHERE tenant_id = $1', [tenantId])).toEqual([{ version: 1 }])
        expect(await pool.query(`SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.encryption_key_initialized'`, [tenantId]))
          .toEqual([{ data: { version: 1 } }])
        const checked = await check()
        expect(checked.headers.get('cache-control')).toBe('no-store')
        expect(await checked.json()).toEqual({ status: 'ready', version: 1 })
        await pool.query(`UPDATE core.encryption_keys SET wrapped_dek = decode('ff','hex') WHERE tenant_id = $1`, [tenantId])
        expect(await (await check()).json()).toEqual({ status: 'unavailable' })
        expect((await initialize()).ok).toBe(false)
        expect(await pool.query("SELECT encode(wrapped_dek, 'hex') AS ciphertext FROM core.encryption_keys WHERE tenant_id = $1", [tenantId]))
          .toEqual([{ ciphertext: 'ff' }])
        expect(await pool.query(`SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.encryption_key_checked' ORDER BY seq`, [tenantId]))
          .toEqual([{ data: { status: 'uninitialized' } }, { data: { status: 'ready', version: 1 } }, { data: { status: 'unavailable' } }])
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
