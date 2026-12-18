import { mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { createInstallationKeys, writeSecret } from './installation.js'

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, open: vi.fn(fs.open) }
})
const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')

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

test('removes its partially written secret and preserves the published file until retry', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-secret-retry-'))
  const path = join(directory, 'config.json')
  try {
    await writeSecret(path, 'old config')
    const diskFull = Object.assign(new Error('Synthetic partial write'), { code: 'ENOSPC' })
    vi.mocked(open).mockImplementationOnce(async (temporary, flags, mode) => {
      const file = await fs.open(temporary, flags, mode)
      const write = file.writeFile.bind(file)
      vi.spyOn(file, 'writeFile').mockImplementationOnce(async () => {
        await write('partial config', 'utf8')
        throw diskFull
      })
      return file
    })

    await expect(writeSecret(path, 'new config')).rejects.toBe(diskFull)
    expect(await readFile(path, 'utf8')).toBe('old config')
    expect(await readdir(directory)).toEqual(['config.json'])

    await writeSecret(path, 'new config')
    expect(await readFile(path, 'utf8')).toBe('new config')
    expect((await stat(path)).mode & 0o777).toBe(0o600)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('leaves another writer’s temporary file alone when exclusive creation fails', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-secret-collision-'))
  const path = join(directory, 'setup-key')
  try {
    vi.mocked(open).mockImplementationOnce(async (temporary, flags, mode) => {
      await writeFile(temporary, 'other writer', { flag: 'wx', mode: 0o600 })
      return fs.open(temporary, flags, mode)
    })

    await expect(writeSecret(path, 'new setup key', true)).rejects.toMatchObject({ code: 'EEXIST' })
    const files = await readdir(directory)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^setup-key\.[a-f0-9]{16}\.tmp$/u)
    expect(await readFile(join(directory, files[0] ?? ''), 'utf8')).toBe('other writer')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
