import { expect, test } from 'vitest'
import { inspectHttpContract } from './http-contract.js'

const closed = { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false }
const open = { type: 'object', properties: { role: { type: 'string' } } }
const json = (schema: unknown) => ({ content: { 'application/json': { schema } } })
const spec = (operation: Record<string, unknown>, path = '/items', extra = {}) => ({
  openapi: '3.1.2', paths: { [path]: { post: { operationId: 'createItem', responses: { 200: json(closed) }, ...operation } } }, ...extra,
})
const problems = (input: unknown, capabilities: readonly string[] = []) => inspectHttpContract(input, new Set(capabilities)).problems

test('accepts closed bodies, free-form maps and references', () => {
  const input = spec({
    requestBody: json({ anyOf: [{ $ref: '#/components/schemas/Item' }, { type: 'object', additionalProperties: { type: 'string' } }] }),
  }, '/items', { components: { schemas: { Item: { ...closed, properties: { children: { type: 'array', items: { $ref: '#/components/schemas/Item' } } } } } } })
  expect(inspectHttpContract(input, new Set())).toEqual({ operations: 1, problems: [] })
})

test('reports undeclared fields in nested request bodies and successful responses', () => {
  expect(problems(spec({
    requestBody: json({ ...closed, properties: { members: { type: 'array', items: { oneOf: [closed, open] } } } }),
    responses: { 200: json(open), 400: json(open) },
  }))).toEqual([
    'createItem: request body accepts undeclared fields at .members[]',
    'createItem: 200 response accepts undeclared fields at (root)',
  ])
})

test('refuses new credentials in addresses and stale exceptions', () => {
  const parameters = [{ name: 'token', in: 'path' }, { name: 'X-Token', in: 'header' }, { name: 'limit', in: 'query' }]
  expect(problems(spec({ parameters }, '/items/{token}'))).toEqual(['createItem: token is sent in the address /items/{token}'])
  expect(problems(spec({ parameters }, '/items/{token}'), ['createItem'])).toEqual([])
  expect(problems(spec({}), ['createItem'])).toEqual(['createItem: remove the unused address capability entry'])
})

test('rejects unresolved and external references', () => {
  for (const $ref of ['https://example.test/schema.json', '#/components/missing/Item']) {
    expect(() => problems(spec({ requestBody: json({ $ref }) }))).toThrow()
  }
})
