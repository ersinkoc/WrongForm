import { v } from '@oxog/vld'
import { defineServer, mcpDocumentTemplateIdSchema, mcpExportFormatSchema, mcpSubmissionAggregateSchema, mcpSubmissionMetadataSchema, mcpSubmissionNoteSchema, mcpSubmissionQuerySchema, mcpTaskDecisionSchema, mcpTaskFiltersSchema, mcpTaskIdSchema, normalizeJsonSchema } from '@wrongform/plugin-sdk'
import type { McpRequestServices, McpTransport } from '@wrongform/plugin-sdk'

const current = '2026-07-28'
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26']
const versions = [current, ...legacy]
const serverInfo = { name: 'wrongform', title: 'WrongForm', version: '0.1.0' }
const privateUncached = { ttlMs: 0, cacheScope: 'private' }
const transportHeaders = { 'Cache-Control': 'no-store' }

const cursorSchema = v.string().max(160).regex(/^[A-Za-z0-9_-]+$/u)
const resourcePageArguments = v.object({ cursor: cursorSchema.exactOptional() })
const paramsSchema = v.object({
  _meta: v.object({ 'io.modelcontextprotocol/protocolVersion': v.string().max(64).exactOptional() }).exactOptional(),
  name: v.string().max(128).exactOptional(), uri: v.string().max(4096).exactOptional(),
  protocolVersion: v.string().max(64).exactOptional(), arguments: v.unknown().exactOptional(),
  cursor: v.unknown().exactOptional(),
})
const envelope = v.strictObject({
  jsonrpc: v.literal('2.0'),
  id: v.union([v.string().max(256), v.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)]).exactOptional(),
  method: v.string().min(1).max(128),
  params: paramsSchema.exactOptional(),
})
const listFormsArguments = v.strictObject({
  limit: v.number().int().min(1).max(100).exactOptional(),
  cursor: cursorSchema.exactOptional(),
})
const publishedVersion = v.number().int().min(1).max(2_147_483_647)
const formIdSchema = v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u)
const getFormArguments = v.strictObject({
  formId: formIdSchema,
  version: publishedVersion.exactOptional(),
  includeSchema: v.boolean().exactOptional(),
})
const idempotencyKey = v.string().max(128).regex(/^[!-~]+$/u)
const formCreationArguments = v.strictObject({
  title: v.string().trim().min(1).max(200),
  workspaceId: v.string().regex(/^ws_[0-9A-HJKMNP-TV-Z]{26}$/u),
  idempotencyKey,
  source: v.union([
    v.strictObject({ kind: v.literal('schema'), schema: v.record(v.string(), v.json()) }),
    v.strictObject({ kind: v.literal('description'), prompt: v.string().trim().min(1).max(6000),
      locale: v.string().max(64).exactOptional(), mode: v.enum(['single', 'wizard']).exactOptional() }),
  ]),
})
const formPublicationArguments = v.strictObject({
  formId: formIdSchema, idempotencyKey, expectedDraftRev: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  notes: v.string().max(2000).exactOptional(),
})
const formChangesShape = {
  formId: formIdSchema, operations: v.array(v.record(v.string(), v.json())).min(1).max(128),
  label: v.string().max(200).exactOptional(),
}
const proposalArguments = v.strictObject({
  ...formChangesShape, expectedDraftRev: formPublicationArguments.shape.expectedDraftRev,
})
const applyArguments = v.strictObject({
  ...formChangesShape, confirmation: v.string().min(1).max(1444), idempotencyKey,
})
const submissionQueryArguments = v.strictObject({
  formId: formIdSchema, query: mcpSubmissionQuerySchema.exactOptional(),
  limit: v.number().int().min(1).max(50).exactOptional(), cursor: cursorSchema.exactOptional(),
})
const submissionId = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{1,26}$/u)
const completeTaskArguments = mcpTaskDecisionSchema.omit({ values: true }).extend({ taskId: mcpTaskIdSchema })
const listMyTasksTool = {
  name: 'list_my_tasks', description: 'List the authenticated member’s workflow tasks for the current organization.',
  inputSchema: normalizeJsonSchema(mcpTaskFiltersSchema.toJSONSchema()), annotations: { readOnlyHint: true },
}
const completeTaskTool = {
  name: 'complete_task', description: 'Submit a decision for an open task assigned to the authenticated member.',
  inputSchema: normalizeJsonSchema(completeTaskArguments.toJSONSchema()), annotations: { idempotentHint: true },
}
const generateDocumentArguments = v.strictObject({
  submissionId, templateId: mcpDocumentTemplateIdSchema.exactOptional(), idempotencyKey,
})
const getSubmissionArguments = v.strictObject({ submissionId })
const metadataUpdateArguments = v.strictObject({
  action: v.literal('metadata'), submissionId, revisionTag: v.string().regex(/^"[0-9a-f]{64}"$/u),
  patch: mcpSubmissionMetadataSchema,
})
const noteArguments = v.strictObject({
  action: v.literal('note'), submissionId, text: mcpSubmissionNoteSchema.shape.text, idempotencyKey,
})
const submissionUpdateArguments = v.union([metadataUpdateArguments, noteArguments])
const aggregateArguments = v.strictObject({ formId: formIdSchema, query: mcpSubmissionAggregateSchema })
const generateDocumentTool = {
  name: 'generate_document', description: 'Queue a private PDF for a response using its default or a selected template.',
  inputSchema: normalizeJsonSchema(generateDocumentArguments.toJSONSchema()), annotations: { idempotentHint: true },
}
const exportSubmissionsArguments = v.strictObject({ formId: formIdSchema, format: mcpExportFormatSchema, idempotencyKey })
const exportSubmissionsTool = {
  name: 'export_submissions', description: 'Queue a private export file of every response to a form. Returns the job ID, not the file.',
  inputSchema: normalizeJsonSchema(exportSubmissionsArguments.toJSONSchema()), annotations: { idempotentHint: true },
}
const querySubmissionsTool = {
  name: 'query_submissions', description: 'List responses with an optional filter, sort, preview columns, and page cursor.',
  inputSchema: normalizeJsonSchema(submissionQueryArguments.toJSONSchema()), annotations: { readOnlyHint: true },
}
const getSubmissionTool = {
  name: 'get_submission', description: 'Read the non-sensitive response values and response status for a submission.',
  inputSchema: normalizeJsonSchema(getSubmissionArguments.toJSONSchema()), annotations: { readOnlyHint: true },
}
const updateSubmissionTool = {
  name: 'update_submission', description: 'Change response status, tags or assignee with a current revision tag, or add an idempotent team note with comment permission.',
  inputSchema: normalizeJsonSchema({ type: 'object', anyOf: [metadataUpdateArguments.toJSONSchema(), noteArguments.toJSONSchema()] }), annotations: { idempotentHint: true },
}
const aggregateSubmissionsTool = {
  name: 'aggregate_submissions', description: 'Summarize responses with grouped counts or numeric measures. Small groups are hidden.',
  inputSchema: normalizeJsonSchema(aggregateArguments.toJSONSchema()), annotations: { readOnlyHint: true },
}
const listFormsTool = {
  name: 'list_forms', description: 'List forms the organization API key can read.',
  inputSchema: normalizeJsonSchema(listFormsArguments.toJSONSchema()), annotations: { readOnlyHint: true },
}
const getFormTool = {
  name: 'get_form', description: 'Read an authorized form draft or numbered published version.',
  inputSchema: normalizeJsonSchema(getFormArguments.toJSONSchema()), annotations: { readOnlyHint: true },
}
const listWorkspacesTool = {
  name: 'list_form_workspaces', description: 'List workspaces where the organization API key can create a form.',
  inputSchema: normalizeJsonSchema(listFormsArguments.toJSONSchema()), annotations: { readOnlyHint: true },
}
const createFormTool = {
  name: 'create_form', description: 'Create a form draft from a schema or a description. Use a unique idempotency key for each draft.',
  inputSchema: normalizeJsonSchema(formCreationArguments.toJSONSchema()), annotations: { idempotentHint: true },
}
const publishFormTool = {
  name: 'publish_form', description: 'Publish an existing saved draft at the specified revision. Use a unique idempotency key for each publication.',
  inputSchema: normalizeJsonSchema(formPublicationArguments.toJSONSchema()), annotations: { idempotentHint: true },
}
const proposeFormChangesTool = {
  name: 'propose_form_changes', description: 'Validate draft operations and preview their differences at an exact revision.',
  inputSchema: normalizeJsonSchema(proposalArguments.toJSONSchema()), annotations: { readOnlyHint: true },
}
const applyFormChangesTool = {
  name: 'apply_form_changes', description: 'Save the same operations approved in a form change preview.',
  inputSchema: normalizeJsonSchema(applyArguments.toJSONSchema()), annotations: { idempotentHint: true },
}
const resourceTemplates = [
  { uriTemplate: 'wrongform://forms/{id}/schema', name: 'form-draft', title: 'Form draft', mimeType: 'application/json' },
  { uriTemplate: 'wrongform://forms/{id}/versions/{v}', name: 'form-version', title: 'Published form version', mimeType: 'application/json' },
]
const formUri = /^wrongform:\/\/forms\/(frm_[0-9A-HJKMNP-TV-Z]{26})\/(?:schema|versions\/([1-9][0-9]{0,9}))$/u

