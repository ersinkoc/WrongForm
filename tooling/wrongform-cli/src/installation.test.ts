import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createInstallationKeys } from './installation.js'

test('generates private installation keys once across restarts and simultaneous starts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-installation-'))
  const master = join(directory, 'master-key')
  const setup = join(directory, 'setup-key')
  try {
    await Promise.all([createInstallationKeys(directory), createInstallationKeys(directory)])
    const [masterKey, setupKey] = await Promise.all([readFile(master, 'utf8'), readFile(setup, 'utf8')])
    expect(masterKey).toMatch(/^[A-Za-z0-9+/]{43}=$/u)
    expect(setupKey).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    expect(Buffer.from(masterKey, 'base64')).toHaveLength(32)
    expect(Buffer.from(setupKey, 'base64url')).toHaveLength(32)
    for (const path of [master, setup]) expect((await stat(path)).mode & 0o777).toBe(0o600)

    await createInstallationKeys(directory)
    expect(await readFile(master, 'utf8')).toBe(masterKey)
    expect(await readFile(setup, 'utf8')).toBe(setupKey)
    expect((await readdir(directory)).sort()).toEqual(['master-key', 'setup-key'])
  } finally { await rm(directory, { recursive: true, force: true }) }
})
