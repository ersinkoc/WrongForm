import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import { createDatabasePools, defaultTenantSecurityPolicy, EventCatalog, newId, Outbox, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { connectRealtime, seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { postgresDriver } from './index.js'
import { launchInstallationCli, runInstallationCli } from './installation-cli-test-fixture.js'

const execute = promisify(execFile)
const ready = v.object({ mode: v.enum(['api', 'worker', 'all']), port: v.number().int().positive().nullable() })
const audit = { id: 'audit', package: '@wrongform/plugin-audit', version: '0.1.0', trust: 'core' } as const

async function docker(args: string[]): Promise<string> {
  const { stdout } = await execute('docker', args, { timeout: 12_000 })
  return stdout.trim()
}

async function waitForReady(process: ReturnType<typeof launchInstallationCli>) {
  const reported = vi.waitFor(() => {
    const line = process.stdout().split('\n')[0]
    expect(line, process.stderr()).toBeTruthy()
    return ready.parse(JSON.parse(line ?? ''))
  }, { timeout: 10_000, interval: 40 })
  return Promise.race([reported, process.result.then(({ code, stderr }) => {
    throw new Error(`Serve exited before readiness (${code}): ${stderr}`)
  })])
}

async function stop(process: ReturnType<typeof launchInstallationCli>, signal: NodeJS.Signals = 'SIGTERM') {
  if (process.child.exitCode === null && process.child.signalCode === null) process.child.kill(signal)
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([process.result, new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        process.child.kill('SIGKILL')
        reject(new Error('Serve did not shut down after the signal'))
      }, 7_000)
    })])
  } finally { clearTimeout(timeout) }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('rejects split runtime roles across same-named PostgreSQL databases', async () => {
  const containers: string[] = []
  async function startCluster() {
    const container = await docker(['run', '--rm', '-d', '--pull', 'never', '--tmpfs', '/var/lib/postgresql',
      '--env', 'POSTGRES_USER=wrongform', '--env', 'POSTGRES_PASSWORD=pool-test-owner',
      '--publish', '127.0.0.1::5432', 'postgres:19-alpine'])
    containers.push(container)
    const address = v.string().regex(/^127\.0\.0\.1:\d+$/u).parse(await docker(['port', container, '5432/tcp']))
    await vi.waitFor(() => docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'wrongform', '-d', 'wrongform']),
      { timeout: 9_000, interval: 100 })
    const pool = postgresDriver({ url: `postgres://wrongform:pool-test-owner@${address}/wrongform`, max: 1 })
    try {
      await pool.query("CREATE ROLE wrongform_app LOGIN NOINHERIT PASSWORD 'pool-test-app'")
      await pool.query("CREATE ROLE wrongform_platform LOGIN NOINHERIT BYPASSRLS PASSWORD 'pool-test-platform'")
    } finally { await pool.close() }
    return { url: `postgres://wrongform_app:pool-test-app@${address}/wrongform`,
      platformUrl: `postgres://wrongform_platform:pool-test-platform@${address}/wrongform`, poolSize: 1 }
  }
  try {
    const first = await startCluster()
    const second = await startCluster()
    const connect = (platformUrl: string) => createDatabasePools({ ...first, platformUrl }, postgresDriver)
    const colocated = await connect(first.platformUrl)
    await colocated.close()
    await expect(connect(second.platformUrl).then(async db => db.close())).rejects.toMatchObject({ code: 'db.database_mismatch' })
  } finally { await Promise.all(containers.map(container => docker(['stop', '-t', '1', container]))) }
}, 35_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('runs API, worker and combined modes with separate PostgreSQL login roles', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-serve-'))
  const children: ReturnType<typeof launchInstallationCli>[] = []
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('WRONGFORM_')))
  const start = (args: readonly string[], overrides: NodeJS.ProcessEnv = {}) => {
    const process = launchInstallationCli(['serve', ...args], undefined, { ...environment, ...overrides })
    children.push(process)
    return process
  }
  const run = (args: readonly string[], overrides: NodeJS.ProcessEnv = {}) =>
    runInstallationCli(['serve', ...args], undefined, { ...environment, ...overrides })
  let container: string | undefined
  try {
    container = await docker(['run', '--rm', '-d', '--pull', 'never', '--tmpfs', '/var/lib/postgresql',
      '--env', 'POSTGRES_USER=wrongform', '--env', 'POSTGRES_PASSWORD=serve-test-installer',
      '--publish', '127.0.0.1::5432', 'postgres:19-alpine'])
    const id = container
    const address = await docker(['port', id, '5432/tcp'])
    const port = v.string().regex(/^127\.0\.0\.1:\d+$/u).parse(address).split(':').at(-1)
    const url = (user: string, password: string, database = 'wrongform') => `postgres://${user}:${password}@127.0.0.1:${port}/${database}`
    const installer = url('wrongform', 'serve-test-installer')
    await vi.waitFor(() => docker(['exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'wrongform', '-d', 'wrongform']), { timeout: 9_000, interval: 100 })
    const pool = postgresDriver({ url: installer, max: 2 })
    try {
      await runCoreMigrations(pool)
      await pool.query("ALTER ROLE wrongform_app PASSWORD 'serve-test-app'")
      await pool.query("ALTER ROLE wrongform_platform PASSWORD 'serve-test-platform'")
      await pool.query('CREATE DATABASE wrongform_other')
      const configPath = join(directory, 'wrongform-config')
      const tsConfigPath = join(directory, 'wrongform.config.ts')
      const mtsConfigPath = join(directory, 'wrongform.config.mts')
      const installationPath = join(directory, 'installation-url')
      const otherPath = join(directory, 'other-url')
      const config = { publicUrl: 'http://127.0.0.1', masterKey: Buffer.alloc(32, 65).toString('base64'), storage: { default: 'local' },
        database: { url: url('wrongform_app', 'serve-test-app'), platformUrl: url('wrongform_platform', 'serve-test-platform'), poolSize: 2 },
        plugins: [audit] }
      await writeFile(configPath, JSON.stringify(config))
      const typedConfig = `const settings: object = ${JSON.stringify(config)}\nexport default settings\n`
      await writeFile(join(directory, 'package.json'), '{"type":"module"}')
      await writeFile(tsConfigPath, typedConfig)
      await writeFile(mtsConfigPath, typedConfig)
      await writeFile(installationPath, installer)
      await writeFile(otherPath, url('wrongform', 'serve-test-installer', 'wrongform_other'))
      await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
      await symlink(fileURLToPath(new URL('../../../plugins/audit/', import.meta.url)), join(directory, 'node_modules', audit.package), 'junction')
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1,
        plugins: { audit: { package: audit.package, version: audit.version, trust: audit.trust, permissions: ['audit:capture'] } } }))
      const flags = (install = installationPath, file = configPath) => ['--config-file', file, '--database-url-file', install]
      const invalidPath = join(directory, 'invalid.json')
      await writeFile(invalidPath, JSON.stringify({ ...config, masterKey: 'private-invalid-secret' }))
      const invalid = await run([...flags(installationPath, invalidPath), '--mode=worker'])
      expect(invalid.code).toBe(1)
      expect(invalid.stderr).toContain('validation.wrongform_config')
      expect(invalid.stderr).not.toContain('private-invalid-secret')
      const brokenModulePath = join(directory, 'broken.config.ts')
      await writeFile(brokenModulePath, 'throw new Error("private-config-module-text")\n')
      const brokenModule = await run([...flags(installationPath, brokenModulePath), '--mode=worker'])
      expect(brokenModule.code).toBe(1)
      expect(brokenModule.stderr).toContain('validation.server_config_file')
      expect(brokenModule.stderr).not.toContain('private-config-module-text')
      const wrongRolePath = join(directory, 'wrong-role.json')
      await writeFile(wrongRolePath, JSON.stringify({ ...config, database: { ...config.database, url: installer } }))
      const wrongRole = await run([...flags(installationPath, wrongRolePath), '--mode=worker'])
      expect(wrongRole.code).toBe(1)
      expect(wrongRole.stderr).toContain('db.role_mismatch')
      expect(wrongRole.stderr).not.toContain(installer)
      const mismatch = await run([...flags(otherPath), '--mode=worker'])
      expect(mismatch.code).toBe(1)
      expect(mismatch.stderr).toContain('db.database_mismatch')
      const other = postgresDriver({ url: url('wrongform', 'serve-test-installer', 'wrongform_other'), max: 1 })
      try { expect(await other.query("SELECT to_regnamespace('core') IS NULL AS clean")).toEqual([{ clean: true }]) }
      finally { await other.close() }

      const fixtureAdmin = fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url))
      const httpFlags = ['--admin-directory', fixtureAdmin, '--port=0']
      const setupKeyPath = join(directory, 'setup-key')
      await writeFile(setupKeyPath, 'private-invalid-setup-key')
      const invalidSetup = await run([...flags(), ...httpFlags, '--mode=api', '--setup-key-file', setupKeyPath])
      expect(invalidSetup.code).toBe(1)
      expect(invalidSetup.stderr).toContain('validation.setup_key_file')
      expect(invalidSetup.stderr).not.toContain('private-invalid-setup-key')
      const api = start([...flags(), ...httpFlags, '--mode=api'])
      const address = await waitForReady(api)
      expect(address).toMatchObject({ mode: 'api', port: expect.any(Number) })
      const base = `http://127.0.0.1:${address.port}`
      expect(await (await fetch(base + '/readyz')).json()).toEqual({ status: 'ready' })
      expect((await fetch(base + '/api/v1/setup')).status).toBe(404)
      const html = await fetch(base + '/admin/platform/tenants', { headers: { accept: 'text/html' } })
      expect(html.status).toBe(200)
      expect(await html.text()).toContain('id="root"')

      const masterKey = Buffer.from(config.masterKey, 'base64')
      const { cookie, formId, tenantId, database } = await seedRealtimeForm(pool, masterKey)
      const keys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
      await database.withTenant(tenantId, async tx => {
        const { key } = await keys.current(tx, tenantId)
        key.fill(0)
      })
      const rotate = (file: string, version: string) => runInstallationCli([
        'encryption', 'rotate', '--config-file', file, '--tenant', tenantId, '--current-version', version,
      ], undefined, environment)
      const attempts = await Promise.all([rotate(configPath, '1'), rotate(configPath, '1')])
      expect(attempts.map(attempt => attempt.code).sort()).toEqual([0, 1])
      expect(JSON.parse(attempts.find(attempt => attempt.code === 0)?.stdout ?? '')).toEqual({ tenantId, keyVersion: 2 })
      expect(attempts.find(attempt => attempt.code === 1)?.stderr).toContain('conflict.response_key_version')
      const wrongKeyPath = join(directory, 'wrong-key.json')
      await writeFile(wrongKeyPath, JSON.stringify({ ...config, masterKey: Buffer.alloc(32, 66).toString('base64') }))
      const wrongKey = await rotate(wrongKeyPath, '2')
      expect(wrongKey.code).toBe(1)
      expect(wrongKey.stderr).toContain('encryption.invalid_ciphertext')
      expect(await pool.query(`
        SELECT version, retired_at IS NULL AS active FROM core.encryption_keys WHERE tenant_id = $1 ORDER BY version
      `, [tenantId])).toEqual([{ version: 1, active: false }, { version: 2, active: true }])
      expect(await pool.query(`
        SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'submission.encryption_key_rotated'
      `, [tenantId])).toEqual([{ data: { previousVersion: 1, keyVersion: 2 } }])
      const seal = (limit: string) => runInstallationCli([
        'encryption', 'seal-legacy', '--config-file', configPath, '--tenant', tenantId, '--limit', limit,
      ], undefined, environment)
      const invalidBatch = await seal('201')
      expect(invalidBatch.code).toBe(1)
      expect(invalidBatch.stderr).toContain('a batch limit from 1 to 200')
      const emptyBatch = await seal('100')
      expect(emptyBatch.code, emptyBatch.stderr).toBe(0)
      expect(JSON.parse(emptyBatch.stdout)).toEqual({ scanned: 0, sealed: 0, next: null })
      const peer = start([...flags(), ...httpFlags, '--mode=api'])
      const peerAddress = await waitForReady(peer)
      const editor = connectRealtime(address.port ?? expect.unreachable('API port missing'), cookie, config.publicUrl)
      const collaborator = connectRealtime(peerAddress.port ?? expect.unreachable('Peer API port missing'), cookie, config.publicUrl)
      await Promise.all([editor.open(), collaborator.open()])
      editor.send({ t: 'join', formId, sinceRev: 0 })
      collaborator.send({ t: 'join', formId, sinceRev: 0 })
      await editor.receive('joined').toMatchObject({ rev: 0 })
      await collaborator.receive('joined').toMatchObject({ rev: 0 })
      collaborator.send({ t: 'presence', formId, selection: [], view: 'preview' })
      await editor.receive('presence', message => message.members.some(member => member.view === 'preview')).toMatchObject({ formId })
      editor.send({ t: 'tx', formId, baseRev: 0, tx: { txId: 'separate-api-edit', source: 'user',
        ops: [{ opId: 'separate-api-op', op: { kind: 'form.set', path: ['print', 'showQr'], value: true } }],
      } })
      await collaborator.receive('ops').toMatchObject({ formId, rev: 1 })
      expect((await stop(peer)).code).toBe(0)
      await editor.receive('presence').toMatchObject({ formId, members: [{ view: 'design' }] })
      const closed = once(editor.socket, 'close', { signal: AbortSignal.timeout(5_000) })
      await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
        [tenantId, { ...defaultTenantSecurityPolicy(12), ipAllowlist: ['192.0.2.0/24'] }])
      editor.send({ t: 'presence', formId, selection: [], view: 'design' })
      expect(await closed).toEqual([expect.objectContaining({ code: 1008 })])
      await pool.query("UPDATE core.tenants SET security_policy = '{}'::jsonb WHERE id = $1", [tenantId])

      const ssoEditor = connectRealtime(address.port ?? expect.unreachable('API port missing'), cookie, config.publicUrl)
      await ssoEditor.open()
      ssoEditor.send({ t: 'join', formId, sinceRev: 1 })
      await ssoEditor.receive('joined').toMatchObject({ rev: 1 })
      const ssoClosed = once(ssoEditor.socket, 'close', { signal: AbortSignal.timeout(5_000) })
      await pool.query(`
        INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
        VALUES ($1,$2,'example.test',$3,statement_timestamp())
      `, [newId('dom'), tenantId, 'a'.repeat(64)])
      await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
        [tenantId, { ...defaultTenantSecurityPolicy(12), enforceSso: true }])
      ssoEditor.send({ t: 'presence', formId, selection: [], view: 'design' })
      expect(await ssoClosed).toEqual([expect.objectContaining({ code: 1008 })])
      await pool.query("UPDATE core.tenants SET security_policy = '{}'::jsonb WHERE id = $1", [tenantId])

      const mfaEditor = connectRealtime(address.port ?? expect.unreachable('API port missing'), cookie, config.publicUrl)
      await mfaEditor.open()
      mfaEditor.send({ t: 'join', formId, sinceRev: 1 })
      await mfaEditor.receive('joined').toMatchObject({ rev: 1 })
      const mfaClosed = once(mfaEditor.socket, 'close', { signal: AbortSignal.timeout(5_000) })
      await pool.query('UPDATE core.tenants SET security_policy = $2::jsonb WHERE id = $1',
        [tenantId, { ...defaultTenantSecurityPolicy(12), mfa: 'required' }])
      mfaEditor.send({ t: 'presence', formId, selection: [], view: 'design' })
      expect(await mfaClosed).toEqual([expect.objectContaining({ code: 1008 })])
      await pool.query("UPDATE core.tenants SET security_policy = '{}'::jsonb WHERE id = $1", [tenantId])

      const outbox = new Outbox(identityDatabase(pool, ['outbox']), new EventCatalog())
      const emit = (subject: string) => outbox.transaction({ tenantId: null, now: new Date(), requestId: newId('req'), actor: { kind: 'system' } },
        tx => tx.emit('plan.created', { name: 'Serve fixture' }, { subject: { type: 'plan', id: subject } }))
      const auditEntry = (event: string) => pool.query('SELECT action FROM core.audit_log WHERE source_event_id = $1', [event])
      const first = await emit('first-plan')
      expect(await pool.query('SELECT dispatched_at FROM core.outbox WHERE id = $1', [first.id])).toEqual([{ dispatched_at: null }])
      await writeFile(tsConfigPath, `const settings: object = ${JSON.stringify({ ...config, mode: 'api' })}\nexport default settings\n`)
      const withoutFile = ['--directory', directory, '--database-url-file', installationPath]
      const worker = start([...withoutFile, '--admin-directory', join(directory, 'absent')], { WRONGFORM_MODE: 'worker' })
      expect(await waitForReady(worker)).toEqual({ mode: 'worker', port: null })
      await vi.waitFor(async () => expect(await auditEntry(first.id)).toEqual([{ action: 'plan.created' }]), { timeout: 7_000, interval: 50 })
      expect((await stop(worker)).code).toBe(0)
      expect((await stop(api, 'SIGINT')).code).toBe(0)

      const typed = start([...flags(installationPath, mtsConfigPath), ...httpFlags])
      expect(await waitForReady(typed)).toMatchObject({ mode: 'all', port: expect.any(Number) })
      expect((await stop(typed)).code).toBe(0)
      await rm(tsConfigPath)
      const envConfig = {
        WRONGFORM_PUBLIC_URL: config.publicUrl, WRONGFORM_MASTER_KEY: config.masterKey,
        WRONGFORM_DATABASE_URL: config.database.url, WRONGFORM_DATABASE_PLATFORM_URL: config.database.platformUrl,
        WRONGFORM_DATABASE_POOL_SIZE: '2', WRONGFORM_STORAGE_DEFAULT: config.storage.default,
        WRONGFORM_PLUGINS: JSON.stringify(config.plugins),
      }
      const invalidEnvironment = await run(withoutFile, { ...envConfig, WRONGFORM_PLUGINS: 'private-environment-value' })
      expect(invalidEnvironment.code).toBe(1)
      expect(invalidEnvironment.stderr).toContain('validation.wrongform_config_env')
      expect(invalidEnvironment.stderr).not.toContain('private-environment-value')
      const combined = start([...withoutFile, ...httpFlags], envConfig)
      const combinedAddress = await waitForReady(combined)
      expect(combinedAddress).toMatchObject({ mode: 'all', port: expect.any(Number) })
      expect(await (await fetch(`http://127.0.0.1:${combinedAddress.port}/readyz`)).json()).toEqual({ status: 'ready' })
      const second = await emit('second-plan')
      await vi.waitFor(async () => expect(await auditEntry(second.id)).toEqual([{ action: 'plan.created' }]), { timeout: 7_000, interval: 50 })
      expect((await stop(combined)).code).toBe(0)

      const newKey = Buffer.alloc(32, 67).toString('base64')
      const newKeyPath = join(directory, 'new-master-key')
      await writeFile(newKeyPath, 'private-invalid-master-key')
      const replace = (file: string, ...confirmation: readonly string[]) => runInstallationCli([
        'encryption', 'replace-master-key', '--config-file', file, '--new-key-file', newKeyPath, ...confirmation,
      ], undefined, environment)
      const invalidKey = await replace(configPath, '--offline')
      expect(invalidKey.code).toBe(1)
      expect(invalidKey.stderr).toContain('32 random bytes in Base64')
      expect(invalidKey.stderr).not.toContain('private-invalid-master-key')
      await writeFile(newKeyPath, newKey + '\n')
      expect((await replace(configPath)).stderr).toContain('--offline')
      expect((await replace(wrongKeyPath, '--offline')).stderr).toContain('secret.master_key_mismatch')
      const replaced = await replace(configPath, '--offline')
      expect(replaced.code, replaced.stderr).toBe(0)
      expect(replaced.stdout).not.toContain(newKey)
      expect(JSON.parse(replaced.stdout)).toMatchObject({ keyVersion: 2, activated: true, complete: true,
        shared: { responseKeys: { rewritten: 2, unreadable: 0 } } })
      const oldKey = await run([...flags(), ...httpFlags, '--mode=api'])
      expect(oldKey.code).toBe(1)
      expect(oldKey.stderr).toContain('secret.master_key_mismatch')
      const newConfigPath = join(directory, 'new-key-config')
      await writeFile(newConfigPath, JSON.stringify({ ...config, masterKey: newKey }))
      const repeated = await replace(newConfigPath, '--offline')
      expect(JSON.parse(repeated.stdout)).toMatchObject({ keyVersion: 2, activated: false, complete: true,
        shared: { responseKeys: { rewritten: 0, unreadable: 0 } } })
      const renewed = start([...flags(installationPath, newConfigPath), ...httpFlags, '--mode=api'])
      const renewedAddress = await waitForReady(renewed)
      expect(await (await fetch(`http://127.0.0.1:${renewedAddress.port}/readyz`)).json()).toEqual({ status: 'ready' })
      expect((await fetch(`http://127.0.0.1:${renewedAddress.port}/api/v1/me`, { headers: { cookie } })).status).toBe(401)
      expect((await stop(renewed)).code).toBe(0)
      expect((await rotate(newConfigPath, '2')).code).toBe(0)
    } finally { await pool.close() }
  } finally {
    await Promise.allSettled(children.map(child => stop(child)))
    try { if (container) await docker(['stop', '-t', '1', container]) }
    finally { await rm(directory, { recursive: true, force: true }) }
  }
}, 90_000)