type RpcId = v.infer<typeof envelope>['id'] | null
const metadata = { 'io.modelcontextprotocol/serverInfo': serverInfo }

function fault(id: RpcId, code: number, message: string, status: number, data?: unknown): Response {
  return Response.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data !== undefined && { data }) } },
    { status, headers: transportHeaders })
}

function resolveResult(id: RpcId, result: Record<string, unknown>, modern: boolean): Response {
  return Response.json({ jsonrpc: '2.0', id, result: modern ? { ...result, resultType: 'complete', _meta: metadata } : result },
    { headers: transportHeaders })
}

function decodedName(header: string | null): string | null {
  const match = header && /^=\?base64\?([A-Za-z0-9+/]+={0,2})\?=$/u.exec(header)
  if (!match?.[1]) return header
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(match[1]), value => value.charCodeAt(0))) }
  catch { return null }
}

function acceptsJsonAndEvents(accept: string): boolean {
  const media = accept.toLowerCase().split(',').flatMap(entry => {
    const [format, ...parameters] = entry.split(';').map(value => value.trim())
    const weight = parameters.find(value => value.startsWith('q='))?.slice(2)
    return format && (weight === undefined || (Number(weight) > 0 && Number(weight) <= 1)) ? [format] : []
  })
  return media.includes('application/json') && media.includes('text/event-stream')
}

