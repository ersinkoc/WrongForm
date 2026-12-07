import { v } from '@oxog/vld'
import type { AiChatRequest } from '@wrongform/plugin-sdk'

const toolName = 'propose_changes'
const generationActions = new Set(['node.insert', 'page.insert', 'page.set', 'form.set', 'form.locale.add', 'variable.upsert'])
const action = v.object({
  properties: v.object({ kind: v.object({ const: v.string().min(1) }).passthrough() }).passthrough(),
  required: v.array(v.string()),
}).passthrough()
const proposalSchema = v.object({
  $defs: v.record(v.string(), v.json()).exactOptional(),
  properties: v.object({
    ops: v.object({ items: v.object({ oneOf: v.array(action).min(1) }).passthrough() }).passthrough(),
  }).passthrough(),
}).passthrough()
const nodeDef = v.object({ properties: v.object({ type: v.json() }).passthrough(),
  required: v.array(v.string()) }).passthrough()
const definitions = v.object({
  node: v.object({ oneOf: v.array(nodeDef) }).passthrough(),
}).passthrough()
const proposedNode = v.object({ component: v.string() }).passthrough()

function typeFirstDefinitions(value: unknown) {
  const schema = definitions.safeParse(value)
  if (!schema.success) return value
  const { node, ...remaining } = schema.data
  const oneOf = node.oneOf.map(({ properties: { type, ...properties }, required, ...branch }) => ({
    ...branch, properties: { ...properties, component: type },
    required: required.map(key => key === 'type' ? 'component' : key),
  }))
  return { ...remaining, node: { ...node, oneOf } }
}

function normalizeNode(value: unknown) {
  const model = proposedNode.safeParse(value)
  if (!model.success) return value
  const { component, ...properties } = model.data
  return { ...properties, type: component }
}

function normalizeArguments(action: string, args: Readonly<Record<string, unknown>>) {
  if (action === 'node.insert') return { ...args, node: normalizeNode(args.node),
    ...(Array.isArray(args.descendants) && { descendants: args.descendants.map(normalizeNode) }) }
  if (action === 'page.insert' && Array.isArray(args.nodes)) return { ...args, nodes: args.nodes.map(normalizeNode) }
  return args
}

const response = v.strictObject({
  summary: v.string(),
  ops: v.array(v.strictObject({
    action: v.string().min(1),
    arguments: v.record(v.string(), v.json()),
  })).min(1),
})

const insertion = { action: 'node.insert', arguments: {
  parent: { page: 'EXISTING_PAGE_ID' }, index: 0, descendants: [],
  node: { component: 'example-plugin/field', id: '$new:example', key: 'example', kind: 'field', typeVersion: 1,
    label: { en: 'Example' }, props: {}, layout: { span: 12 }, logic: { required: true } },
} }
const pageTitle = { action: 'page.set', arguments: {
  pageId: 'EXISTING_PAGE_ID', path: ['title'], value: { en: 'Page title' },
} }
const fieldEdit = { action: 'node.set', arguments: { nodeId: 'EXISTING_NODE_ID', path: ['logic', 'required'], value: true } }

export function builderProposalFormat({ feature, responseFormat, toolChoice, tools }: AiChatRequest) {
  if ((feature !== 'builder.generate' && feature !== 'builder.edit') ||
    responseFormat || typeof toolChoice !== 'object' || toolChoice.name !== toolName) return
  const tool = tools?.find(({ name }) => name === toolName)
  const parsed = proposalSchema.safeParse(tool?.inputSchema)
  if (!parsed.success) return

  const { properties, ...format } = parsed.data
  const { ops, ...fields } = properties
  const { items, ...list } = ops
  const { oneOf, ...item } = items
  const generating = feature === 'builder.generate'
  const alternatives = oneOf.filter(entry => !generating || generationActions.has(entry.properties.kind.const))
  if (!alternatives.length) return
  const choices = alternatives.map(({ properties: { kind, ...properties }, required, ...argumentsSchema }) => ({
    type: 'object', additionalProperties: false, required: ['action', 'arguments'],
    properties: {
      action: kind,
      arguments: { ...argumentsSchema, properties, required: required.filter(field => field !== 'kind') },
    },
  }))
  const instruction = [
    'Return one JSON object with summary and ordered ops. Each operation has an action and an arguments object.',
    generating
      ? 'The form starts with one empty page. Insert every requested field with node.insert before setting the page title.'
      : 'Use node.set for existing fields. Use node.insert for new fields and page.set for page titles.',
    'Use exact existing IDs, catalog types and versions from the context. Give each new item a distinct $new:label.',
    ...(generating ? ['For a new node its component is the exact type in the catalog. Match the user’s wording against the localized catalog labels.'] : []),
    'Preserve the exact requested title and field labels in the form language. Put field settings in props and required or visible rules in logic. Only use property names listed for the selected type.',
    'Example: ' + JSON.stringify({ summary: 'Example change', ops: generating ? [insertion, pageTitle] : [fieldEdit] }),
  ].join('\n')
  return {
    toolName, instruction,
    schema: { ...format, ...(generating && format.$defs !== undefined && { $defs: typeFirstDefinitions(format.$defs) }), properties: { ...fields, ops: { ...list, items: { ...item, oneOf: choices } } } },
  }
}

export function readBuilderProposal(input: string) {
  try {
    const { summary, ops } = response.parse(JSON.parse(input))
    return JSON.stringify({ summary, ops: ops.map(({ action, arguments: args }) => ({ ...normalizeArguments(action, args), kind: action })) })
  } catch { return undefined }
}
