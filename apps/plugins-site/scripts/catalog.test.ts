import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { collectCatalog } from './catalog.js'

async function savePackage(root: string, folder: string, id: string, description = 'Example capability') {
  const parent = join(root, 'plugins', folder)
  await mkdir(join(parent, 'dist'), { recursive: true })
  await Promise.all([
    writeFile(join(parent, 'wrongform.plugin.ts'), ''),
    writeFile(join(parent, 'package.json'), JSON.stringify({ name: '@wrongform/plugin-' + id, version: '0.1.0', private: true })),
    writeFile(join(parent, 'dist/plugin.json'), JSON.stringify({
      id, version: '0.1.0', engine: '>=0.9.0 <2.0.0', displayName: { en: id }, description: { en: description }, author: 'WrongForm',
      license: 'MIT', trust: 'platform', contributes: ['authProviders'], permissions: ['identity:totp'], entries: {}, integrity: {},
    })),
  ])
}

test('describes built workspace packages and keeps failed results in the catalog', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wrongform-plugin-catalog-'))
  try {
    await Promise.all([
      savePackage(root, 'alpha', 'alpha'),
      savePackage(root, 'examples/beta', 'beta'),
      mkdir(join(root, 'plugins/unrelated'), { recursive: true }),
    ])
    const requested: string[] = []
    const catalog = await collectCatalog(root, async directory => {
      requested.push(directory)
      return directory.endsWith('alpha')
    }, new Date('2026-03-16T08:30:12Z'))
    expect(requested.sort()).toEqual([join(root, 'plugins/alpha'), join(root, 'plugins/examples/beta')])
    expect(catalog.checkedAt).toBe('2026-03-16T08:30:12.000Z')
    expect(catalog.items).toMatchObject([
      { id: 'alpha', name: '@wrongform/plugin-alpha', source: 'plugins/alpha', compatible: true,
        description: { en: 'Example capability' }, contributions: ['authProviders'], permissions: ['identity:totp'] },
      { id: 'beta', source: 'plugins/examples/beta', compatible: false },
    ])
    await savePackage(root, 'examples/duplicate', 'alpha')
    await expect(collectCatalog(root, async () => true, new Date())).rejects.toThrow('Duplicate plugin ID')
  } finally { await rm(root, { recursive: true, force: true }) }
})
