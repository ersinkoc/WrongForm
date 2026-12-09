import { v } from '@oxog/vld'
import { can, notificationIdSchema, WfError, workflowNoticeTargetSchema, workflowNotificationKindSchema, workflowNotificationsSchema } from '@wrongform/kernel'
import type { TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, withFormReadScope, withFormScope } from '../forms/form-access.js'

const row = v.strictObject({ id: notificationIdSchema, kind: workflowNotificationKindSchema, target: workflowNoticeTargetSchema, createdAt: v.date(), readAt: v.date().nullable(),
  unread: v.string().regex(/^[0-9]{1,16}$/u).transform(Number) })
const noStore = { 'Cache-Control': 'no-store' }

export function createWorkflowNotificationRoutes(kernel: Pick<WrongformKernel, 'events' | 'requests'>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const withReadScope = withFormReadScope(kernel, content)
  const withWriteScope = withFormScope(kernel, content)
  return [{
    path: '/api/v1/notifications', method: 'get', operationId: 'listMyNotifications', authentication: 'required',
    summary: 'List recent notifications for the current member',
    responses: { 200: { description: 'Recent notifications and unread count', schema: workflowNotificationsSchema } },
    async handler() {
      const result = await withReadScope(async (tx, scope, authority) => {
        if (scope.actor.kind !== 'user') throw new WfError('auth.forbidden', 'A member session is required')
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const activeWorkspaces = tx === authority ? workspaces : (await authority.query(`
          SELECT id FROM core.workspaces WHERE tenant_id = $1 AND archived_at IS NULL
            AND ($2::text[] IS NULL OR id = ANY($2))
        `, [scope.tenantId, workspaces])).map(value => v.string().parse(value.id))
        const workflowWorkspaces = can(scope.permissions, 'workflows:manage') ? null :
          [...scope.permissions.workspaces].filter(([, grants]) => grants.has('workflows:manage')).map(([id]) => id)
        const rows = await tx.query(`
          SELECT n.id, n.kind, n.data AS target, n.created_at AS "createdAt", n.read_at AS "readAt",
            (count(*) FILTER (WHERE n.read_at IS NULL) OVER ())::text AS unread
          FROM core.notifications n
          JOIN core.forms f ON f.tenant_id = n.tenant_id AND f.id = n.data ->> 'formId' AND f.deleted_at IS NULL AND f.status <> 'archived'
          JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
          JOIN core.submissions response ON response.tenant_id = f.tenant_id AND response.form_id = f.id AND response.id = n.data ->> 'submissionId'
            AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
          WHERE n.tenant_id = $1 AND n.user_id = $2 AND ($3::text[] IS NULL OR w.id = ANY($3))
            AND (n.kind <> 'run_failed' OR $4::text[] IS NULL OR w.id = ANY($4))
          ORDER BY n.created_at DESC, n.id DESC LIMIT 50
        `, [scope.tenantId, scope.actor.id, activeWorkspaces, workflowWorkspaces])
        const notifications = rows.map(value => row.parse(value))
        const items = notifications.map(({ id, kind, target, createdAt, readAt }) =>
          ({ id, kind, target, createdAt: createdAt.toISOString(), readAt: readAt?.toISOString() ?? null }))
        return { items, unread: notifications[0]?.unread ?? 0 }
      })
      return jsonResponse(workflowNotificationsSchema.parse(result), 200, noStore)
    },
  }, jsonBodyRoute({
    path: '/api/v1/notifications/{id}', method: 'patch', operationId: 'markNotificationRead',
    authentication: 'required', summary: 'Mark a notification as read for the current member',
    parameters: [{ in: 'path', name: 'id', required: true, schema: notificationIdSchema }],
    body: v.strictObject({ read: v.literal(true) }), maxBodyBytes: 32,
    responses: { 204: { description: 'Notification marked as read' } },
  }, async ({ params }) => {
    const id = notificationIdSchema.parse(params.id)
    await withWriteScope(async (tx, scope, authority) => {
      if (scope.actor.kind !== 'user') throw new WfError('auth.forbidden', 'A member session is required')
      const [updated] = await tx.query(`
        UPDATE core.notifications SET read_at = COALESCE(read_at, statement_timestamp())
        WHERE tenant_id = $1 AND user_id = $2 AND id = $3 RETURNING id
      `, [scope.tenantId, scope.actor.id, id])
      if (!updated) throw new WfError('notification.not_found', 'The notification was not found')
      await authority.query("SELECT pg_catalog.pg_notify('wf_notifications', $1)", [scope.tenantId + ':' + scope.actor.id])
    })
    return new Response(null, { status: 204, headers: noStore })
  })]
}
