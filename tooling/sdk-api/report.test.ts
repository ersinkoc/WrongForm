import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from 'vitest'
import { reportSdkApi } from './report.js'

test('reports all public entry declarations in stable order and detects drift', async () => {
  const path = await mkdtemp(join(tmpdir(), 'wrongform-sdk-api-'))
  const directory = pathToFileURL(path + sep)
  try {
    await Promise.all([
      writeFile(new URL('package.json', directory), JSON.stringify({
        name: '@fixture/sdk',
        exports: { './client': { types: './client.d.ts' }, '.': { types: './index.d.ts' } },
      })),
      writeFile(new URL('index.d.ts', directory), 'export declare const version: string;\r\n'),
      writeFile(new URL('client.d.ts', directory), 'export type { Client } from "./shared.js";\n'),
      writeFile(new URL('shared.d.ts', directory), 'export interface Client {}\n'),
    ])
    expect(await reportSdkApi(directory, 'check')).toBe(false)
    expect(await reportSdkApi(directory, 'write')).toBe(true)
    const report = await readFile(new URL('api.md', directory), 'utf8')
    expect(report).toContain('## `@fixture/sdk`\n\n```ts\nexport declare const version: string;')
    expect(report).toContain('## `@fixture/sdk/client`\n\n```ts\nexport type { Client } from "./shared.js";')
    expect(report).toContain('### Shared declarations in `shared.d.ts`\n\n```ts\nexport interface Client {}')
    expect(report.indexOf('## `@fixture/sdk`')).toBeLessThan(report.indexOf('## `@fixture/sdk/client`'))
    expect(report).not.toContain('\r')
    expect(await reportSdkApi(directory, 'check')).toBe(true)
    await writeFile(new URL('shared.d.ts', directory), 'export interface Client { readonly name: string }\n')
    expect(await reportSdkApi(directory, 'check')).toBe(false)
    expect(await readFile(new URL('api.md', directory), 'utf8')).toBe(report)
  } finally {
    await rm(path, { recursive: true, force: true })
  }
})
