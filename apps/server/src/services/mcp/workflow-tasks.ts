import { can, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { workflowTaskListSchema } from '@wrongform/workflow-engine'
import type { WorkflowTaskDecision, WorkflowTaskFilters } from '@wrongform/workflow-engine'
import { checkSessionCsrf } from '../../http/security.js'
import type { HttpIdentity } from '../../http/security.js'
import { withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { completeWorkflowMemberTask } from '../workflow/decisions.js'
import { readWorkflowTasks } from '../workflow/tasks.js'
import { mcpToolOutcome } from './form-authoring.js'

export interface McpWorkflowOptions {
  readonly authenticateMember: (input: { readonly request: Request }) => Promise<HttpIdentity | null>
  readonly invoke: Parameters<typeof completeWorkflowMemberTask>[5]
}

type Member = Extract<HttpIdentity, { kind: 'session' }>
type Kernel = Pick<WrongformKernel, 'requests' | 'events'>

export async function readMcpWorkflowMember(request: Request, authenticate: McpWorkflowOptions['authenticateMember']) {
  try {
    const member = await authenticate({ request })
    if (member?.kind !== 'session') return
    checkSessionCsrf(request, member)
    return member
  } catch (error) {
    if (!(error instanceof WfError) || !error.code.startsWith('auth.')) throw error
  }
}

export async function isMcpWorkflowMember(authority: SqlExecutor, scope: FormScope, member: Member) {
  if (scope.actor.kind !== 'apiKey' || scope.tenantId !== member.tenantId || !can(scope.permissions, 'submissions:read')) return false
  const [key] = await authority.query(`
    SELECT id FROM core.api_keys WHERE tenant_id = $1 AND id = $2 AND created_by = $3
      AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > clock_timestamp()) FOR SHARE
  `, [scope.tenantId, scope.actor.id, member.id])
  return key !== undefined
}

async function memberScope(authority: SqlExecutor, scope: FormScope, member: Member): Promise<FormScope> {
  if (!await isMcpWorkflowMember(authority, scope, member)) throw new WfError('auth.forbidden', 'A current session for the API key owner is required')
  return {
    ...scope, actor: { kind: 'user', id: member.id }, locale: member.locale ?? scope.locale,
    permissions: { tenant: new Set(['submissions:read']), workspaces: new Map() },
  }
}

export function createMcpWorkflowTasks(kernel: Kernel, invoke: McpWorkflowOptions['invoke'], readable?: Pick<TenantContentRouter, 'read'>,
  writable?: Pick<TenantContentRouter, 'write'>) {
  const read = withFormReadScope(kernel, readable)
  const write = !readable || writable ? withFormScope(kernel, writable) : undefined
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Workflow decisions require a transactional outbox')

  return (member: Member, signal: AbortSignal) => ({
    listMyTasks: (filters: WorkflowTaskFilters) => mcpToolOutcome(() => read(async (tx, scope, authority) => {
      const current = await memberScope(authority, scope, member)
      const result = await readWorkflowTasks(tx, current, authority, filters, null, false)
      const { items } = workflowTaskListSchema.parse(result)
      return { items: items.map(({ id, runId, submissionId, formId, name, formTitle, title, responseNumber, allowedDecisions,
        requireComment, createdAt, dueAt, completion }) => ({
        id, runId, submissionId, formId, name, title, allowedDecisions, requireComment, createdAt,
        ...(formTitle !== undefined && { formTitle }), ...(responseNumber !== undefined && { responseNumber }),
        ...(dueAt !== undefined && { dueAt }), ...(completion !== undefined && { completion }),
      })) }
    })),
    ...(write && {
      completeTask: ({ taskId, ...decision }: Omit<WorkflowTaskDecision, 'values'> & { readonly taskId: string }) =>
        mcpToolOutcome(() => write(async (tx, scope, authority) => {
          const current = await memberScope(authority, scope, member)
          const attributed = outbox.bind(tx, current)
          await completeWorkflowMemberTask(attributed, current, tx === authority ? attributed : authority, taskId, decision, invoke, signal)
          return { taskId, status: 'completed' as const }
        })),
    }),
  })
}
