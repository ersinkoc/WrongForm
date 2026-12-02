import { expect, test } from 'vitest'
import { opSchema } from '../ops/schemas.js'
import { parseAiProposal } from './temp-ids.js'
import { aiProposalTool } from './tool-schema.js'

const section = {
  id: '$new:section', kind: 'section', type: 'sample/section', typeVersion: 1,
  props: {}, layout: { span: 12 }, children: ['$new:field'],
}
const field = {
  id: '$new:field', kind: 'field', type: 'sample/text', typeVersion: 1, key: 'name', layout: { span: 12 },
  label: { en: 'Keep $new:field as literal text' }, props: { example: '$new:field' },
  logic: { visible: "status == '$new:field'" },
}

function ids() {
  let nodes = 0
  let pages = 0
  return { node: () => `nd_Q${++nodes}` as const, page: () => `pg_P${++pages}` as const }
}

test('describes actual operation branches and usable structural references in the tool schema', () => {
  const descriptor = JSON.stringify(aiProposalTool.inputSchema)
  expect(aiProposalTool.name).toBe('propose_changes')
  for (const kind of ['node.insert', 'page.move', 'page.set', 'form.set', 'variable.upsert']) {
    expect(descriptor).toContain(`"const":"${kind}"`)
  }
  expect(descriptor).toContain('$new:')
  expect(descriptor).toContain('nd_')
  expect(descriptor).not.toContain('form.restore')
  expect(descriptor).not.toContain('"$ref":"#"')
  expect(aiProposalTool.inputSchema).toHaveProperty('$defs.jsonValue')
  expect(descriptor.match(/"#\/\$defs\/node"/gu)).toHaveLength(3)
  for (const [, name] of descriptor.matchAll(/"\$ref":"#\/\$defs\/([^"]+)"/gu)) {
    expect(aiProposalTool.inputSchema).toHaveProperty('$defs.' + name)
  }
})

test('allocates pages, sections and children and preserves literal text and WFX', () => {
  const input = {
    summary: '  Collect contact details  ',
    ops: [
      { kind: 'page.insert', index: 1, page: { id: '$new:last', children: [] } },
      { kind: 'page.insert', index: 1, page: { id: '$new:page', children: ['$new:section'],
        next: [{ when: 'true', goto: '$new:last' }] }, nodes: [section, field] },
      { kind: 'node.insert', index: 1, parent: { node: '$new:section' }, node: { ...field, id: '$new:other', key: 'other' }, descendants: [] },
      { kind: 'node.move', index: 0, parent: { page: '$new:last' }, nodeId: '$new:other' },
      { kind: 'page.set', pageId: 'pg_01', path: ['next'], value: [{ when: 'true', goto: '$new:page' }, { when: 'false', goto: '$submit' }] },
      { kind: 'node.set', nodeId: '$new:field', path: ['label', 'en'], value: '$new:field' },
    ],
  }
  const inputCopy = structuredClone(input)
  const parsed = parseAiProposal(input, ids())
  if (!parsed.success) expect.unreachable(parsed.error.message)
  expect(parsed.data.summary).toBe('Collect contact details')
  expect(parsed.data.ops.every(op => opSchema.safeParse(op).success)).toBe(true)
  expect(parsed.data.ops).toEqual([
    { kind: 'page.insert', index: 1, page: { id: 'pg_P1', children: [] } },
    { kind: 'page.insert', index: 1, page: { id: 'pg_P2', children: ['nd_Q1'], next: [{ when: 'true', goto: 'pg_P1' }] },
      nodes: [{ ...section, id: 'nd_Q1', children: ['nd_Q2'] }, { ...field, id: 'nd_Q2' }] },
    { kind: 'node.insert', index: 1, parent: { node: 'nd_Q1' }, node: { ...field, id: 'nd_Q3', key: 'other' }, descendants: [] },
    { kind: 'node.move', index: 0, parent: { page: 'pg_P1' }, nodeId: 'nd_Q3' },
    { kind: 'page.set', pageId: 'pg_01', path: ['next'], value: [{ when: 'true', goto: 'pg_P2' }, { when: 'false', goto: '$submit' }] },
    { kind: 'node.set', nodeId: 'nd_Q2', path: ['label', 'en'], value: '$new:field' },
  ])
  expect(input).toEqual(inputCopy)
})

test('rejects duplicate, missing and cross-kind labels, concrete identities for new rows, and unsupported operations', () => {
  const insert = { kind: 'node.insert', index: 0, parent: { page: 'pg_01' }, node: field, descendants: [] }
  const page = { kind: 'page.insert', index: 0, page: { id: '$new:page', children: [] } }
  const proposal = (ops: unknown[]) => parseAiProposal({ summary: 'Edit', ops }, ids())
  expect(proposal([insert, insert])).toMatchObject({ success: false, error: { message: expect.stringContaining('$new:field') } })
  expect(proposal([{ ...insert, parent: { node: '$new:missing' } }])).toMatchObject({ success: false,
    error: { message: expect.stringContaining('$new:missing') } })
  expect(proposal([page, { kind: 'node.delete', nodeId: '$new:page' }])).toMatchObject({ success: false,
    error: { message: expect.stringContaining('node') } })
  expect(proposal([{ ...insert, node: { ...field, id: 'nd_01' } }])).toMatchObject({ success: false, error: { stage: 'schema' } })
  expect(proposal([{ ...page, page: { ...page.page, id: 'pg_01' } }])).toMatchObject({ success: false, error: { stage: 'schema' } })
  expect(proposal([{ kind: 'form.restore', nodes: {} }])).toMatchObject({ success: false, error: { stage: 'schema' } })
  expect(proposal([{ ...insert, index: -1 }])).toMatchObject({ success: false, error: { message: expect.stringContaining('index') } })
})
