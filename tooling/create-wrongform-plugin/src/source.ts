import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { v } from '@oxog/vld'
import { pluginEntryNames, prepareSourceManifest, versionSchema, WfError } from '@wrongform/kernel'
import type { PluginEntry, PluginManifest } from '@wrongform/plugin-sdk'
import { build } from 'esbuild'

export const sourceManifestName = 'wrongform.plugin.ts'
const sourceShape = v.object({ entries: v.record(v.unknown()) })
const metadataSchema = v.object({ type: v.literal('module'), version: versionSchema })

export function bundleIntegrity(contents: Uint8Array): string {
  return `sha256-${createHash('sha256').update(contents).digest('base64')}`
}

export async function packageFile(directory: string, filename: string): Promise<string> {
  const actual = await realpath(resolve(directory, filename))
  const local = relative(directory, actual)
  if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new WfError('plugin.artifact_outside_package', 'Plugin file must stay inside the package')
  }
  return actual
}

export async function loadSourcePlugin(directory: string) {
  const source = await packageFile(directory, sourceManifestName)
  const metadataFile = await packageFile(directory, 'package.json')
  const metadata = metadataSchema.safeParse(JSON.parse(await readFile(metadataFile, 'utf8')))
  if (!metadata.success) throw new WfError('plugin.invalid_package', 'Plugin package requires an ESM package.json and semantic version')
  const temporary = await mkdtemp(join(directory, '.wrongform-source-'))
  try {
    const compiled = join(temporary, 'manifest.mjs')
    await build({
      absWorkingDir: directory, entryPoints: [source], outfile: compiled, bundle: true,
      packages: 'external', platform: 'node', format: 'esm', target: 'es2023', logLevel: 'silent',
    })
    const namespace: unknown = await import(/* @vite-ignore */ pathToFileURL(compiled).href)
    const raw = typeof namespace === 'object' && namespace !== null && 'default' in namespace ? namespace.default : undefined
    const shape = sourceShape.safeParse(raw)
    if (!shape.success) throw new WfError('plugin.invalid_manifest', 'Plugin source must default-export a manifest')
    const placeholders = Object.fromEntries(pluginEntryNames.filter(name => shape.data.entries[name] !== undefined)
      .map(name => [name, bundleIntegrity(new TextEncoder().encode(name))]))
    const prepared = prepareSourceManifest(raw, placeholders)
    if (prepared.manifest.version !== metadata.data.version) {
      throw new WfError('plugin.invalid_package', 'Plugin manifest version differs from package.json')
    }
    const entries: Partial<Record<PluginEntry, string>> = {}
    for (const name of pluginEntryNames) {
      const path = prepared.sourceEntries[name]
      if (path !== undefined) entries[name] = path
    }
    // The source passed the kernel's manifest validator, including permissions, configuration and source entries.
    return { source: raw as PluginManifest, manifest: prepared.manifest, entries }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
