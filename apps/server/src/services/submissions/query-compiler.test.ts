import fc from 'fast-check'
import type { SqlExecutor } from '@wrongform/kernel'
import { emptySchema } from '@wrongform/kernel'
import { querySchema } from '@wrongform/builder-core/query'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { expect, test, vi } from 'vitest'
import { compileSubmissionQuery, setSubmissionQueryTimeout } from './query-compiler.js'
import { submissionQueryFields } from './query-fields.js'

const base = emptySchema('en')
const nodeShape = { layout: { span: 12 }, props: {}, typeVersion: 1 } as const
const nodes: Node[] = [
  { ...nodeShape, id: 'nd_01', kind: 'section', type: 'layout/section', children: ['nd_02', 'nd_03'] },
  { ...nodeShape, id: 'nd_02', kind: 'field', type: 'fixture/text', key: 'title' },
  { ...nodeShape, id: 'nd_03', kind: 'field', type: 'fixture/number', key: 'rating' },
  { ...nodeShape, id: 'nd_04', kind: 'repeat', type: 'layout/repeat', key: 'team', children: ['nd_05'] },
  { ...nodeShape, id: 'nd_05', kind: 'field', type: 'fixture/text', key: 'name' },
]
const form: FormSchema = { ...base, pages: [{ id: 'pg_01', children: ['nd_01', 'nd_04'] }],
  nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
const catalog = submissionQueryFields(form, new Map([
  ['fixture/text', { exprType: 'string' as const }], ['fixture/number', { exprType: 'number' as const }],
]))
const compile = (raw: unknown) => compileSubmissionQuery(querySchema.parse(raw), catalog, ['tnt_example', 'frm_example'])

test('uses top-level fields, repeat count, stable order, and separate SQL parameters', () => {
  const pattern = 'Quarter _4 100%!'
  const query = compile({ filter: { and: [
    { field: 'values.title', op: 'contains', value: pattern },
    { field: 'values.rating', op: 'between', value: [1, 4] },
    { not: { field: 'values.team.$count', op: 'eq', value: 0 } },
  ] }, sort: [{ field: 'values.rating', dir: 'desc' }], columns: ['version', 'values.title'] })
  expect(query.parameters).toEqual(['tnt_example', 'frm_example', 'title', '%Quarter !_4 100!%!!%', 'rating', 1, 4, 'team', 0])
  expect(query.where).toContain("ILIKE $4::text ESCAPE '!'")
  expect(query.where).toContain('BETWEEN $6::numeric AND $7::numeric')
  expect(query.where).toContain('jsonb_array_length')
  expect(query.where).not.toContain(pattern)
  expect(query.where).not.toContain('rating')
  expect(query.orderBy).toContain('$5::text')
  expect(query.orderBy).toMatch(/DESC NULLS LAST, s\.id DESC$/)
  expect(query.columns).toEqual(['version', 'values.title'])
})

test.each([
  { filter: { field: 'values.name', op: 'eq', value: 'Rana' } },
  { filter: { field: 'values.missing', op: 'isEmpty' } },
  { filter: { field: 'values.rating', op: 'gt', value: '4' } },
  { filter: { field: 'values.team.$count', op: 'contains', value: '2' } },
  { filter: { field: 'createdAt', op: 'gt', value: 'this morning' } },
  { filter: { field: 'values.title', op: 'contains', value: 'Line\0Three' } },
  { sort: [{ field: 'tags', dir: 'asc' }] },
  { columns: ['values.name'] },
])('rejects a field or operation outside the publication %#', input => {
  expect(() => compile(input)).toThrow(expect.objectContaining({ code: 'validation.submission_query' }))
})

test('compiles exact list membership and preserves indexable status equality', () => {
  const query = compile({ filter: { and: [
    { field: 'status', op: 'eq', value: 'new' },
    { field: 'tags', op: 'contains', value: 'Operations' },
    { field: 'assignee', op: 'eq', value: null },
  ] } })
  expect(query.where).toContain('s.status = $3::text')
  expect(query.where).toContain('s.tags @> ARRAY[$4::text]')
  expect(query.where).toContain('s.assignee_id IS NULL')
  expect(query.parameters).toEqual(['tnt_example', 'frm_example', 'new', 'Operations'])
  expect(query.orderBy).toBe('s.created_at DESC NULLS LAST, s.id DESC')
})

test('applies the SQL deadline on the supplied transaction', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValue([])
  await setSubmissionQueryTimeout({ query })
  expect(query).toHaveBeenCalledExactlyOnceWith("SET LOCAL statement_timeout = '2s'")
})

test('keeps form keys and comparison text in parameter values', () => {
  const values = fc.stringMatching(/^[A-Za-z0-9 çİı_'"%!-]{1,60}$/u)
  fc.assert(fc.property(values, title => {
    const query = compile({ filter: { field: 'values.title', op: 'eq', value: title } })
    expect(query.where).toBe(compile({ filter: { field: 'values.title', op: 'eq', value: '' } }).where)
    expect(query.parameters.slice(2)).toEqual(['title', title])
  }))
})
