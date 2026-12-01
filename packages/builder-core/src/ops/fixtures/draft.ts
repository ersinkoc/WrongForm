import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, NodeId } from '@wrongform/schema'
import type { Op, Transaction } from '../../index.js'

export const field = (id: NodeId): FieldNode => ({
  id, kind: 'field', type: 'core-fields/text', typeVersion: 1, key: id.toLowerCase(), props: {}, layout: { span: 12 },
})

export function draft(): FormSchema {
  const form = emptySchema('en')
  return { ...form, settings: { ...form.settings, mode: 'wizard' },
    pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03'] }, { id: 'pg_02', children: ['nd_04', 'nd_05'] }],
    nodes: {
      nd_01: field('nd_01'), nd_02: field('nd_02'), nd_03: field('nd_03'), nd_06: field('nd_06'),
      nd_04: { id: 'nd_04', kind: 'section', type: 'core-fields/section', typeVersion: 1, children: ['nd_06'], layout: { span: 12 }, props: {} },
      nd_05: { id: 'nd_05', kind: 'section', type: 'core-fields/section', typeVersion: 1, children: [], layout: { span: 12 }, props: {} },
    },
  }
}

export const transaction = (txId: string, ops: readonly Op[], baseRev = 0): Transaction =>
  ({ txId, baseRev, source: 'user', ops: ops.map((op, index) => ({ opId: `${txId}-${index}`, op })) })