function toolContent(result: Record<string, unknown>) {
  return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }
}

function toolOutcome(id: RpcId, result: Record<string, unknown>, modern: boolean) {
  return resolveResult(id, typeof result.error === 'string'
    ? { content: [{ type: 'text', text: result.error }], structuredContent: result, isError: true }
    : toolContent(result), modern)
}

async function callTool(params: v.infer<typeof paramsSchema> | undefined, services: McpRequestServices, id: RpcId, modern: boolean) {
  if (params?.name === querySubmissionsTool.name && services.querySubmissions) {
    const parsed = submissionQueryArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid query_submissions arguments', 200)
    const { formId, query, limit, cursor } = parsed.data
    return toolOutcome(id, { ...await services.querySubmissions({ formId, ...(query !== undefined && { query }),
      ...(limit !== undefined && { limit }), ...(cursor !== undefined && { cursor }) }) }, modern)
  }
  if (params?.name === listMyTasksTool.name && services.listMyTasks) {
    const parsed = mcpTaskFiltersSchema.safeParse(params.arguments === undefined ? {} : params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid list_my_tasks arguments', 200)
    return toolOutcome(id, { ...await services.listMyTasks(parsed.data) }, modern)
  }
  if (params?.name === completeTaskTool.name && services.completeTask) {
    const parsed = completeTaskArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid complete_task arguments', 200)
    const { comment, ...input } = parsed.data
    return toolOutcome(id, { ...await services.completeTask({ ...input, ...(comment !== undefined && { comment }) }) }, modern)
  }
  if (params?.name === generateDocumentTool.name && services.generateDocument) {
    const parsed = generateDocumentArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid generate_document arguments', 200)
    const { templateId, ...input } = parsed.data
    return toolOutcome(id, { ...await services.generateDocument({ ...input, ...(templateId !== undefined && { templateId }) }) }, modern)
  }
  if (params?.name === exportSubmissionsTool.name && services.exportSubmissions) {
    const parsed = exportSubmissionsArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid export_submissions arguments', 200)
    return toolOutcome(id, { ...await services.exportSubmissions(parsed.data) }, modern)
  }
  if (params?.name === updateSubmissionTool.name && services.updateSubmission) {
    const parsed = submissionUpdateArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid update_submission arguments', 200)
    return toolOutcome(id, { ...await services.updateSubmission(parsed.data) }, modern)
  }
  if (params?.name === getSubmissionTool.name && services.getSubmission) {
    const parsed = getSubmissionArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid get_submission arguments', 200)
    return toolOutcome(id, { ...await services.getSubmission(parsed.data.submissionId) }, modern)
  }
  if (params?.name === aggregateSubmissionsTool.name && services.aggregateSubmissions) {
    const parsed = aggregateArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid aggregate_submissions arguments', 200)
    return toolOutcome(id, { ...await services.aggregateSubmissions(parsed.data) }, modern)
  }
  if (params?.name === proposeFormChangesTool.name && services.proposeFormChanges) {
    const parsed = proposalArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid propose_form_changes arguments', 200)
    const { label, ...input } = parsed.data
    return toolOutcome(id, { ...await services.proposeFormChanges({ ...input, ...(label !== undefined && { label }) }) }, modern)
  }
  if (params?.name === applyFormChangesTool.name && services.applyFormChanges) {
    const parsed = applyArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid apply_form_changes arguments', 200)
    const { label, ...input } = parsed.data
    return toolOutcome(id, { ...await services.applyFormChanges({ ...input, ...(label !== undefined && { label }) }) }, modern)
  }
  if (params?.name === createFormTool.name && services.createForm) {
    const parsed = formCreationArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid create_form arguments', 200)
    const { source, ...input } = parsed.data
    const selected = source.kind === 'schema' ? source : {
      kind: source.kind, prompt: source.prompt, ...(source.locale !== undefined && { locale: source.locale }),
      ...(source.mode !== undefined && { mode: source.mode }),
    }
    return toolOutcome(id, { ...await services.createForm({ ...input, source: selected }) }, modern)
  }
  if (params?.name === publishFormTool.name && services.publishForm) {
    const parsed = formPublicationArguments.safeParse(params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid publish_form arguments', 200)
    const { notes, ...input } = parsed.data
    return toolOutcome(id, { ...await services.publishForm({ ...input, ...(notes !== undefined && { notes }) }) }, modern)
  }
  if (params?.name === listWorkspacesTool.name && services.listFormWorkspaces) {
    const parsed = listFormsArguments.safeParse(params.arguments === undefined ? {} : params.arguments)
    if (!parsed.success) return fault(id, -32602, 'Invalid list_form_workspaces arguments', 200)
    const { limit, cursor } = parsed.data
    return toolOutcome(id, { ...await services.listFormWorkspaces({ ...(limit !== undefined && { limit }),
      ...(cursor !== undefined && { cursor }) }) }, modern)
  }
  if (params?.name === getFormTool.name && services.getForm) {
    const input = getFormArguments.safeParse(params.arguments)
    if (!input.success) return fault(id, -32602, 'Invalid get_form arguments', 200)
    const { formId, version, includeSchema } = input.data
    const result = await services.getForm({ formId, ...(version !== undefined && { version }) })
    if (!result) return resolveResult(id, { content: [{ type: 'text', text: 'Form snapshot not found' }], isError: true }, modern)
    const { schema, ...information } = result
    return resolveResult(id, toolContent(includeSchema ? { ...information, schema } : information), modern)
  }
  if (params?.name !== listFormsTool.name || !services.listForms) return fault(id, -32602, 'Unknown tool', 200)
  const input = listFormsArguments.safeParse(params.arguments === undefined ? {} : params.arguments)
  if (!input.success) return fault(id, -32602, 'Invalid list_forms arguments', 200)
  const { limit, cursor } = input.data
  const result = await services.listForms({ ...(limit !== undefined && { limit }), ...(cursor !== undefined && { cursor }) })
  if ('error' in result) {
    const text = result.error === 'invalidCursor' ? 'Invalid form pagination cursor' : 'Form read access is required'
    return resolveResult(id, { content: [{ type: 'text', text }], isError: true }, modern)
  }
  return resolveResult(id, toolContent({ items: result.items, nextCursor: result.nextCursor }), modern)
}

async function listResources(cursor: unknown, services: McpRequestServices, id: RpcId, modern: boolean) {
  const cache = modern ? privateUncached : {}
  if (!services.getForm || !services.listForms) return resolveResult(id, { resources: [], ...cache }, modern)
  const parsed = resourcePageArguments.safeParse(cursor === undefined ? {} : { cursor })
  if (!parsed.success) return fault(id, -32602, 'Invalid resource cursor', 200)
  const page = await services.listForms(parsed.data.cursor === undefined ? {} : { cursor: parsed.data.cursor })
  if ('error' in page) {
    return page.error === 'invalidCursor' ? fault(id, -32602, 'Invalid resource cursor', 200)
      : resolveResult(id, { resources: [], ...cache }, modern)
  }
  const resources = page.items.flatMap(({ id: formId, title, currentVersion }) => {
    const prefix = 'wrongform://forms/' + formId
    const draft = { uri: prefix + '/schema', name: formId, title, mimeType: 'application/json' }
    return currentVersion === null ? [draft] : [draft, {
      ...draft, uri: prefix + '/versions/' + currentVersion,
      name: formId + '-v' + currentVersion, title: title + ' (v' + currentVersion + ')',
    }]
  })
  return resolveResult(id, { resources, ...(page.nextCursor !== null && { nextCursor: page.nextCursor }), ...cache }, modern)
}

async function readResource(uri: string | undefined, services: McpRequestServices, id: RpcId, modern: boolean) {
  if (uri === undefined) return fault(id, -32602, 'Missing resource URI', 200)
  const match = formUri.exec(uri)
  const formId = match?.[1]
  const version = match?.[2] === undefined ? undefined : Number(match[2])
  if (!formId || !services.getForm || (version !== undefined && !publishedVersion.safeParse(version).success)) {
    return fault(id, -32002, 'Resource not found', 200)
  }
  const result = await services.getForm({ formId, ...(version !== undefined && { version }) })
  if (!result) return fault(id, -32002, 'Resource not found', 200)
  const { title, source, schema, redacted } = result
  const contents = [{ uri, mimeType: 'application/json', text: JSON.stringify({ formId, title, source, schema, redacted }) }]
  return resolveResult(id, { contents, ...(modern && privateUncached) }, modern)
}

export const handleMcp: McpTransport = async (headers, services) => {
  if (!acceptsJsonAndEvents(headers.get('accept') ?? '')) {
    return fault(null, -32600, 'Accept must include application/json and text/event-stream', 406)
  }
  const input = await services.readPayload()
  if (!input.ok) return fault(null, -32700, 'Parse error', 400)
  const request = envelope.safeParse(input.value).data
  if (!request) return fault(null, -32600, 'Invalid request', 400)

  const { id, method, params } = request
  const capabilities = { tools: {}, ...(services.getForm && { resources: {} }) }
  const bodyVersion = params?._meta?.['io.modelcontextprotocol/protocolVersion']
  const headerVersion = headers.get('mcp-protocol-version')
  const modern = bodyVersion !== undefined || (headerVersion !== null && !legacy.includes(headerVersion))
  if (modern) {
    if (headerVersion === null || bodyVersion !== headerVersion || headers.get('mcp-method') !== method) {
      return fault(id, -32020, 'Request headers do not match the message', 400)
    }
    const name = method === 'resources/read' ? params?.uri : params?.name
    if (['tools/call', 'resources/read', 'prompts/get'].includes(method) && (!name || decodedName(headers.get('mcp-name')) !== name)) {
      return fault(id, -32020, 'Request headers do not match the message', 400)
    }
    if (headerVersion !== current) {
      return fault(id, -32022, 'Unsupported protocol version', 400, { supported: versions, requested: headerVersion })
    }
  }
  if (id === undefined) {
    if (!modern && ['notifications/initialized', 'notifications/cancelled'].includes(method)) {
      return new Response(null, { status: 202, headers: transportHeaders })
    }
    return fault(null, -32600, 'Invalid notification', 400)
  }
  switch (method) {
    case 'initialize':
      if (modern) break
      if (!params?.protocolVersion) return fault(id, -32602, 'Missing protocol version', 200)
      return resolveResult(id, { serverInfo, capabilities,
        protocolVersion: legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0] }, false)
    case 'server/discover':
      if (modern) return resolveResult(id, { supportedVersions: versions, capabilities, ...privateUncached }, true)
      break
    case 'ping':
      if (!modern) return resolveResult(id, {}, false)
      break
    case 'tools/list':
      return resolveResult(id, { tools: [
        ...(services.aggregateSubmissions ? [aggregateSubmissionsTool] : []),
        ...(services.applyFormChanges ? [applyFormChangesTool] : []),
        ...(services.completeTask ? [completeTaskTool] : []),
        ...(services.createForm ? [createFormTool] : []),
        ...(services.exportSubmissions ? [exportSubmissionsTool] : []),
        ...(services.generateDocument ? [generateDocumentTool] : []),
        ...(services.getForm ? [getFormTool] : []),
        ...(services.getSubmission ? [getSubmissionTool] : []),
        ...(services.listFormWorkspaces ? [listWorkspacesTool] : []),
        ...(services.listForms ? [listFormsTool] : []),
        ...(services.listMyTasks ? [listMyTasksTool] : []),
        ...(services.proposeFormChanges ? [proposeFormChangesTool] : []),
        ...(services.publishForm ? [publishFormTool] : []),
        ...(services.querySubmissions ? [querySubmissionsTool] : []),
        ...(services.updateSubmission ? [updateSubmissionTool] : []),
      ],
        ...(modern && privateUncached) }, modern)
    case 'tools/call':
      return callTool(params, services, id, modern)
    case 'resources/list':
      return listResources(params?.cursor, services, id, modern)
    case 'resources/templates/list':
      return resolveResult(id, { resourceTemplates: services.getForm ? resourceTemplates : [], ...(modern && privateUncached) }, modern)
    case 'resources/read':
      return readResource(params?.uri, services, id, modern)
  }
  return fault(id, -32601, 'Method not found', modern ? 404 : 200)
}

export default defineServer(ctx => { ctx.services.provide<McpTransport>('mcp.streamable-http', handleMcp) })
