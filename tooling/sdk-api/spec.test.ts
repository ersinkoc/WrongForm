import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from 'vitest'
import { reportSdkApi } from './report.ts'
import { updateSdkSpec } from './spec.ts'

const spec = [
  '<!-- sdk-registries:start -->',
  'Old table',
  '<!-- sdk-registries:end -->',
  '<!-- sdk-hooks:start -->',
  '| Hook | Description |',
  '| --- | --- |',
  '| `form.saved` | A narrative description |',
  '| `file.saved` | Another description |',
  '<!-- sdk-hooks:end -->',
].join('\n')

test('reads public aliases and inherited registry methods, and checks documented hooks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-sdk-spec-'))
  const root = join(directory, 'index.d.ts')
  const client = join(directory, 'client.d.ts')
  const packageRoot = pathToFileURL(directory + sep)
  const specFile = new URL('sdk.md', packageRoot)
  try {
    await Promise.all([
      writeFile(root, `
        type Contribution = 'fields' | 'httpRoutes'
        export { Contribution as PluginContribution }
        export interface HookMap { 'form.saved': string; 'file.saved': string }
        export interface ServerContext {
          fields: { register(field: string): void }
          http: { route(path: string): void }
        }
      `),
      writeFile(client, `
        interface Registry { register(field: string): void }
        export interface RuntimeContext { fields: Registry & { registerRenderer(): void; registerFlag: true } }
        export interface BuilderContext {}
        export interface PrintContext {}
      `),
      writeFile(new URL('package.json', packageRoot), JSON.stringify({
        name: '@fixture/sdk', exports: { '.': { types: './index.d.ts' }, './client': { types: './client.d.ts' } },
      })),
      writeFile(specFile, spec),
    ])
    const updated = updateSdkSpec(root, client, spec)
    expect(updated).toContain('| `fields` | `register` | `register`, `registerRenderer` | — | — |')
    expect(updated).toContain('| `httpRoutes` | `http.route` | — | — | — |')
    expect(updated).toContain('A narrative description')
    expect(() => updateSdkSpec(root, client, spec.replace('`file.saved`', '`form.saved`'))).toThrow('Duplicate documented hook: form.saved')
    expect(() => updateSdkSpec(root, client, spec.replace('`file.saved`', '`old.saved`'))).toThrow('missing: file.saved; unknown: old.saved')
    expect(() => updateSdkSpec(root, client, spec.replace('<!-- sdk-registries:end -->', ''))).toThrow('Expected one sdk-registries marker pair')
    expect(await reportSdkApi(packageRoot, 'write')).toBe(true)
    expect(await reportSdkApi(packageRoot, 'check', specFile)).toBe(false)
    expect(await readFile(specFile, 'utf8')).toBe(spec)
    expect(await reportSdkApi(packageRoot, 'write', specFile)).toBe(true)
    expect(await readFile(specFile, 'utf8')).toBe(updated)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 30_000)
