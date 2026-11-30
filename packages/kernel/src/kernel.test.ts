import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { createWrongformKernel } from './index.js'
import type { PluginDiscoveryOptions } from './index.js'

const workspaces: string[] = []

interface TestPlugin {
  readonly id: string
  readonly code: string
  readonly trust?: 'core' | 'platform'
  readonly engine?: string
  readonly dependsOn?: Record<string, string>
}

async function bootFixture(plugins: readonly TestPlugin[]) {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-kernel-'))
  workspaces.push(directory)
  const trace = join(directory, 'trace')
  const installations: PluginDiscoveryOptions['plugins'][number][] = []
  const lock: Record<string, unknown> = {}
  const corePackages = new Map<string, string>()
  for (const plugin of plugins) {
    const { id, code, trust = 'platform', engine = '*' } = plugin
    const version = '1.2.0'
    const packageName = `@fixture/${id}`
    installations.push({ id, trust, version, package: packageName })
    if (trust === 'core') corePackages.set(id, packageName)
    lock[id] = { trust, version, package: packageName, permissions: [] }
    const root = join(directory, 'node_modules', packageName)
    const dist = join(root, 'dist')
    await mkdir(dist, { recursive: true })
    const source = `import { appendFileSync } from 'node:fs';\nconst log = message => appendFileSync(${JSON.stringify(trace)}, message + '\\n');\n${code}`
    const integrity = `sha256-${createHash('sha256').update(source).digest('base64')}`
    const manifest = {
      id, trust, engine, version, dependsOn: plugin.dependsOn ?? {}, displayName: { en: id },
      description: { en: id }, author: 'WrongForm', license: 'MIT', contributes: ['fields'],
      entries: { server: './server.js' }, integrity: { server: integrity },
    }
    await Promise.all([
      writeFile(join(root, 'package.json'), JSON.stringify({ name: packageName, version, type: 'module' })),
      writeFile(join(dist, 'plugin.json'), JSON.stringify(manifest)),
      writeFile(join(dist, 'server.js'), source),
    ])
  }
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: lock }))
  return {
    trace,
    options: { directory, plugins: installations, corePackages, enabledPluginIds: () => new Set(['consumer']) },
  }
}

afterEach(async () => {
  await Promise.all(workspaces.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

test('loads the actual server modules in dependency order and isolates platform failures', async () => {
  const untouched = 'log("unexpected"); export default () => {}'
  const { options, trace } = await bootFixture([
    {
      id: 'consumer', dependsOn: { provider: '^1.0.0' },
      code: 'log("consumer import"); export default ctx => { ctx.fields.register({ name: ctx.services.use("provider.name") }); log("consumer setup") }',
    },
    { id: 'needs-invalid', dependsOn: { 'invalid-engine': '*' }, code: untouched },
    { id: 'invalid-engine', engine: '>=10.0.0', code: untouched },
    { id: 'invalid-dep', dependsOn: { provider: '^2.0.0' }, code: untouched },
    { id: 'invalid-export', code: 'export default { setup() {} }' },
    { id: 'import-failure', code: 'throw Error("broken module")' },
    {
      id: 'provider', engine: '^0.0.0',
      code: 'log("provider import"); export default ctx => { ctx.services.provide("provider.name", "field"); log("provider setup") }',
    },
  ])
  const kernel = await createWrongformKernel({
    ...options, plugins: [...options.plugins, { id: 'unlocked', package: '@fixture/unlocked', version: '1.2.0', trust: 'platform' }],
  })
  try {
    expect(await readFile(trace, 'utf8')).toBe('provider import\nprovider setup\nconsumer import\nconsumer setup\n')
    expect((await kernel.registries.fields.forTenant('tenant')).map(field => field.fullName)).toEqual(['consumer/field'])
    expect(kernel.plugins.status('consumer')).toEqual({ state: 'ready' })
    for (const [id, code] of [
      ['needs-invalid', 'plugin.dependency_unavailable'], ['invalid-engine', 'plugin.engine_incompatible'],
      ['invalid-dep', 'plugin.dependency_incompatible'], ['unlocked', 'plugin.lock_mismatch'],
      ['invalid-export', 'plugin.invalid_server_entry'], ['import-failure', 'plugin.server_import_failed'],
    ] as const) {
      expect(kernel.plugins.status(id)).toMatchObject({ state: 'failed', error: { code } })
    }
  } finally {
    await kernel.stop()
  }
  expect(kernel.registries.fields.list()).toEqual([])
})

test('a failed core compatibility check rejects startup before running any module', async () => {
  const code = 'log("unexpected"); export default () => {}'
  const { trace, options } = await bootFixture([
    { id: 'independent', code },
    { id: 'core-example', code, trust: 'core', engine: '>=10.0.0' },
  ])
  await expect(createWrongformKernel(options)).rejects.toMatchObject({ code: 'plugin.engine_incompatible' })
  await expect(readFile(trace)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('a compatible version cycle rejects before evaluating modules', async () => {
  const code = 'log("unexpected"); export default () => {}'
  const { trace, options } = await bootFixture([
    { id: 'first', code, dependsOn: { second: '*' } },
    { id: 'second', code, dependsOn: { first: '*' } },
  ])
  await expect(createWrongformKernel(options)).rejects.toThrow(/circular dependency/i)
  await expect(readFile(trace)).rejects.toMatchObject({ code: 'ENOENT' })
})
