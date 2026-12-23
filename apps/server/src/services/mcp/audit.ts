import { v } from '@oxog/vld'

const methods = new Set(['initialize', 'server/discover', 'ping', 'tools/list', 'tools/call', 'resources/list',
  'resources/templates/list', 'resources/read', 'notifications/initialized', 'notifications/cancelled'])
const tools = new Set(['aggregate_submissions', 'apply_form_changes', 'complete_task', 'create_form', 'export_submissions',
  'generate_document', 'get_form', 'get_submission', 'list_form_workspaces', 'list_forms', 'list_my_tasks',
  'propose_form_changes', 'publish_form', 'query_submissions', 'update_submission'])
const targets = [
  ['submissionId', 'submission', /^sub_[0-9A-HJKMNP-TV-Z]{1,26}$/u],
  ['taskId', 'workflow_task', /^wft_[0-9A-HJKMNP-TV-Z]{26}$/u],
  ['formId', 'form', /^frm_[0-9A-HJKMNP-TV-Z]{26}$/u],
  ['workspaceId', 'workspace', /^ws_[0-9A-HJKMNP-TV-Z]{26}$/u],
] as const
const resource = /^wrongform:\/\/forms\/(frm_[0-9A-HJKMNP-TV-Z]{26})\/(?:schema|versions\/[1-9][0-9]{0,9})$/u
const message = v.object({ method: v.string(), params: v.object({
  name: v.unknown().exactOptional(), uri: v.unknown().exactOptional(), arguments: v.unknown().exactOptional(),
}).exactOptional() })
const record = v.record(v.string(), v.unknown())

/** Names and record IDs of a call. Client text is never copied, because it can hold personal data. */
export function describeMcpCall(payload: unknown) {
  const { method, params } = message.safeParse(payload).data ?? {}
  if (method === undefined || !methods.has(method)) return { data: { via: 'mcp', method: 'unknown' } }
  if (method === 'resources/read') {
    const id = typeof params?.uri === 'string' ? resource.exec(params.uri)?.[1] : undefined
    return { data: { via: 'mcp', method }, ...(id && { subject: { type: 'form', id } }) }
  }
  if (method !== 'tools/call') return { data: { via: 'mcp', method } }
  const tool = typeof params?.name === 'string' && tools.has(params.name) ? params.name : 'unknown'
  const input = record.safeParse(params?.arguments).data ?? {}
  for (const [key, type, pattern] of tool === 'unknown' ? [] : targets) {
    const id = input[key]
    if (typeof id === 'string' && pattern.test(id)) return { data: { via: 'mcp', method, tool }, subject: { type, id } }
  }
  return { data: { via: 'mcp', method, tool } }
}
