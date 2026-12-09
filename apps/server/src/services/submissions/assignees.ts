import { v } from '@oxog/vld'
import { submissionAssigneeIdSchema, submissionAssigneeSchema, submissionAssigneesPageSchema } from '@wrongform/builder-core/query'
import type { Permission, SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { withFormReadScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'

export const memberSearchSchema = v.string().trim().max(120).refine(value => !value.includes('\0'), 'Invalid member search.')

export async function eligibleSubmissionMembers(tx: SqlExecutor, tenantId: string, workspaceId: string, options: {
  readonly limit: number
  readonly after?: string | null
  readonly search?: string
  readonly userIds?: readonly string[]
  readonly roleId?: string
  readonly email?: string
  readonly permissions: readonly Permission[]
}) {
  const rows = await tx.query(`
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_id FROM core.workspaces WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL
      UNION
      SELECT parent.id, parent.parent_id
      FROM ancestors child
      JOIN core.workspaces parent ON parent.tenant_id = $1 AND parent.id = child.parent_id AND parent.archived_at IS NULL
    )
    SELECT m.user_id AS id, m.name
    FROM core.tenant_member_directory m
    JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id AND r.archived_at IS NULL
    WHERE m.tenant_id = $1 AND m.status = 'active' AND m.user_active
      AND ($3::text IS NULL OR m.user_id > $3)
      AND ($4::text IS NULL OR strpos(lower(m.name), lower($4)) > 0)
      AND ($5::text[] IS NULL OR m.user_id = ANY($5::text[]))
      AND ($8::text IS NULL OR m.role_id = $8)
      AND ($9::text IS NULL OR lower(m.email) = lower($9))
      AND NOT EXISTS (SELECT 1 FROM unnest($6::text[]) AS needed(permission) WHERE NOT (
        needed.permission = ANY(r.permissions) OR (
          EXISTS (SELECT 1 FROM ancestors WHERE parent_id IS NULL) AND EXISTS (
            SELECT 1 FROM core.workspace_grants g JOIN ancestors a ON a.id = g.workspace_id
            WHERE g.tenant_id = $1 AND g.revoked_at IS NULL AND needed.permission = ANY(g.permissions)
              AND ((g.principal_type = 'user' AND g.principal_id = m.user_id)
                OR (g.principal_type = 'role' AND g.principal_id = m.role_id))
          )
        )
      ))
    ORDER BY m.user_id LIMIT $7
  `, [tenantId, workspaceId, options.after ?? null, options.search ?? null, options.userIds ?? null, options.permissions, options.limit, options.roleId ?? null, options.email ?? null])
  return rows.map(row => submissionAssigneeSchema.parse(row))
}

export function createSubmissionAssigneesRoute(kernel: Pick<WrongformKernel, 'events' | 'requests'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/forms/{id}/submissions/assignees', method: 'get', operationId: 'listSubmissionAssignees',
    summary: 'List members who can be assigned a response', authentication: 'required',
    parameters: [
      { in: 'path', name: 'id', required: true, schema: formIdSchema },
      { in: 'query', name: 'q', required: false, schema: memberSearchSchema },
      ...paging,
    ],
    responses: { 200: { description: 'Assignable workspace members', schema: submissionAssigneesPageSchema } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const search = memberSearchSchema.parse(new URL(request.url).searchParams.get('q') ?? '')
      const key = `assignees/${id}/${canonicalJsonHash([search]).slice(0, 16)}`
      const { limit, after } = pagination(request, key, submissionAssigneeIdSchema)
      const rows = await withScope(async (tx, scope, authority) => {
        await setSubmissionQueryTimeout(tx)
        const form = await loadForm(tx, scope, id, 'submissions:edit', false, authority)
        return eligibleSubmissionMembers(authority, scope.tenantId, form.workspaceId, { limit: limit + 1, after, search, permissions: ['submissions:read'] })
      })
      return jsonResponse(submissionAssigneesPageSchema.parse(page(key, rows, limit)), 200, { 'Cache-Control': 'no-store' })
    },
  }
}
