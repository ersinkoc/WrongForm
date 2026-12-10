#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, normalizePath } from 'vite'
import type { Plugin } from 'vite'

const modules = {
  react: 'react',
  'react-dom': 'react-dom',
  'react-dom-client': 'react-dom/client',
  'react-jsx-runtime': 'react/jsx-runtime',
  'react-jsx-dev-runtime': 'react/jsx-dev-runtime',
  'plugin-sdk': '@wrongform/plugin-sdk',
  'plugin-sdk-client': '@wrongform/plugin-sdk/client',
  ui: '@wrongform/ui',
  'ui-icons': '@wrongform/ui/icons',
  vld: '@oxog/vld',
}
const root = fileURLToPath(new URL('../', import.meta.url))
const entryPrefix = normalizePath(join(root, '__wrongform_browser_entry_'))
const entries = new Map(Object.entries(modules))
const require = createRequire(import.meta.url)
process.env.NODE_ENV = 'production'

const facades: Plugin = {
  name: 'wrongform-browser-facades',
  enforce: 'pre',
  resolveId(id) {
    if (id.startsWith(entryPrefix)) return `\0${id}`
  },
  load(id) {
    if (!id.startsWith(`\0${entryPrefix}`)) return
    const specifier = entries.get(id.slice(entryPrefix.length + 1))
    if (specifier === undefined) return
    const source = JSON.stringify(specifier)
    if (!specifier.startsWith('react')) return `export * from ${source};`
    const commonJs: unknown = require(specifier)
    if (typeof commonJs !== 'object' || commonJs === null) throw new Error(`Missing exports for ${specifier}`)
    const names = Object.keys(commonJs).filter(name => name !== 'default' && /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name))
    // React's CommonJS wrappers choose the production module dynamically.
    return `import shared from ${source}; export const { ${names.join(', ')} } = shared; export default shared;`
  },
}

const destination = process.argv[2]
if (!destination) throw new Error('Usage: wrongform-browser-assets <directory>')
const directory = resolve(destination)
const result = await build({
  root,
  configFile: false,
  plugins: [facades],
  resolve: { dedupe: ['react', 'react-dom'] },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  logLevel: 'error',
  build: {
    write: false,
    target: ['es2023', 'ios16.0'],
    license: { fileName: 'licenses.md' },
    lib: {
      entry: Object.fromEntries([...entries.keys()].map(name => [name, `${entryPrefix}${name}`])),
      formats: ['es'],
    },
    minify: true,
    rolldownOptions: {
      checks: { moduleLevelDirective: false },
      output: { entryFileNames: '[name]-[hash].js', chunkFileNames: 'chunk-[hash].js' },
    },
  },
})

const output = [result].flat().flatMap(result => 'output' in result ? result.output : [])
const files = new Map<string, string>()
const filesByEntry = new Map<string, string>()
const licenses = output.find(item => item.type === 'asset' && item.fileName === 'licenses.md')
if (licenses?.type !== 'asset') throw new Error('Missing browser dependency notices')
for (const item of output) {
  if (item === licenses) continue
  if (item.type !== 'chunk' || !/^[a-zA-Z0-9_-]+\.js$/.test(item.fileName)) {
    throw new Error(`Unexpected browser asset ${item.fileName}`)
  }
  if (item.isEntry) filesByEntry.set(item.name, item.fileName)
  files.set(item.fileName, item.code)
}
const manifest = {
  version: 1,
  entries: Object.fromEntries([...entries].map(([name, specifier]) => {
    const file = filesByEntry.get(name)
    if (!file) throw new Error(`Missing browser entry ${specifier}`)
    return [specifier, file]
  })),
  integrity: Object.fromEntries([...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([file, contents]) => [
    file, `sha256-${createHash('sha256').update(contents).digest('base64')}`,
  ])),
}
await mkdir(directory, { recursive: true })
const stage = await mkdtemp(join(directory, '.browser-assets-'))
try {
  await Promise.all([...files].map(([file, code]) => writeFile(join(stage, file), code)))
  await writeFile(join(stage, licenses.fileName), licenses.source)
  await writeFile(join(stage, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  for (const file of files.keys()) await rename(join(stage, file), join(directory, file))
  await rename(join(stage, licenses.fileName), join(directory, licenses.fileName))
  await rename(join(stage, 'manifest.json'), join(directory, 'manifest.json'))
} finally {
  await rm(stage, { recursive: true, force: true })
}
