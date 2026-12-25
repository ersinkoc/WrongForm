import { v } from '@oxog/vld'
import { dataKeySchema, exprSchema, formSchema, localeSchema, nodeIdSchema, nodeSchema, nodeTypeSchema, pageIdSchema, pageSchema } from '@wrongform/schema'

const index = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const identifier = v.string().min(1)
const segment = v.string().refine(value => !['__proto__', 'prototype', 'constructor'].includes(value), 'Invalid property segment.')
const json = v.json()
const localizedNodeField = v.enum(['label', 'description', 'help', 'placeholder'])
const localizedPageField = v.enum(['title', 'description'])

export const parentRefSchema = v.union([v.strictObject({ page: pageIdSchema }), v.strictObject({ node: nodeIdSchema })])
export const nodePathSchema = v.union([
  v.tuple([v.enum(['key', 'label', 'description', 'help', 'placeholder', 'logic', 'validations', 'print', 'sensitive', 'analytics', 'blockRef', 'pinned'])]),
  v.tuple([localizedNodeField, localeSchema]),
  v.tuple([v.literal('props')], segment),
  v.tuple([v.literal('layout'), v.enum(['span', 'start', 'newRow'])]),
  v.tuple([v.literal('logic'), v.enum(['visible', 'enabled', 'required', 'readonly', 'value', 'default'])]),
  v.tuple([v.literal('print'), v.enum(['hidden', 'label', 'pageBreakBefore', 'keepTogether'])]),
  v.tuple([v.literal('print'), v.literal('label'), localeSchema]),
  v.tuple([v.literal('analytics'), v.literal('exclude')]),
  v.tuple([v.literal('blockRef'), v.literal('detached')]),
])
export const pagePathSchema = v.union([
  v.tuple([v.enum(['title', 'description', 'visible', 'next', 'shuffle', 'pinned', 'timeLimitSeconds'])]),
  v.tuple([localizedPageField, localeSchema]),
])
export const formPathSchema = v.tuple([v.enum(['settings', 'print', 'submit'])], segment)

const restoreSettings = formSchema.omit('nodes', 'pages')

export const editableOpShapes = {
  nodeInsert: v.strictObject({ kind: v.literal('node.insert'), parent: parentRefSchema, index, node: nodeSchema, descendants: v.array(nodeSchema) }),
  nodeDelete: v.strictObject({ kind: v.literal('node.delete'), nodeId: nodeIdSchema }),
  nodeMove: v.strictObject({ kind: v.literal('node.move'), nodeId: nodeIdSchema, parent: parentRefSchema, index }),
  nodeSet: v.strictObject({ kind: v.literal('node.set'), nodeId: nodeIdSchema, path: nodePathSchema, value: json }),
  nodeUnset: v.strictObject({ kind: v.literal('node.unset'), nodeId: nodeIdSchema, path: nodePathSchema }),
  nodeChangeType: v.strictObject({ kind: v.literal('node.changeType'), nodeId: nodeIdSchema, type: nodeTypeSchema,
    typeVersion: v.number().int().positive(), props: v.record(json) }),
  pageInsert: v.strictObject({ kind: v.literal('page.insert'), index, page: pageSchema, nodes: v.array(nodeSchema).exactOptional() }),
  pageDelete: v.strictObject({ kind: v.literal('page.delete'), pageId: pageIdSchema }),
  pageMove: v.strictObject({ kind: v.literal('page.move'), pageId: pageIdSchema, index }),
  pageSet: v.strictObject({ kind: v.literal('page.set'), pageId: pageIdSchema, path: pagePathSchema, value: json }),
  pageUnset: v.strictObject({ kind: v.literal('page.unset'), pageId: pageIdSchema, path: pagePathSchema }),
  formSet: v.strictObject({ kind: v.literal('form.set'), path: formPathSchema, value: json }),
  formUnset: v.strictObject({ kind: v.literal('form.unset'), path: formPathSchema }),
  formLocaleAdd: v.strictObject({ kind: v.literal('form.locale.add'), locale: localeSchema }),
  variableUpsert: v.strictObject({ kind: v.literal('variable.upsert'), variable: v.strictObject({ name: dataKeySchema, value: exprSchema }), index: index.exactOptional() }),
  variableDelete: v.strictObject({ kind: v.literal('variable.delete'), name: dataKeySchema }),
}

export const opSchema = v.json(v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('form.restore'), nodes: v.record(nodeIdSchema, nodeSchema.nullable()),
    pages: v.array(pageSchema).min(1).exactOptional(), form: restoreSettings.exactOptional() }),
  ...Object.values(editableOpShapes),
]))

export const opEnvelopeSchema = v.strictObject({ opId: identifier, op: opSchema })
export const transactionModeSchema = v.enum(['compensation', 'exact']).exactOptional()
const transactionShape = v.strictObject({
  txId: identifier, baseRev: index, source: v.enum(['user', 'ai', 'mcp', 'system', 'import']),
  label: v.string().exactOptional(), mode: transactionModeSchema, ops: v.array(opEnvelopeSchema).min(1),
})
export const transactionSchema: v.Schema<v.infer<typeof transactionShape>, unknown, unknown> = transactionShape.refine(
  ({ ops }) => new Set(ops.map(op => op.opId)).size === ops.length, 'Operation IDs must be unique within a transaction.',
)
