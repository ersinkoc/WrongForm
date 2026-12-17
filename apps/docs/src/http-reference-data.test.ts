import { expect, test } from 'vitest'
import { filterOperations, parseHttpReference } from './http-reference-data.js'

const response = { description: 'OK' }
const contract = {
  openapi: '3.1.2', info: { version: '1.0.0' },
  paths: {
    '/api/v1/forms/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { operationId: 'getForm', summary: 'Read a form', responses: { '200': response } },
      patch: {
        operationId: 'updateForm', summary: 'Update a form', 'x-wrongform-authentication': 'required',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { const: 'example' } }],
        responses: { '200': response },
      },
    },
  },
}

test('indexes every operation, preserves contracts and searches across operation fields', () => {
  const { operations } = parseHttpReference(contract)
  expect(operations.map(operation => operation.id)).toEqual(['getForm', 'updateForm'])
  expect(operations[0]?.parameters[0]?.schema).toEqual({ type: 'string' })
  expect(operations[1]?.parameters.map(parameter => parameter.schema)).toEqual([{ const: 'example' }])
  expect(operations[1]?.authentication).toBe('required')
  expect(filterOperations(operations, 'PATCH /API/v1/forms').map(operation => operation.id)).toEqual(['updateForm'])
  expect(filterOperations(operations, 'read getForm').map(operation => operation.id)).toEqual(['getForm'])
})

test('rejects duplicate or unsafe links and an empty reference', () => {
  const fixture = (id: string) => ({
    ...contract, paths: { ...contract.paths, '/healthz': { get: { operationId: id, summary: 'Health', responses: { '200': response } } } },
  })
  expect(() => parseHttpReference(fixture('getForm'))).toThrow('Repeated OpenAPI operation ID')
  expect(() => parseHttpReference(fixture('get/form'))).toThrow()
  expect(() => parseHttpReference({ ...contract, paths: {} })).toThrow('The OpenAPI document has no HTTP operations')
})
