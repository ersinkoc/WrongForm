import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { prepareContainerInstallation } from './container.js'

let directory: string
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'wrongform-container-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

test.each([
  ['a missing database', { installationUrl: undefined }, 'config.database_url'],
  ['another database engine', { installationUrl: 'mysql://root@db/app' }, 'config.database_url'],
  ['a missing public address', { publicUrl: undefined }, 'config.public_url'],
  ['a public address with a path', { publicUrl: 'https://forms.example.test/admin' }, 'config.public_url'],
  ['settings outside a volume', { mounts: '29 1 0:26 / / rw - overlay overlay rw\n' }, 'config.volume_missing'],
  ['a volume at a parent directory', { mounts: '30 29 8:1 / /tmp rw - ext4 /dev/sda1 rw\n' }, 'config.volume_missing'],
])('refuses %s before it writes any key', async (_name, change, code) => {
  await expect(prepareContainerInstallation({
    settingsDirectory: directory, pluginDirectory: directory, installationUrl: 'postgres://nine:secret@127.0.0.1:1/app',
    publicUrl: 'https://forms.example.test', mounts: `30 29 8:1 /data ${directory} rw - ext4 /dev/sda1 rw\n`, ...change,
  })).rejects.toMatchObject({ code })
  expect(await readdir(directory)).toEqual([])
})
