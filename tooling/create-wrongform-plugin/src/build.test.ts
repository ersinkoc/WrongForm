import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runtimeConfigSchema } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { buildPluginPackage, checkPluginPackage } from './build.js'

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, mkdtemp: vi.fn(fs.mkdtemp) }
})

async function withPackage(testPackage: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-package-'))
  try {
    await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), join(directory, 'node_modules'), 'junction')
    const files = {
      'package.json': JSON.stringify({ name: 'wrongform-plugin-build-test', type: 'module', version: '1.2.3' }),
      'wrongform.plugin.ts': `
import { definePlugin } from '@wrongform/plugin-sdk'
import { v } from '@oxog/vld'
export default definePlugin({
  id: 'build-test', version: '1.2.3', engine: '*', trust: 'platform', author: 'Fixture', license: 'MIT',
  displayName: { en: 'Build test' }, description: { en: 'Artifact testing' }, contributes: ['fields'],
  configScope: 'platform', config: v.strictObject({ name: v.string().default('Fixture') }),
  entries: { server: './server.ts', runtime: './runtime.tsx', builder: './builder.ts', print: './print.tsx' },
})
`,
      'server.ts': `
import { defineFieldType, defineServer } from '@wrongform/plugin-sdk'
import { v } from '@oxog/vld'
export default defineServer(ctx => {
  ctx.config.platform()
  ctx.fields.register(defineFieldType({
    name: 'sample', version: 1, kind: 'field', category: 'basic', icon: 'text', label: { en: 'Sample' },
    propsSchema: v.strictObject({}), defaultProps: {}, valueSchema: () => v.string(), exprType: 'string',
    ai: { description: 'Test field' },
  }))
})
`,
      'runtime.tsx': `
import { defineRuntime } from '@wrongform/plugin-sdk/client'
export default defineRuntime(ctx => ctx.fields.registerRenderer('sample', () => <input aria-label="Sample" />))
`,
      'builder.ts': `
import { defineBuilder } from '@wrongform/plugin-sdk/client'
export default defineBuilder(ctx => ctx.fields.registerInspector('sample', () => null))
`,
      'print.tsx': `
import { definePrint } from '@wrongform/plugin-sdk/client'
export default definePrint(ctx => ctx.fields.registerPrinter('sample', () => <span>Sample</span>))
`,
    }
    await Promise.all(Object.entries(files).map(([name, contents]) => writeFile(join(directory, name), contents)))
    await testPackage(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('compiles four ESM bundles, hashes them and runs conformance against the artifacts', { timeout: 30_000 }, async () => {
  await withPackage(async directory => {
    const manifest = await buildPluginPackage(directory)
    const dist = join(directory, 'dist')
    expect(vi.mocked(mkdtemp).mock.calls.map(([prefix]) => dirname(prefix))).not.toContain(dist)
    expect((await readdir(dist)).sort()).toEqual(['builder.js', 'plugin.json', 'print.js', 'runtime.js', 'server.js'])
    expect(manifest.entries).toEqual({ server: './server.js', runtime: './runtime.js', builder: './builder.js', print: './print.js' })
    for (const [entry, integrity] of Object.entries(manifest.integrity)) {
      const bytes = await readFile(join(dist, `${entry}.js`))
      expect(integrity).toBe(`sha256-${createHash('sha256').update(bytes).digest('base64')}`)
    }
    expect(await readFile(join(dist, 'runtime.js'), 'utf8')).toMatch(/from\s*"react\/jsx-runtime"/u)
    expect(await readFile(join(dist, 'server.js'), 'utf8')).toContain('from "@oxog/vld"')
    const server: unknown = await import(/* @vite-ignore */ pathToFileURL(join(dist, 'server.js')).href)
    expect(server).toHaveProperty('configSchema')
    if (typeof server === 'object' && server !== null && 'configSchema' in server) {
      expect(runtimeConfigSchema.parse(server.configSchema).parse({})).toEqual({ name: 'Fixture' })
    }
    expect(await checkPluginPackage(directory)).toEqual([])
    const lock = join(dist, '.wrongform-build.lock')
    await writeFile(lock, '')
    await expect(buildPluginPackage(directory)).rejects.toMatchObject({ code: 'conflict.plugin_build' })
    await rm(lock)
    expect(await checkPluginPackage(directory)).toEqual([])
    await writeFile(join(dist, 'runtime.js'), 'export default () => {}')
    await expect(checkPluginPackage(directory)).rejects.toMatchObject({ code: 'plugin.integrity_mismatch' })
  })
})

test('minifies production browser code while keeping the development and server outputs usable', async () => {
  await withPackage(async directory => {
    await writeFile(join(directory, 'runtime.tsx'), `
import { defineRuntime } from '@wrongform/plugin-sdk/client'
const buildLabel = process.env.NODE_ENV === 'production' ? 'Release sample' : 'Development sample'
export default defineRuntime(ctx => ctx.fields.registerRenderer('sample', () => <input aria-label={buildLabel} />))
`)
    const dist = join(directory, 'dist')
    const release = await buildPluginPackage(directory)
    const published = await readFile(join(dist, 'runtime.js'), 'utf8')
    const server = await readFile(join(dist, 'server.js'))
    expect(published).toContain('Release sample')
    expect(published).not.toContain('Development sample')
    expect(await checkPluginPackage(directory)).toEqual([])

    const development = await buildPluginPackage(directory, { development: true })
    const readable = await readFile(join(dist, 'runtime.js'), 'utf8')
    expect(readable).toContain('Development sample')
    expect(readable.length).toBeGreaterThan(published.length)
    expect(development.integrity.runtime).not.toBe(release.integrity.runtime)
    expect(development.integrity.server).toBe(release.integrity.server)
    expect(await readFile(join(dist, 'server.js'))).toEqual(server)
    expect(await checkPluginPackage(directory)).toEqual([])
  })
})

test('leaves the previous distribution intact when a source entry fails to compile', async () => {
  await withPackage(async directory => {
    await buildPluginPackage(directory)
    const manifest = join(directory, 'dist', 'plugin.json')
    const original = await readFile(manifest, 'utf8')
    await writeFile(join(directory, 'server.ts'), 'invalid syntax @ public')
    await expect(buildPluginPackage(directory)).rejects.toThrow()
    expect(await readFile(manifest, 'utf8')).toBe(original)
    expect(await checkPluginPackage(directory)).toEqual([])
  })
})
