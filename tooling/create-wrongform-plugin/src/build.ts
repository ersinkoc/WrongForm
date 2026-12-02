import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parsePluginManifest, pluginEntryNames, WfError } from '@wrongform/kernel'
import type { PluginManifest } from '@wrongform/kernel'
import type { PluginEntry } from '@wrongform/plugin-sdk'
import type { FixtureOptions } from '@wrongform/testing'
import { checkPlugin } from '@wrongform/testing/check'
import type { ConformanceIssue } from '@wrongform/testing/check'
import { build } from 'esbuild'
import { bundleIntegrity, loadSourcePlugin, packageFile, sourceManifestName } from './source.js'

const external = [
  'react', 'react-dom', '@wrongform/plugin-sdk', '@wrongform/ui', '@oxog/vld',
]
const manifestFile = 'plugin.json'

async function compileBundle(directory: string, entry: PluginEntry, source: string, config: boolean, development: boolean): Promise<Uint8Array> {
  const file = await packageFile(directory, source)
  const wrapper = config && entry === 'server' ? [
    `export { default } from ${JSON.stringify(file)}`,
    `import manifest from './${sourceManifestName}'`,
    'export const configSchema = manifest.config',
  ].join('\n') : undefined
  const outfile = join(directory, 'dist', `${entry}.js`)
  const result = await build({
    absWorkingDir: directory, outfile, bundle: true, format: 'esm', target: 'es2023',
    platform: entry === 'server' ? 'node' : 'browser', jsx: 'automatic', external,
    write: false, logLevel: 'silent',
    ...(entry === 'server' ? { packages: 'external' } : {
      minify: !development,
      legalComments: 'eof',
      conditions: [development ? 'development' : 'production', 'module'],
      define: { 'process.env.NODE_ENV': JSON.stringify(development ? 'development' : 'production') },
    }),
    ...(wrapper === undefined ? { entryPoints: [file] } : { stdin: { contents: wrapper, resolveDir: directory } }),
  })
  const [output] = result.outputFiles
  if (result.outputFiles.length !== 1 || !output || output.path !== outfile) {
    throw new WfError('plugin.invalid_bundle', `Plugin ${entry} entry requires a single JavaScript bundle`)
  }
  return output.contents
}

async function requireDistDirectory(directory: string, create: boolean): Promise<string> {
  const dist = join(directory, 'dist')
  if (create) await mkdir(dist, { recursive: true })
  if (!(await lstat(dist)).isDirectory()) throw new WfError('plugin.invalid_distribution', 'Plugin dist must be a package-local directory')
  return dist
}

export async function buildPluginPackage(projectDirectory: string, { development = false }: { readonly development?: boolean } = {}): Promise<PluginManifest> {
  const directory = await realpath(projectDirectory)
  const { manifest, entries } = await loadSourcePlugin(directory)
  const bundles = await Promise.all(pluginEntryNames.flatMap(name => {
    const source = entries[name]
    return source === undefined ? [] : [compileBundle(directory, name, source, manifest.config !== undefined, development)
      .then(contents => ({ name, contents }))]
  }))
  const integrity = Object.fromEntries(bundles.map(({ name, contents }) => [name, bundleIntegrity(contents)]))
  const result = parsePluginManifest({ ...manifest, integrity })
  const dist = await requireDistDirectory(directory, true)
  const lockPath = join(dist, '.wrongform-build.lock')
  const lock = await open(lockPath, 'wx').catch((error: unknown) => {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
      throw new WfError('conflict.plugin_build', 'Another build is publishing this plugin distribution')
    }
    throw error
  })
  try {
    const buildId = randomUUID()
    const files = [
      ...bundles.map(({ name, contents }) => ({ name: `${name}.js`, contents })),
      { name: manifestFile, contents: `${JSON.stringify(result, null, 2)}\n` },
    ]
    const staged: { temporary: string; destination: string }[] = []
    try {
      for (const { name, contents } of files) {
        const temporary = join(dist, `.stage-${buildId}-${name}`)
        const file = await open(temporary, 'wx')
        staged.push({ temporary, destination: join(dist, name) })
        try { await file.writeFile(contents) } finally { await file.close() }
      }
      for (const { temporary, destination } of staged) await rename(temporary, destination)
    } finally {
      await Promise.all(staged.map(({ temporary }) => rm(temporary, { force: true })))
    }
  } finally {
    try { await lock.close() } finally { await rm(lockPath, { force: true }) }
  }
  return result
}

export async function checkPluginPackage(
  projectDirectory: string,
  options: Omit<FixtureOptions, 'directory' | 'entries' | 'engineVersion'> = {},
): Promise<readonly ConformanceIssue[]> {
  const directory = await realpath(projectDirectory)
  const { source, manifest } = await loadSourcePlugin(directory)
  const dist = await requireDistDirectory(directory, false)
  const saved = parsePluginManifest(JSON.parse(await readFile(await packageFile(dist, manifestFile), 'utf8')))
  if (!isDeepStrictEqual({ ...manifest, integrity: saved.integrity }, saved)) {
    throw new WfError('plugin.distribution_mismatch', 'Plugin distribution manifest differs from the source manifest')
  }
  const verified = await Promise.all(pluginEntryNames.flatMap(name => {
    const entry = saved.entries[name]
    if (entry === undefined) return []
    return [(async () => {
      const bytes = await readFile(await packageFile(dist, entry))
      if (bundleIntegrity(bytes) !== saved.integrity[name]) {
        throw new WfError('plugin.integrity_mismatch', `Invalid integrity for the ${name} bundle`)
      }
      return { name, bytes }
    })()]
  }))
  const snapshot = await mkdtemp(join(directory, '.wrongform-check-'))
  try {
    const entries = Object.fromEntries(verified.map(({ name }) => [name, `./${name}.js`]))
    await Promise.all(verified.map(({ name, bytes }) => writeFile(join(snapshot, `${name}.js`), bytes)))
    return await checkPlugin({ ...source, entries }, { ...options, directory: snapshot })
  } finally {
    await rm(snapshot, { recursive: true, force: true })
  }
}
