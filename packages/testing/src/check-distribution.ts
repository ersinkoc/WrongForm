import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { parsePluginManifest, pluginEntryNames, runtimeConfigSchema, WfError } from '@wrongform/kernel'
import { checkPlugin } from './check.js'

export async function checkPluginDistribution(directory: string) {
  const built = parsePluginManifest(JSON.parse(await readFile(resolve(directory, 'plugin.json'), 'utf8')))
  const { config: declaration, integrity, ...metadata } = built
  await Promise.all(pluginEntryNames.map(async entry => {
    const file = metadata.entries[entry]
    if (file === undefined) return
    const bytes = await readFile(resolve(directory, file))
    const actual = 'sha256-' + createHash('sha256').update(bytes).digest('base64')
    if (actual !== integrity[entry]) throw new WfError('plugin.integrity_mismatch', 'Invalid distribution entry integrity')
  }))
  if (declaration === undefined) return checkPlugin(metadata, { directory })

  const server = metadata.entries.server
  if (server === undefined) throw new WfError('plugin.invalid_manifest', 'Distribution configuration requires a server entry')
  const module: unknown = await import(/* @vite-ignore */ pathToFileURL(resolve(directory, server)).href)
  const config = runtimeConfigSchema.safeParse(typeof module === 'object' && module !== null && 'configSchema' in module
    ? module.configSchema : undefined)
  if (!config.success || !isDeepStrictEqual(config.data.toJSONSchema(), declaration)) {
    throw new WfError('plugin.distribution_mismatch', 'Distribution configuration differs from the exported schema')
  }
  return checkPlugin({ ...metadata, config: config.data }, { directory })
}
