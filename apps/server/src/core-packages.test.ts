import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { firstPartyCorePackages } from './core-packages.js'

test('default distribution core plugins match the first-party package list', async () => {
  const source = await readFile(new URL('../../../deploy/wrongform.plugins.lock.json', import.meta.url), 'utf8')
  const lock = v.object({ plugins: v.record(v.object({ package: v.string(), trust: v.string() })) }).parse(JSON.parse(source))
  const allowed = firstPartyCorePackages()
  for (const [id, plugin] of Object.entries(lock.plugins)) {
    if (plugin.trust === 'core') expect(allowed.get(id), id).toBe(plugin.package)
  }
})
