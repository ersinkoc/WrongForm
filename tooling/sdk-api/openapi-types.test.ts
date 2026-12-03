import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { generateOpenApiTypes } from './openapi-types.js'

const path = '/api/v1/forms/{id}'
const document = {
  openapi: '3.1.2', info: { title: 'Forms', version: '1' },
  paths: { [path]: {
    parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
    patch: {
      operationId: 'updateForm',
      parameters: [{ in: 'header', name: 'If-Match', required: true, schema: { type: 'string' } },
        { in: 'query', name: 'preview', schema: { type: 'boolean' } }],
      requestBody: { required: true, content: { 'application/json': { schema: {
        allOf: [{ type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false },
          { type: 'object', properties: { range: { type: 'array', prefixItems: [{ type: 'number' }, { type: 'number' }], items: false, minItems: 2 } } }],
      } } } },
      responses: {
        200: { description: 'Updated', headers: { ETag: { schema: { type: 'string' } } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/tag~1tree~0x' } } } },
        204: { description: 'No content' },
        206: { description: 'Partial content', headers: { 'Content-Range': { schema: { type: 'string' } } },
          content: { 'application/octet-stream': {}, 'text/plain': {} } },
      },
    },
  } },
  components: { schemas: {
    'tag/tree~x': { $id: 'https://example.test/tree', type: 'object', required: ['label'], additionalProperties: false,
      properties: { label: { enum: ['branch', 'leaf'] }, children: { type: 'array', items: { $ref: '#' } } } },
  } },
}

function reverseKeys(input: unknown): unknown {
  if (Array.isArray(input)) return input.map(reverseKeys)
  if (typeof input !== 'object' || input === null) return input
  return Object.fromEntries(Object.keys(input).reverse().map(key => [key, reverseKeys(Object.getOwnPropertyDescriptor(input, key)?.value)]))
}

test('generates and compiles stable types for HTTP operations and recursive schemas', async () => {
  const generated = generateOpenApiTypes(document)
  expect(generateOpenApiTypes(reverseKeys(document))).toBe(generated)
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-openapi-types-'))
  try {
    const cli = fileURLToPath(new URL('./openapi-types.ts', import.meta.url))
    const compiler = fileURLToPath(new URL('../../node_modules/typescript-native/bin/tsc', import.meta.url))
    const input = join(directory, 'openapi.json')
    const output = join(directory, 'api.d.ts')
    const usage = join(directory, 'use-api.ts')
    await writeFile(input, JSON.stringify(document))
    execFileSync(process.execPath, [cli, input, output])
    expect(await readFile(output, 'utf8')).toBe(generated)
    await writeFile(usage, `
import type { OpenApiComponents, OpenApiOperations, OpenApiPaths } from './api.js'
type Update = OpenApiPaths['${path}']['patch']
const route: OpenApiOperations['updateForm']['path'] = '${path}'
const params: Update['parameters'] = { path: { id: 'one' }, header: { 'If-Match': 'etag' }, query: {} }
const body: Update['requestBody']['content']['application/json'] = { title: 'Team', range: [1, 2] }
const response: Update['responses'][200] = { headers: { ETag: 'etag' }, content: { 'application/json': {
  label: 'branch', children: [{ label: 'leaf' }],
} } }
const tree: OpenApiComponents['tag/tree~x'] = response.content['application/json']
const empty: Update['responses'][204] = {}
const range: Update['responses'][206]['headers']['Content-Range'] = 'bytes 0-3/10'
const download: Update['responses'][206]['content']['application/octet-stream'] = new Blob(['part'])
const textBody: Update['responses'][206]['content']['text/plain'] = { unspecified: true }
// @ts-expect-error Raw content is a Blob.
const badDownload: typeof download = 'part'
// @ts-expect-error The revision header is required.
const missingRevision: Update['parameters']['header'] = {}
// @ts-expect-error The range has two positions.
const shortRange: typeof body = { title: 'Team', range: [1] }
// @ts-expect-error Recursive children use the same label contract.
const invalidTree: typeof tree = { label: 'branch', children: [{ label: 'unknown' }] }
`)
    const checked = spawnSync(process.execPath, [compiler, '--noEmit', '--strict', '--module', 'NodeNext', '--target', 'ES2023', usage], {
      encoding: 'utf8', cwd: directory,
    })
    expect(checked.status, checked.stdout + checked.stderr).toBe(0)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('rejects repeated operations and schema references outside the input document', () => {
  const existing = document.paths[path].patch
  expect(() => generateOpenApiTypes({ ...document, paths: { [path]: { patch: existing, put: existing } } }))
    .toThrow('Repeated operation ID updateForm')
  for (const reference of ['#/components/schemas/Missing', 'https://example.test/types.json']) {
    const components = { schemas: { Example: { $ref: reference } } }
    expect(() => generateOpenApiTypes({ ...document, paths: {}, components })).toThrow(reference)
  }
})
