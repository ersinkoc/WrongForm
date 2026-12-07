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
const nodeDef = v.object({ properties: v.object({ type: v.json(), key: v.json().exactOptional() }).passthrough(),
  required: v.array(v.string()) }).passthrough()
const definitions = v.object({
  node: v.object({ oneOf: v.array(nodeDef) }).passthrough(),
}).passthrough()
const proposedNode = v.object({ component: v.string(), dataKey: v.string().exactOptional() }).passthrough()
const firstPageDefinition = v.object({
  pageReference: v.object({ anyOf: v.array(v.json()).min(1) }),
  wizardMode: v.object({ const: v.literal(true) }).exactOptional(),
  printQrRequested: v.object({ const: v.literal(true) }).exactOptional(),
})
const literalPage = v.object({ const: v.string().min(1) })
const pageHeading = v.string().max(512)
const additionalLanguages = v.array(v.string())

function typeFirstDefinitions(value: unknown) {
  const schema = definitions.safeParse(value)
  if (!schema.success) return value
  const { node, ...remaining } = schema.data
  const oneOf = node.oneOf.map(({ properties: { type, key, ...properties }, required, ...branch }) => ({
    ...branch, properties: { component: type, ...(key !== undefined && { dataKey: key }), ...properties },
    required: required.map(name => name === 'type' ? 'component' : name === 'key' ? 'dataKey' : name),
  }))
  return { ...remaining, node: { ...node, oneOf } }
}

function normalizeNode(value: unknown) {
  const model = proposedNode.safeParse(value)
  if (!model.success) return value
  const { component, dataKey, ...properties } = model.data
  return { ...properties, type: component, ...(dataKey !== undefined && { key: dataKey }) }
}

function normalizeArguments(action: string, args: Readonly<Record<string, unknown>>) {
  if (action === 'node.insert') return { ...args, node: normalizeNode(args.node),
    ...(Array.isArray(args.descendants) && { descendants: args.descendants.map(normalizeNode) }) }
  if (action === 'page.insert' && Array.isArray(args.nodes)) return { ...args, nodes: args.nodes.map(normalizeNode) }
  return args
}

const response = v.strictObject({
  summary: v.string(),
  initialPageTitle: pageHeading.exactOptional(),
  additionalLocales: additionalLanguages.exactOptional(),
  ops: v.array(v.strictObject({
    action: v.string().min(1),
    arguments: v.record(v.string(), v.json()),
  })),
})

const insertion = { action: 'node.insert', arguments: {
  parent: { page: 'EXISTING_PAGE_ID' }, index: 0, descendants: [],
  node: { component: 'example-plugin/field', dataKey: 'example', id: '$new:example', kind: 'field', typeVersion: 1,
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
  const firstPage = generating ? firstPageDefinition.safeParse(format.$defs).data : undefined
  const initialPageId = literalPage.safeParse(firstPage?.pageReference.anyOf[0]).data?.const
  const planLanguages = initialPageId !== undefined && !firstPage?.wizardMode
    && oneOf.some(entry => entry.properties.kind.const === 'form.locale.add')
  const alternatives = oneOf.filter(({ properties: { kind } }) =>
    (!generating || generationActions.has(kind.const)) && (!planLanguages || kind.const !== 'form.locale.add'))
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
    ...(planLanguages ? [
      'Put every explicitly requested additional form language in additionalLocales as a language tag, such as ["de"]. Leave the list empty for a form in its default language. Use the same language tags as keys in translated labels.',
    ] : []),
    ...(initialPageId ? [
      'Use initialPageTitle for the exact first page title. In a one-page form, use the requested form name when no separate page title is given.',
      'Copy only the title itself, preserving every letter’s original case. For "Build Site intake." write "Site intake". For "Atölye kaydı başlıklı bir sayfa" write "Atölye kaydı".',
      'Use an empty string when the request gives no title. Use page.set title for other pages.',
    ] : []),
    generating
      ? 'The form starts with one empty page. Insert every requested field with node.insert.'
      : 'Use node.set for existing fields. Use node.insert for new fields and page.set for page titles.',
    'Use exact existing IDs, catalog types and versions from the context. Give each new item a distinct $new:label.',
    ...(generating ? [
      'For a new node its component is the exact type in the catalog. Match the user’s wording against the localized catalog labels.',
      'Copy explicitly named data keys into dataKey verbatim, including parenthesized keys. For Telefon (phone_number), dataKey is phone_number and the label is Telefon.',
      'Set parent.page to the requested page for each field. For a field on an inserted page, parent.page is exactly that page’s $new ID.',
      'Put conditional visibility and requirements in logic.visible and logic.required as WFX expression strings. Use plain data keys at the root and == for equality. Examples: consented == true, subtotal > 250, or channel == "mail".',
      'Set layout.span to the requested width on the 12-column grid. Half width or six columns means 6.',
    ] : [
      'A field width uses path ["layout","span"] and an integer on the 12-column grid. Half width or six columns means 6.',
      "A visible condition uses path [\"logic\",\"visible\"] and a WFX expression string using existing data keys. Example: delivery_method == 'pickup'. Use a boolean for unconditional visibility.",
      'Use root field keys directly in expressions. For a checked root checkbox, use the field key followed by == true.',
    ]),
    'Preserve the exact requested title and field labels in the form language. Put field settings in props and required or visible rules in logic. Only use property names listed for the selected type.',
    ...(!firstPage?.wizardMode || firstPage.printQrRequested ? [
      'For a printed form QR code setting, use action form.set with path ["print","showQr"] and boolean value true to show it or false to hide it.',
    ] : []),
    'Example: ' + JSON.stringify({ summary: 'Example change', ...(planLanguages && { additionalLocales: [] }), ...(initialPageId && { initialPageTitle: 'Page title' }),
      ops: generating ? initialPageId ? [insertion] : [insertion, pageTitle] : [fieldEdit] }),
  ].join('\n')
  return {
    toolName, instruction, initialPageId, planLanguages,
    schema: { ...format, ...(generating && format.$defs !== undefined && { $defs: typeFirstDefinitions(format.$defs) }),
      ...(initialPageId && { required: [...(planLanguages ? ['additionalLocales'] : []), 'initialPageTitle', 'ops', 'summary'] }),
      properties: { ...(planLanguages && { additionalLocales: additionalLanguages.toJSONSchema() }),
        ...(initialPageId && { initialPageTitle: pageHeading.toJSONSchema() }), ...fields,
        ops: { ...list, items: { ...item, oneOf: choices } } } },
  }
}

export function readBuilderProposal(input: string, initialPageId?: string, planLanguages = false) {
  try {
    const { summary, ops, initialPageTitle, additionalLocales } = response.parse(JSON.parse(input))
    if ((initialPageId === undefined) !== (initialPageTitle === undefined)) return
    if (planLanguages !== (additionalLocales !== undefined)) return
    const languages = additionalLocales?.map(locale => ({ kind: 'form.locale.add', locale })) ?? []
    const heading = initialPageTitle?.trim() && initialPageId
      ? [{ kind: 'page.set', pageId: initialPageId, path: ['title'], value: initialPageTitle }]
      : []
    const normalized = [...languages, ...heading, ...ops.map(({ action, arguments: args }) => ({ ...normalizeArguments(action, args), kind: action }))]
    if (normalized.length) return JSON.stringify({ summary, ops: normalized })
  } catch { return undefined }
}
