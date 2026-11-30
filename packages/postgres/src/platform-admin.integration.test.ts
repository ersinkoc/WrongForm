import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createIdentitySessions, createPasswordVerifier, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const executable = fileURLToPath(new URL('../../../tooling/wrongform-cli/dist/cli.js', import.meta.url))
const password = '  Örnek WrongForm parolası  '

function createAdmin(databaseFile: string, email: string, input = password + '\n') {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [executable, 'create-platform-admin', '--database-url-file', databaseFile, '--email', email, '--name', 'Platform Operator'])
    const output: Buffer[] = []
    const errors: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk))
    child.stdin.on('error', reject)
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout: Buffer.concat(output).toString(), stderr: Buffer.concat(errors).toString() }))
    child.stdin.end(input)
  })
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('provisions one platform administrator through the built CLI and retains MFA', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-bootstrap-admin-'))
  try {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const file = join(directory, 'database-url')
      await writeFile(file, url + '\n', { mode: 0o600 })
      const existing = newId('usr')
      await pool.query("INSERT INTO core.users (id, email, name) VALUES ($1, 'existing@example.test', 'Existing')", [existing])
      const collision = await createAdmin(file, 'Existing@EXAMPLE.test')
      expect(collision.code).toBe(1)
      expect(collision.stderr).toContain('email already belongs')
      expect(await pool.query('SELECT is_platform_admin, password_hash FROM core.users WHERE id = $1', [existing]))
        .toEqual([{ is_platform_admin: false, password_hash: null }])
      expect((await createAdmin(file, 'first@example.test', 'first\nsecond\n')).code).toBe(1)
      await pool.query("ALTER TABLE core.audit_log ADD CONSTRAINT fixture_setup_rollback CHECK (action <> 'auth.platform_admin.created') NOT VALID")
      const failed = await createAdmin(file, 'first@example.test')
      expect(failed.code).toBe(1)
      expect(failed.stdout).toBe('')
      for (const privateValue of [url, password, 'fixture_setup_rollback']) expect(failed.stderr).not.toContain(privateValue)
      expect(await pool.query('SELECT id FROM core.users WHERE is_platform_admin')).toEqual([])
      await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT fixture_setup_rollback')
      const results = await Promise.all([createAdmin(file, 'first@example.test'), createAdmin(file, 'second@example.test')])
      expect(results.map(result => result.code).sort()).toEqual([0, 1])
      expect(results.find(result => result.code === 1)?.stderr).toContain('administrator already exists')
      const id = results.find(result => result.code === 0)?.stdout.trim()
      if (!id) expect.unreachable('Missing administrator ID')
      const [account] = await pool.query('SELECT id, email::text, password_hash FROM core.users WHERE is_platform_admin')
      expect(account?.id).toBe(id)
      expect(account?.password_hash).toMatch(/^scrypt\$v1\$/u)
      if (typeof account?.email !== 'string') expect.unreachable('Missing administrator email')
      const repeat = await createAdmin(file, account.email, 'a different password\n')
      expect(repeat.code).toBe(1)
      const database = identityDatabase(pool)
      expect(await createPasswordVerifier(database).verify({ email: account.email, password })).toBe(id)
      expect(await createPasswordVerifier(database).verify({ email: account.email, password: 'a different password' })).toBeNull()
      const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 20) })
      expect(await sessions.issue(id, { mfaSatisfied: false })).toMatchObject({ isPlatformAdmin: true, mfaPending: true, mfaVerifiedAt: null })
      expect(await pool.query("SELECT tenant_id, actor, subject_id, data FROM core.audit_log WHERE action = 'auth.platform_admin.created'"))
        .toEqual([{ tenant_id: null, actor: { type: 'system', id: null }, subject_id: id, data: {} }])
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 25_000)
