import { createSubmissionNoteSchema, submissionAssigneesPageSchema, submissionNoteReceiptSchema } from '@wrongform/builder-core/query'
import type { CreateSubmissionNote } from '@wrongform/builder-core/query'
import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, SubmissionMentionWriter, TenantContentReader, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { allowedFormWorkspaces, requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { writeInAppNotification } from '../notifications/workflow.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { eligibleSubmissionMembers, memberSearchSchema } from './assignees.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'

export function createSubmissionNoteWriter(kernel: Pick<WrongformKernel, 'events' | 'requests'>,
  content?: Pick<TenantContentRouter, 'write'> & Partial<Pick<TenantContentRouter, 'writeSubmissionNote'>>,
  source: 'rest' | 'mcp' = 'rest') {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Response notes require a transactional outbox')
  const withScope = withFormScope(kernel, content)
  const withAuthority = withFormScope(kernel)
  return async (submissionId: string, { text, mentionUserIds }: CreateSubmissionNote, key: string | null) => {
    const mentions = [...new Set(mentionUserIds)].sort()
    const addNote = async (tx: OutboxTransaction, scope: FormScope, authority: SqlExecutor, notify?: SubmissionMentionWriter) => {
      await setSubmissionQueryTimeout(tx)
      const { tenantId, actor, now } = scope
      const workspaces = allowedFormWorkspaces(scope, 'submissions:comment')
      const [row] = await tx.query(`
        SELECT f.id AS "formId", f.workspace_id AS "workspaceId", (s.anonymized_at IS NULL AND f.status <> 'archived') AS "mentionsAllowed"
        FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
        JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
        WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
        FOR SHARE OF s
      `, [tenantId, submissionId, workspaces])
      if (!row || typeof row.formId !== 'string' || typeof row.workspaceId !== 'string') {
        throw new WfError('submissions.not_found', 'The response was not found')
      }
      const { formId, workspaceId, mentionsAllowed } = row
      if (authority !== tx) await requireFormWorkspace(authority, scope, 'submissions:comment', workspaceId, true)
      if (source === 'mcp') requireFormPermission(scope, 'submissions:edit', workspaceId)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'submission.note.create' }, key,
        [submissionId, canonicalJsonHash({ text, ...(mentions.length > 0 && { mentionUserIds: mentions }) })], submissionNoteReceiptSchema, async () => {
          if (mentions.length > 0) {
            if (actor.kind !== 'user' || mentionsAllowed !== true || mentions.includes(actor.id)) throw invalidMentions()
            requireFormPermission(scope, 'submissions:read', workspaceId)
            const allowed = await eligibleSubmissionMembers(authority, tenantId, workspaceId, {
              userIds: mentions, limit: mentions.length, permissions: ['submissions:read'],
            })
            if (allowed.length !== mentions.length) throw invalidMentions()
          }
          const id = newId('evt')
          await tx.query(`INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data, created_at)
            VALUES ($1,$2,$3,'note',$4::jsonb,$5::jsonb,$6)`, [id, tenantId, submissionId, { type: actor.kind, id: actor.id }, { text }, now])
          const event = await tx.emit('submission.note_added', { noteId: id }, { subject: { type: 'submission', id: submissionId } })
          if (mentions.length > 0) {
            const notice = { source: event.id, occurredAt: event.occurredAt, target: { noteId: id, formId, submissionId } }
            if (notify) await notify(notice, mentions)
            else await writeInAppNotification(tx, { ...notice, tenantId, kind: 'note_mentioned' }, mentions)
          }
          return { id, createdAt: now.toISOString() }
        })
    }
    const writeSubmissionNote = content?.writeSubmissionNote
    return mentions.length > 0 && writeSubmissionNote ? withAuthority((tx, scope) => {
      if (scope.actor.kind !== 'user') throw invalidMentions()
      return writeSubmissionNote(scope.tenantId, tx, scope.actor.id, (assigned, notify) =>
        addNote(assigned === tx ? tx : outbox.bind(assigned, scope), scope, tx, notify))
    }) : withScope(addNote)
  }
}

export function createSubmissionNoteRoute(kernel: Pick<WrongformKernel, 'events' | 'requests'>,
  content?: Pick<TenantContentRouter, 'write' | 'writeSubmissionNote'>): HttpRoute {
  const writeNote = createSubmissionNoteWriter(kernel, content)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}/notes', method: 'post', operationId: 'addSubmissionNote', summary: 'Add a team note to a response',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, idempotencyKey],
    body: createSubmissionNoteSchema, maxBodyBytes: 32_768,
    responses: { 201: { description: 'Note receipt', schema: submissionNoteReceiptSchema } },
  }, async ({ request, params }, input) => {
    const id = submissionIdSchema.parse(params.id)
    const receipt = await writeNote(id, input, request.headers.get('idempotency-key'))
    return jsonResponse(receipt, 201, { 'Cache-Control': 'no-store' })
  })
}

const invalidMentions = () => new WfError('validation.note_mentions', 'Choose active teammates who can read this response')

export function createSubmissionNoteMentionsRoute(kernel: Pick<WrongformKernel, 'events' | 'requests'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  const response = submissionAssigneesPageSchema.pick({ items: true })
  return {
    path: '/api/v1/submissions/{id}/notes/mentions', method: 'get', operationId: 'findSubmissionNoteMentionMembers',
    summary: 'Find teammates who can be mentioned in a response note', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema },
      { in: 'query', name: 'q', required: false, schema: memberSearchSchema }],
    responses: { 200: { description: 'Eligible teammates', schema: response } },
    async handler({ request, params }) {
      const submissionId = submissionIdSchema.parse(params.id)
      const search = memberSearchSchema.parse(new URL(request.url).searchParams.get('q') ?? '')
      const items = await withScope(async (tx, scope, authority) => {
        if (scope.actor.kind !== 'user') throw new WfError('auth.forbidden', 'A member session is required')
        await setSubmissionQueryTimeout(tx)
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const [row] = await tx.query(`
          SELECT f.workspace_id AS "workspaceId" FROM core.submissions s
          JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
          JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
          WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
            AND ($3::text[] IS NULL OR w.id = ANY($3))
        `, [scope.tenantId, submissionId, workspaces])
        if (!row || typeof row.workspaceId !== 'string') throw new WfError('submissions.not_found', 'The response was not found')
        if (tx === authority) requireFormPermission(scope, 'submissions:comment', row.workspaceId)
        else await requireFormWorkspace(authority, scope, 'submissions:comment', row.workspaceId)
        const members = await eligibleSubmissionMembers(authority, scope.tenantId, row.workspaceId, {
          search, limit: 21, permissions: ['submissions:read'],
        })
        return members.filter(member => member.id !== scope.actor.id).slice(0, 20)
      })
      return jsonResponse(response.parse({ items }), 200, { 'Cache-Control': 'no-store' })
    },
  }
}
