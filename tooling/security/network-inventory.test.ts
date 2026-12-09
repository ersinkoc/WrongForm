import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'

const lockSchema = v.object({ plugins: v.record(v.object({ permissions: v.array(v.string()) })) })

test('documents each packaged plugin network grant with its owner', async () => {
  const [inventory, lock] = await Promise.all([
    readFile(new URL('../../docs/operations/network-connections.md', import.meta.url), 'utf8'),
    readFile(new URL('../../deploy/wrongform.plugins.lock.json', import.meta.url), 'utf8'),
  ])
  const { plugins } = lockSchema.parse(JSON.parse(lock))
  const granted = Object.entries(plugins).flatMap(([plugin, entry]) => entry.permissions
    .filter(permission => permission.startsWith('network:'))
    .map(permission => `${plugin} ${permission}`))
  const documented = Array.from(inventory.matchAll(/^\| `([^`]+)` \| `(network:[^`]+)` \| .+ \|$/gmu),
    ([, plugin, permission]) => `${plugin} ${permission}`)

  expect(documented.sort()).toEqual(granted.sort())
})
