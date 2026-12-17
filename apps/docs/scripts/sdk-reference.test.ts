import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from 'vitest'
import { buildSdkReference } from './sdk-reference.js'

test('documents only packaged exports, groups shared declarations and preserves public aliases', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-sdk-reference-'))
  const url = pathToFileURL(directory + sep)
  async function write(name: string, value: string) { await writeFile(join(directory, name), value) }
  try {
    await Promise.all([
      write('package.json', JSON.stringify({
        name: '@fixture/sdk', version: '1.0.0', type: 'module', exports: { '.': { types: './index.d.ts' }, './client': { types: './client.d.ts' } },
      })),
      write('index.d.ts', `
        export { Setup, compile as compileForm, Widget as ServerWidget } from './shared.js'
        export interface Variant { server: true }
        declare const hidden: string
      `),
      write('client.d.ts', `
        export { Setup } from './shared.js'
        export interface Variant { client: true }
      `),
      write('shared.d.ts', `
        /** Plugin setup context. */
        export interface Setup { active: boolean }
        export declare const compile: (name: string) => string
        export declare class Widget {}
      `),
    ])
    const data = await buildSdkReference(url)
    expect(data.entries.map(entry => entry.id)).toEqual(['compileForm', 'ServerWidget', 'Setup', 'Variant-root', 'Variant-client'])
    expect(data.entries.find(entry => entry.id === 'Setup')).toMatchObject({
      imports: ['@fixture/sdk', '@fixture/sdk/client'], kind: 'interface', description: 'Plugin setup context.',
    })
    expect(data.entries.find(entry => entry.id === 'compileForm')).toMatchObject({
      name: 'compileForm', declaredName: 'compile', declaration: 'declare const compile: (name: string) => string;',
    })
    expect(data.entries.find(entry => entry.id === 'Variant-client')?.declaration).toContain('client: true')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 20_000)
