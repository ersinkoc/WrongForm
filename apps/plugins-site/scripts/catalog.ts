import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { v } from '@oxog/vld'
import { kernelVersion, parsePluginManifest } from '@wrongform/kernel'
import { catalogSchema } from '../src/catalog.ts'
import type { Catalog, CatalogEntry } from '../src/catalog.ts'

const packageMetadata = v.object({ name: v.string(), version: v.string() })

async function manifestDirectories(parent: string): Promise<string[]> {
  const entries = await readdir(parent, { withFileTypes: true })
  const results = await Promise.all(entries.filter(entry => entry.isDirectory()).map(async entry => {
    const directory = join(parent, entry.name)
    const files = await readdir(directory, { withFileTypes: true })
    return files.some(file => file.isFile() && file.name === 'wrongform.plugin.ts') ? [directory] : []
  }))
  return results.flat()
}

async function readEntry(root: string, directory: string): Promise<Omit<CatalogEntry, 'compatible'>> {
  const [distribution, source] = await Promise.all([
    readFile(join(directory, 'dist/plugin.json'), 'utf8'),
    readFile(join(directory, 'package.json'), 'utf8'),
  ])
  const manifest = parsePluginManifest(JSON.parse(distribution))
  const metadata = packageMetadata.parse(JSON.parse(source))
  if (metadata.name !== '@wrongform/plugin-' + manifest.id || metadata.version !== manifest.version) {
    throw new Error('Package identity differs from the built manifest in ' + relative(root, directory))
  }
  return {
    id: manifest.id, name: metadata.name, version: manifest.version, engine: manifest.engine, title: manifest.displayName,
    description: manifest.description, contributions: manifest.contributes, permissions: manifest.permissions,
    source: relative(root, directory).split(sep).join('/'),
  }
}

export async function collectCatalog(root: string, check: (directory: string) => Promise<boolean>, checkedAt: Date): Promise<Catalog> {
  const directories = (await Promise.all([
    manifestDirectories(join(root, 'plugins')),
    manifestDirectories(join(root, 'plugins/examples')),
  ])).flat()
  if (!directories.length) throw new Error('The workspace contains no plugin manifests')
  const entries = await Promise.all(directories.map(async directory => ({ directory, entry: await readEntry(root, directory) })))
  if (new Set(entries.map(({ entry }) => entry.id)).size !== entries.length) throw new Error('Duplicate plugin ID in the workspace')
  entries.sort((left, right) => left.entry.id.localeCompare(right.entry.id, 'en'))

  const items: CatalogEntry[] = []
  const concurrentChecks = 2
  for (let index = 0; index < entries.length; index += concurrentChecks) {
    items.push(...await Promise.all(entries.slice(index, index + concurrentChecks).map(async ({ directory, entry }) => ({
      ...entry, compatible: await check(directory),
    }))))
  }
  return catalogSchema.parse({ kernel: kernelVersion, checkedAt: checkedAt.toISOString(), items })
}
