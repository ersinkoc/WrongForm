import { appendAudit, can, WfError } from '@wrongform/kernel'
import type { McpFormListInput, McpTransport, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { readJsonPayload } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { createDocumentRenderRequest, documentRenderRateLimit } from '../documents/render-routes.js'
import { createResponseExportRequest, responseExportRateLimit } from '../exports/export-request.js'
import { withFormScope } from '../forms/form-access.js'
import { createFormList, createFormWorkspaceList } from '../forms/form-routes.js'
import { describeMcpCall } from './audit.js'
import { createMcpFormAuthoring, mcpToolOutcome } from './form-authoring.js'
import type { McpAuthoringOptions } from './form-authoring.js'
import { createMcpFormEdits } from './form-edits.js'
import { createMcpFormSnapshots } from './form-snapshots.js'
import { createMcpSubmissions, createMcpSubmissionUpdater } from './submissions.js'
import { createMcpWorkflowTasks, isMcpWorkflowMember, readMcpWorkflowMember } from './workflow-tasks.js'
import type { McpWorkflowOptions } from './workflow-tasks.js'

const path = '/api/v1/plugins/mcp/mcp' as const
const headers = { 'Cache-Control': 'no-store' }

type McpHost = Pick<WrongformKernel, 'requests' | 'events' | 'enabledTenantPlugins' | 'hooks' | 'registries' | 'isCurrentPlugin'>

function pageRequest(request: Request, { limit, cursor }: McpFormListInput) {
  const url = new URL(request.url)
  url.search = ''
  if (limit !== undefined) url.searchParams.set('limit', String(limit))
  if (cursor !== undefined) url.searchParams.set('cursor', cursor)
  return new Request(url)
}

export function createMcpRoutes(kernel: McpHost, transport: () => McpTransport | undefined,
  resolveOrigin: () => Promise<URL>, content?: Pick<TenantContentRouter, 'read'> & Partial<Pick<TenantContentRouter, 'write'>>,
  options: McpAuthoringOptions & { readonly documentStorageAvailable?: boolean; readonly pdfWorkerRendering?: boolean; readonly workflow?: McpWorkflowOptions } = {}): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  const list = createFormList(kernel, content)
  const getForm = createMcpFormSnapshots(kernel, content)
  const submissions = createMcpSubmissions(kernel, content)
  const listWorkspaces = createFormWorkspaceList(kernel)
  const writable = content?.write ? { read: content.read, write: content.write } : undefined
  const workflow = options.workflow && createMcpWorkflowTasks(kernel, options.workflow.invoke, content, writable)
  const updateSubmission = !content || writable ? createMcpSubmissionUpdater(kernel, writable) : undefined
  const queueDocument = options.documentStorageAvailable && (!content || writable)
    ? createDocumentRenderRequest({ kernel, storageAvailable: true, pdfWorkerRendering: options.pdfWorkerRendering === true,
      ...(writable && { content: writable }) }) : undefined
  const queueExport = options.documentStorageAvailable && (!content || writable)
    ? createResponseExportRequest(kernel, true, writable) : undefined
  const authoring = !content || writable ? createMcpFormAuthoring(kernel, writable, options) : undefined
  const edits = authoring && options.draftReviewKey && createMcpFormEdits(kernel, options.draftReviewKey, writable)

  async function authorize({ request }: HttpRequest) {
    if (kernel.requests.require().actor?.kind !== 'apiKey') throw new WfError('auth.forbidden', 'A tenant API key is required')
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== (await resolveOrigin()).origin) {
      throw new WfError('auth.forbidden', 'The MCP origin is not allowed')
    }
    const handle = transport()
    if (!handle) throw new WfError('http.not_found', 'The requested route was not found')
    const member = request.method === 'POST' && options.workflow
      ? await readMcpWorkflowMember(request, options.workflow.authenticateMember) : undefined
    // Read the body first so that the audit record can name the call. A failed read is audited and then reported.
    const payload = request.method === 'POST' ? readJsonPayload(request, 64 * 1024) : undefined
    const { data, subject } = describeMcpCall(await payload?.catch(() => undefined))
    const authorized = await withScope(async (tx, scope) => {
      if (!(await kernel.enabledTenantPlugins(scope.tenantId, tx)).has('mcp')) {
        throw new WfError('http.not_found', 'The requested route was not found')
      }
      await appendAudit(tx, {
        tenantId: scope.tenantId, actor: { type: 'apiKey', id: scope.actor.id }, action: 'mcp.request',
        subject: subject ?? { type: 'tenant', id: scope.tenantId }, data, occurredAt: scope.now.toISOString(),
      })
      return { permissions: scope.permissions, ...(member && await isMcpWorkflowMember(tx, scope, member) && { member }) }
    })
    return { handle, payload, ...authorized }
  }

  return [{
    path, method: 'post', operationId: 'callMcp', summary: 'Call the tenant MCP service',
    authentication: 'required',
    responses: {
      200: { description: 'JSON-RPC response' }, 202: { description: 'Notification accepted' },
      400: { description: 'Malformed request or unsupported protocol revision' }, 406: { description: 'Unsupported response media types' },
      413: { description: 'Request is too large' }, 415: { description: 'Unsupported request media type' },
    },
    async handler(event) {
      const { request } = event
      const { handle, payload, permissions, member } = await authorize(event)
      const protocolHeaders = new Headers()
      for (const name of ['accept', 'mcp-protocol-version', 'mcp-method', 'mcp-name']) {
        const value = request.headers.get(name)
        if (value !== null) protocolHeaders.set(name, value)
      }
      return handle(protocolHeaders, {
        async readPayload() {
          try { return { ok: true, value: await payload } }
          catch (error) {
            if (error instanceof WfError && error.code === 'http.invalid_json') return { ok: false }
            throw error
          }
        },
        ...(can(permissions, 'forms:read') && {
          getForm,
          async listForms(input: McpFormListInput) {
            try {
              const { items, nextCursor } = await list(pageRequest(request, input))
              return { items: items.map(({ id, title, slug, status, workspaceId, currentVersion }) =>
                ({ id, title, slug, status, workspaceId, currentVersion })), nextCursor }
            } catch (error) {
              if (error instanceof WfError && error.code === 'validation.cursor') return { error: 'invalidCursor' }
              if (error instanceof WfError && error.code === 'auth.forbidden') return { error: 'accessDenied' }
              throw error
            }
          },
        }),
        ...(can(permissions, 'forms:create') && {
          listFormWorkspaces: (input: McpFormListInput) => mcpToolOutcome(() => listWorkspaces(pageRequest(request, input))),
          ...(authoring && { createForm: input => authoring.createForm(input, request.signal) }),
        }),
        ...(authoring && can(permissions, 'forms:publish') && { publishForm: authoring.publishForm }),
        ...(edits && can(permissions, 'forms:edit') && edits),
        ...(can(permissions, 'submissions:read') && submissions),
        ...(workflow && member && workflow(member, request.signal)),
        ...(updateSubmission && can(permissions, 'submissions:edit') && { updateSubmission }),
        ...(queueDocument && can(permissions, 'submissions:read') && can(permissions, 'documents:read')
          && can(permissions, 'documents:generate') && {
          generateDocument: input => mcpToolOutcome(async () => {
            const rule = documentRenderRateLimit(kernel.requests.require())
            if (rule) await event.consumeRateLimit(rule)
            return queueDocument(input.submissionId, input.idempotencyKey, input.templateId)
          }),
        }),
        ...(queueExport && can(permissions, 'submissions:read') && can(permissions, 'submissions:export') && {
          exportSubmissions: ({ formId, format, idempotencyKey }) => mcpToolOutcome(async () => {
            const rule = responseExportRateLimit(kernel.requests.require())
            if (rule) await event.consumeRateLimit(rule)
            return queueExport(formId, { format }, idempotencyKey)
          }),
        }),
      })
    },
  }, ...(['get', 'delete'] as const).map(method => ({
    path, method, operationId: method === 'get' ? 'readMcpStream' : 'closeMcpSession',
    summary: method === 'get' ? 'Check for an MCP stream' : 'Check for a terminable MCP session',
    authentication: 'required' as const, responses: { 405: { description: 'Stateless transport allows only POST' } },
    async handler(event: HttpRequest) {
      await authorize(event)
      return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } })
    },
  }))]
}
