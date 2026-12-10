import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hashPassword, newId } from '@wrongform/kernel'
import { postgresDriver } from '@wrongform/postgres/runtime'
import { bootstrapInstallation, createInstallationKeys, writeSecret } from '../src/installation.ts'

const [action, settingsDirectory, databaseFile, publicUrl] = process.argv.slice(2)
if ((action !== 'bootstrap' && action !== 'seed') || !settingsDirectory || !databaseFile ||
    !publicUrl || !publicUrl.startsWith('https://127.0.0.1:')) {
  throw new Error('Provide disposable settings, PostgreSQL and loopback HTTPS coordinates.')
}
const cli = 'tooling/wrongform-cli/dist/cli.js'
const installationUrl = (await readFile(databaseFile, 'utf8')).trim()

if (action === 'bootstrap') {
  await createInstallationKeys(settingsDirectory)
  await bootstrapInstallation({ settingsDirectory, pluginDirectory: 'deploy', installationUrl, publicUrl })
  execFileSync(process.execPath, [cli, 'migrate', '--database-url-file', databaseFile, '--directory', 'deploy'])
} else {
  const admin = 'native-test-installation@example.test'
  execFileSync(process.execPath, [cli, 'create-platform-admin', '--database-url-file', databaseFile,
    '--email', admin, '--name', 'Native test installation'], { input: randomUUID() + '\n' })
  const seeded: unknown = JSON.parse(execFileSync(process.execPath, [
    cli, 'seed-demo', '--database-url-file', databaseFile, '--owner-email', admin,
  ], { encoding: 'utf8' }))
  if (!seeded || typeof seeded !== 'object' || !('tenantId' in seeded) || typeof seeded.tenantId !== 'string' ||
      !('sampleFormId' in seeded) || typeof seeded.sampleFormId !== 'string') throw new Error('Expected the seeded demo form.')
  const { tenantId, sampleFormId } = seeded

  const email = 'native-test-organization@example.test'
  const password = randomUUID()
  const userId = newId('usr')
  const pool = postgresDriver({ url: installationUrl, max: 1 })
  try {
    const hash = await hashPassword(password)
    await pool.transaction(async tx => {
      await tx.query('INSERT INTO core.users (id, email, name, password_hash) VALUES ($1, $2, $3, $4)',
        [userId, email, 'Native test organization owner', hash])
      const roles = await tx.query(`
        INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
        SELECT $1, tenant_id, $2, id, 'active' FROM core.roles WHERE tenant_id = $3 AND key = 'owner' AND is_system
        RETURNING id
      `, [newId('mem'), userId, tenantId])
      if (roles.length !== 1) throw new Error('Expected one demo organization owner role.')
    })
  } finally { await pool.close() }
  await writeSecret(join(settingsDirectory, 'browser-fixture.json'), JSON.stringify({ tenantId, sampleFormId, email, password }))
}
