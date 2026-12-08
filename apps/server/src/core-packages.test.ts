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

test('ships the local KMS provider at its workspace version with no installation permissions', async () => {
  const [deployment, lock, plugin] = await Promise.all([
    readFile(new URL('../../../deploy/package.json', import.meta.url), 'utf8'),
    readFile(new URL('../../../deploy/wrongform.plugins.lock.json', import.meta.url), 'utf8'),
    readFile(new URL('../../../plugins/kms-local/package.json', import.meta.url), 'utf8'),
  ])
  const { name: packageName, version } = v.object({ name: v.string(), version: v.string() }).parse(JSON.parse(plugin))
  expect(JSON.parse(deployment)).toMatchObject({ dependencies: { [packageName]: 'workspace:*' } })
  expect(JSON.parse(lock)).toMatchObject({ plugins: { 'kms-local': {
    package: packageName, version, trust: 'core', permissions: [],
  } } })
})
