import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createWrongformKernel } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools, WrongformKernel } from '@wrongform/kernel'
import { expect } from 'vitest'

const plugin = { id: 'workflow-core-steps', package: '@wrongform/plugin-workflow-core-steps', version: '0.1.0', trust: 'core' } as const

export async function withWorkflowKernel(database: DatabasePools, pool: DatabasePool, tenantIds: readonly string[],
  work: (kernel: WrongformKernel, directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-workflow-runtime-'))
  try {
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    await symlink(fileURLToPath(new URL('../../../plugins/workflow-core-steps/', import.meta.url)), join(directory, 'node_modules', plugin.package), 'junction')
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
      [plugin.id]: { package: plugin.package, version: plugin.version, trust: plugin.trust, permissions: [] },
    } }))
    const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: [plugin],
      corePackages: new Map([[plugin.id, plugin.package]]), hookLogger: { warn() {}, error() {} } })
    try {
      expect(kernel.plugins.status(plugin.id)?.state).toBe('ready')
      for (const tenantId of tenantIds) {
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, plugin.id])
      }
      await work(kernel, directory)
    } finally { await kernel.stop() }
  } finally { await rm(directory, { recursive: true, force: true }) }
}
