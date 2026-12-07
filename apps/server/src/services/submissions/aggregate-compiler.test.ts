import { emptySchema, createRegistryCatalog } from '@wrongform/kernel'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { aggregateQuerySchema } from '@wrongform/builder-core/query'
import { enabledFields } from '../builder-catalog/contributions.js'
import { submissionAggregateCatalog } from './aggregate-catalog.js'
import { compileSubmissionAggregate } from './aggregate-compiler.js'

const base = emptySchema('en')
const nodeShape = { kind: 'field', layout: { span: 12 }, props: {}, typeVersion: 1 } as const
const nodes: Node[] = [
  { ...nodeShape, id: 'nd_rating', key: 'rating', type: 'sample-fields/number' },
  { ...nodeShape, id: 'nd_sensitive', key: 'sensitive', type: 'sample-fields/number', sensitive: true },
  { ...nodeShape, id: 'nd_excluded', key: 'excluded', type: 'sample-fields/number', analytics: { exclude: true } },
  { ...nodeShape, id: 'nd_pii', key: 'pii', type: 'sample-fields/pii' },
  { ...nodeShape, id: 'nd_free', key: 'free', type: 'sample-fields/text' },
  { ...nodeShape, id: 'nd_choice', key: 'choice', type: 'sample-fields/text',
    props: { options: [{ value: 'range_a', label: { en: 'Range A' } }] } },
  { ...nodeShape, id: 'nd_dynamic', key: 'dynamic', type: 'sample-fields/text',
    props: { optionsSource: { kind: 'dataset', datasetKey: 'directory', valueColumn: 'id', labelColumn: 'name' },
      options: [{ value: 'example', label: { en: 'Example' } }] } },
  { ...nodeShape, id: 'nd_old', key: 'old', type: 'sample-fields/number', typeVersion: 2 },
]
const schema: FormSchema = { ...base, pages: [{ id: 'pg_01', children: nodes.map(node => node.id) }],
  nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
const enabled = new Set(['sample-fields'])
const registry = createRegistryCatalog(() => enabled)
for (const [name, exprType] of [['number', 'number'], ['pii', 'number'], ['text', 'string']] as const) {
  const definition = { name, kind: 'field', version: 1, propsSchema: v.object({}), exprType, pii: name === 'pii' }
  registry.fields.register('sample-fields', definition)
}
const catalog = submissionAggregateCatalog(schema, enabledFields(registry, enabled), 'en')
const scope = { tenantId: 'tnt_fixture', formId: 'frm_fixture', workspaceId: 'ws_fixture', versionId: 'fv_fixture' }
const compile = (raw: unknown) => compileSubmissionAggregate(aggregateQuerySchema.parse(raw), catalog, scope)
const count = [{ op: 'count', as: 'total' }]

test('restricts the catalog to published aggregate-safe fields', () => {
  expect([...catalog.keys()]).toEqual(['createdAt', 'updatedAt', 'status', 'values.rating', 'values.choice'])
  expect(catalog.get('values.choice')?.choices).toEqual(new Map([['range_a', 'Range A']]))
})

test.each([
  { groupBy: [{ field: 'values.rating' }] },
  { groupBy: [{ field: 'createdAt' }] },
  { groupBy: [{ field: 'status', bucket: 'week' }] },
  { filter: { not: { field: 'respondentEmail', op: 'isNotEmpty' } } },
  { filter: { field: 'values.choice', op: 'contains', value: 'range' } },
  { filter: { field: 'values.choice', op: 'eq', value: 'unknown' } },
  { metrics: [{ op: 'sum', field: 'values.choice', as: 'total' }] },
])('rejects disallowed fields, buckets and operations %#', input => {
  expect(() => compile({ metrics: count, ...input })).toThrow(expect.objectContaining({ code: 'validation.submission_aggregate' }))
})

test('parameterizes field keys and choice mappings, with a current publication constraint', () => {
  const query = compile({ groupBy: [{ field: 'values.choice' }], metrics: count,
    filter: { field: 'values.rating', op: 'gte', value: 13 }, sort: [{ by: 'total', dir: 'desc' }], limit: 3 })
  expect(query.parameters.slice(0, 3)).toEqual([scope.tenantId, scope.formId, scope.workspaceId])
  const publication = '$' + (query.parameters.indexOf(scope.versionId) + 1)
  expect(query.parameters).toContain('choice')
  expect(query.parameters).toContain('rating')
  expect(query.parameters).toContain(13)
  expect(query.parameters).toContain('{"range_a":"Range A"}')
  expect(query.statement).toContain('s.form_version_id = ' + publication)
  expect(query.statement).toContain('f.current_version_id = ' + publication)
  expect(query.statement).toContain('ORDER BY m0 DESC NULLS LAST, d0 ASC NULLS LAST')
  expect(query.statement).not.toContain('Range A')
})

test('keeps form-independent aggregates available across publications', () => {
  const query = compile({ groupBy: [{ field: 'createdAt', bucket: 'week' }], metrics: count })
  expect(query.statement).not.toContain('s.form_version_id')
  expect(query.statement).toContain("AT TIME ZONE 'UTC'")
  expect(query.parameters).toEqual([scope.tenantId, scope.formId, scope.workspaceId, 'week', 100])
})
