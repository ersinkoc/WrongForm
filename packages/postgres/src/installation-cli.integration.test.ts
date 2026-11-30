import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createWrongformKernel, PluginInstallations, runMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { approvalDependentId, approvalPluginId, writeApprovalRelease } from './plugin-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const records = v.object({ applied: v.array(v.string()), skipped: v.array(v.string()) })
const migrationReport = v.object({ core: records, plugins: v.record(records), blocked: v.array(v.object({ id: v.string(), code: v.string() })) })
const inventory = v.array(v.object({
  id: v.string(), status: v.string(), error: v.string().nullable(), candidate: v.string().nullable(),
  requestedPermissions: v.array(v.string()), approvedPermissions: v.array(v.string()),
}))

async function execute(args: readonly string[]): Promise<unknown> {
  const result = await runInstallationCli(args)
  expect(result.code, result.stderr).toBe(0)
  expect(result.stderr).toBe('')
  return JSON.parse(result.stdout)
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('installs only admitted migrations and reads inventory through the built installation CLI', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-installation-cli-'))
  try {
    const initial = await writeApprovalRelease(join(directory, 'initial'), '1.0.0')
    const upgrade = await writeApprovalRelease(join(directory, 'upgrade'), '1.1.0', true)
    await withTestDatabase(async ({ pool, url }) => {
      const secretFile = join(directory, 'database-url')
      await writeFile(secretFile, url, { mode: 0o600 })
      const connection = ['--database-url-file', secretFile]
      const migrate = async (path?: string) => migrationReport.parse(await execute(['migrate', ...connection, ...(path ? ['--directory', path] : [])]))
      const list = async () => inventory.parse(await execute(['plugins', 'list', ...connection]))
      const concurrent = await Promise.all([migrate(), migrate()])
      expect(concurrent.filter(report => report.core.applied.includes('0001_core.sql'))).toHaveLength(1)
      expect(concurrent.filter(report => report.core.skipped.includes('0001_core.sql'))).toHaveLength(1)
      expect(await list()).toEqual([])

      expect(Object.keys((await migrate(initial.directory)).plugins)).toEqual([approvalPluginId, approvalDependentId])
      await expect(readFile(initial.trace)).rejects.toMatchObject({ code: 'ENOENT' })
      const initialInventory = await list()
      expect(initialInventory.map(row => [row.id, row.status])).toEqual([[approvalDependentId, 'disabled'], [approvalPluginId, 'disabled']])
      await migrate()
      expect(await list()).toEqual(initialInventory)
      const blocked = await migrate(upgrade.directory)
      expect(blocked.plugins).toEqual({})
      expect(blocked.blocked).toEqual(expect.arrayContaining([
        { id: approvalPluginId, code: 'plugin.permissions_pending' }, { id: approvalDependentId, code: 'plugin.dependency_disabled' },
      ]))
      const evidenceTable = () => pool.query("SELECT to_regclass('plugin_fixture_permissions.evidence')::text AS name")
      expect(await evidenceTable()).toEqual([{ name: null }])
      const pending = (await list()).find(row => row.id === approvalPluginId)
      expect(pending).toMatchObject({ status: 'disabled', requestedPermissions: ['storage:own'], approvedPermissions: [] })
      const candidate = pending?.candidate ?? expect.unreachable('Missing candidate')
      const database = identityDatabase(pool, ['plugins'])
      await new PluginInstallations(database).approve(approvalPluginId, candidate, async () => {})
      const migrated = await migrate(upgrade.directory)
      expect(migrated.plugins[approvalPluginId]?.applied).toContain('0001_evidence.sql')
      expect(migrated.blocked).toEqual([])
      expect(await evidenceTable()).toEqual([{ name: 'plugin_fixture_permissions.evidence' }])
      expect((await migrate(upgrade.directory)).plugins[approvalPluginId]?.skipped).toContain('0001_evidence.sql')
      expect((await list()).find(row => row.id === approvalPluginId)).toMatchObject({
        error: 'plugin.start_pending', status: 'disabled', approvedPermissions: [],
      })
      await expect(readFile(upgrade.trace)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(runMigrations(pool, { pluginCandidates: new Map([[approvalPluginId, '0'.repeat(64)]]) }))
        .rejects.toMatchObject({ code: 'conflict.plugin_migration_plan' })

      const kernel = await createWrongformKernel({ ...upgrade, database, installationPool: pool, hookLogger: { warn() {}, error() {} } })
      try {
        expect(await readFile(upgrade.trace, 'utf8')).toBe(`${approvalPluginId}\n${approvalDependentId}\n`)
        expect((await list()).find(row => row.id === approvalPluginId)).toMatchObject({ status: 'installed', approvedPermissions: ['storage:own'] })
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 30_000)
