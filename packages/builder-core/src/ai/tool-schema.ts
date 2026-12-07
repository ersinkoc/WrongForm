import { v } from '@oxog/vld'
import {
  blockRefSchema, displayNodeSchema, fieldNodeSchema, layoutSchema, navRuleSchema, nodeIdSchema, nodeLogicSchema,
  nodePrintSchema, pageIdSchema, pageSchema, repeatNodeSchema, sectionNodeSchema, textSchema,
} from '@wrongform/schema'
import type { Node, PageId } from '@wrongform/schema'
import { MAX_DRAFT_LABEL_LENGTH, MAX_DRAFT_OPS } from '../client/draft-protocol.js'
import { editableOpShapes as edit } from '../ops/schemas.js'

export const temporaryId = v.string().regex(/^\$new:[a-z][a-z0-9_]{0,39}$/u)
const nodeReference = v.union([nodeIdSchema, temporaryId])
const pageReference = v.union([pageIdSchema, temporaryId])
const parent = v.union([v.strictObject({ page: pageReference }), v.strictObject({ node: nodeReference })])
const children = v.array(nodeReference)
const proposedNode = v.discriminatedUnion('kind', [
  fieldNodeSchema.extend({ id: temporaryId }),
  sectionNodeSchema.extend({ id: temporaryId, children }),
  repeatNodeSchema.extend({ id: temporaryId, children }),
  displayNodeSchema.extend({ id: temporaryId }),
])
export const proposedPageRules = v.array(navRuleSchema.extend({ goto: v.union([pageReference, v.literal('$submit')]) }))
const proposedPage = pageSchema.extend({ id: temporaryId, children, next: proposedPageRules.optional() })
const proposedOp = v.discriminatedUnion('kind', [
  edit.nodeInsert.extend({ parent, node: proposedNode, descendants: v.array(proposedNode) }),
  edit.nodeDelete.extend({ nodeId: nodeReference }),
  edit.nodeMove.extend({ nodeId: nodeReference, parent }),
  edit.nodeSet.extend({ nodeId: nodeReference }),
  edit.nodeUnset.extend({ nodeId: nodeReference }),
  edit.nodeChangeType.extend({ nodeId: nodeReference }),
  edit.pageInsert.extend({ page: proposedPage, nodes: v.array(proposedNode).exactOptional() }),
  edit.pageDelete.extend({ pageId: pageReference }),
  edit.pageMove.extend({ pageId: pageReference }),
  edit.pageSet.extend({ pageId: pageReference }),
  edit.pageUnset.extend({ pageId: pageReference }),
  edit.formSet, edit.formUnset, edit.formLocaleAdd, edit.variableUpsert, edit.variableDelete,
])

export const aiProposalShape = v.strictObject({
  summary: v.string().trim().min(1).max(MAX_DRAFT_LABEL_LENGTH),
  ops: v.array(proposedOp).min(1).max(MAX_DRAFT_OPS),
})

type Json = v.infer<ReturnType<typeof v.json>>
export type ProposedNode = v.infer<typeof proposedNode>
export type ProposedPage = v.infer<typeof proposedPage>
export type ProposedOp = v.infer<typeof proposedOp>

const jsonObject = v.record(v.string(), v.json())

function fragment(schema: { toJSONSchema(): unknown }) {
  const shape = jsonObject.parse(schema.toJSONSchema())
  delete shape.$schema
  return shape
}

const definitions = {
  jsonValue: fragment(v.json()),
  node: fragment(proposedNode),
  nodeReference: fragment(nodeReference),
  pageReference: fragment(pageReference),
  text: fragment(textSchema),
  layout: fragment(layoutSchema),
  logic: fragment(nodeLogicSchema),
  print: fragment(nodePrintSchema),
  blockRef: fragment(blockRefSchema),
}

const referenceName = new Map(Object.entries(definitions).map(([name, shape]) => [JSON.stringify(shape), name]))
const definitionPointer = (name: string) => '#/$defs/' + name

function compactReferences(value: Json, definition?: string): Json {
  if (Array.isArray(value)) return value.map(item => compactReferences(item))
  if (typeof value !== 'object' || value === null) return value
  const name = referenceName.get(JSON.stringify(value))
  if (name && name !== definition) return { $ref: definitionPointer(name) }
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => [
    key, key === '$ref' && nested === '#' ? definitionPointer('jsonValue') : compactReferences(nested),
  ]))
}

const inputSchema = {
  ...jsonObject.parse(compactReferences(jsonObject.parse(aiProposalShape.toJSONSchema()))),
  $defs: Object.fromEntries(Object.entries(definitions).map(([name, shape]) => [name, compactReferences(shape, name)])),
}

export const aiProposalTool = {
  name: 'propose_changes',
  description: 'Propose ordered operations for review. Create nodes and pages with unique $new:labels. Use existing identifiers for existing targets.',
  inputSchema,
} as const


type ProposalCatalogField = {
  readonly type: string
  readonly kind: Node['kind']
  readonly version: number
  readonly propsSchema: { toJSONSchema(): unknown }
}

const nodeVariants = v.object({ oneOf: v.array(v.object({ properties: v.object({
  kind: v.object({ const: v.enum(['field', 'section', 'repeat', 'display']) }).passthrough(),
}).passthrough() }).passthrough()) })

function hasReferences(value: Json): boolean {
  if (Array.isArray(value)) return value.some(hasReferences)
  return value !== null && typeof value === 'object'
    && (Object.hasOwn(value, '$ref') || Object.values(value).some(hasReferences))
}

function catalogNodes(fields: readonly ProposalCatalogField[]) {
  if (!fields.length) return inputSchema.$defs.node
  const parsed = nodeVariants.safeParse(inputSchema.$defs.node)
  if (!parsed.success) return inputSchema.$defs.node
  const variants = new Map(parsed.data.oneOf.map(branch => [branch.properties.kind.const, branch]))
  const oneOf = fields.flatMap(({ type, kind, version, propsSchema }) => {
    const branch = variants.get(kind)
    if (!branch) return []
    const props = jsonObject.safeParse(propsSchema.toJSONSchema()).data
    if (props) delete props.$schema
    return [{ ...branch, properties: { ...branch.properties, type: fragment(v.literal(type)),
      typeVersion: fragment(v.literal(version)), ...(props && !hasReferences(props) && { props }) } }]
  })
  return oneOf.length ? jsonObject.parse({ oneOf }) : inputSchema.$defs.node
}

export function aiProposalToolForPage(page: PageId, fields: readonly ProposalCatalogField[] = [],
  options?: { readonly wizard: boolean; readonly printQrRequested: boolean }) {
  return {
    ...aiProposalTool,
    inputSchema: { ...inputSchema, $defs: {
      ...inputSchema.$defs,
      pageReference: fragment(v.union([v.literal(page), temporaryId])),
      ...(options?.wizard && { wizardMode: fragment(v.literal(true)),
        ...(options.printQrRequested && { printQrRequested: fragment(v.literal(true)) }) }),
      node: catalogNodes(fields),
    } },
  }
}
