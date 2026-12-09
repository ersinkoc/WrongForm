import { v } from '@oxog/vld'
import { newId } from '@wrongform/kernel'
import type { EventConsumers, SqlExecutor, TransactionalEventHandler } from '@wrongform/kernel'
import { webhookEventSchema, webhookIdSchema } from '../../api/schemas/webhooks.js'
import { webhookTargetHash } from './target.js'

type Event = Parameters<TransactionalEventHandler>[0]
type EventType = v.infer<typeof webhookEventSchema>
const identifier = v.object({ formId: v.string() })
const published = v.object({ versionId: v.string(), version: v.number(), draftRev: v.number() })
const newSubmission = v.object({ formId: v.string(), versionId: v.string(), number: v.number() })
const statusChange = v.object({ from: v.string(), to: v.string() })
const assignment = v.object({ assigneeId: v.string().nullable() })
const tags = v.object({ added: v.array(v.string()), removed: v.array(v.string()) })
const file = v.object({ mime: v.string(), size: v.number() })
const fileScope = v.object({ formId: v.string().nullable() })

async function lookupFileScope(tx: SqlExecutor, event: Event) {
  const [row] = await tx.query(`
    SELECT COALESCE(s.form_id, r.form_id) AS "formId" FROM core.files f
    LEFT JOIN core.submissions s ON s.tenant_id = f.tenant_id AND s.id = f.owner_id AND f.owner_type = 'submission'
    LEFT JOIN core.respondent_sessions r ON r.tenant_id = f.tenant_id AND r.id = f.respondent_session_id
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.status <> 'deleted'
  `, [event.tenantId, event.subject.id])
  return row ? fileScope.parse(row) : undefined
}

async function project(tx: SqlExecutor, event: Event, type: EventType) {
  switch (type) {
    case 'form.published': {
      if (event.subject.type !== 'form') return
      return { formId: event.subject.id, data: { formId: event.subject.id, ...published.parse(event.data) } }
    }
    case 'submission.created': {
      if (event.subject.type !== 'submission') return
      const data = newSubmission.parse(event.data)
      return { formId: data.formId, data }
    }
    case 'file.uploaded':
    case 'file.accepted':
    case 'file.rejected': {
      if (event.subject.type !== 'file') return
      const scope = await lookupFileScope(tx, event)
      if (scope) return { ...scope, data: { ...scope, ...file.parse(event.data) } }
      return
    }
    default: {
      if (event.subject.type !== 'submission') return
      const [row] = await tx.query(`
        SELECT form_id AS "formId" FROM core.submissions WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      `, [event.tenantId, event.subject.id])
      if (!row) return
      const { formId } = identifier.parse(row)
      if (type === 'submission.status_changed') return { formId, data: { formId, ...statusChange.parse(event.data) } }
      if (type === 'submission.assigned') return { formId, data: { formId, assigned: assignment.parse(event.data).assigneeId !== null } }
      const { added, removed } = tags.parse(event.data)
      return { formId, data: { formId, added: added.length, removed: removed.length } }
    }
  }
}

export function registerWebhookPlanning(consumers: EventConsumers) {
  return consumers.registerCore('*', 'plan-webhook-deliveries', async (event, { transaction, auditTransaction }) => {
    const type = webhookEventSchema.safeParse(event.type).data
    if (!event.tenantId || event.version !== 1 || !type) return
    if (auditTransaction) {
      const [tenant] = await auditTransaction.query("SELECT id FROM core.tenants WHERE id = $1 AND status = 'active' FOR SHARE", [event.tenantId])
      if (!tenant) return
    }
    const projected = await project(transaction, event, type)
    if (!projected) return
    const { formId, data } = projected
    const candidates = await transaction.query(`
      SELECT id, url FROM core.webhooks
      WHERE tenant_id = $1 AND status = 'active' AND $2 = ANY(events)
        AND (form_ids IS NULL OR $3 = ANY(form_ids))
        AND EXISTS (SELECT 1 FROM core.tenants WHERE id = $1 AND status = 'active')
        AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM core.forms WHERE tenant_id = $1 AND id = $3 AND deleted_at IS NULL))
    `, [event.tenantId, type, formId])
    if (!candidates.length) return
    const payload = JSON.stringify({ ...event, actor: { type: event.actor.type, id: null }, data })
    const endpoints = candidates.map(candidate => {
      const webhookId = webhookIdSchema.parse(candidate.id)
      const url = v.string().parse(candidate.url)
      return { id: newId('dlv'), webhook_id: webhookId, target_hash: webhookTargetHash(url) }
    })
    await transaction.query(`
      SELECT core.write_webhook_delivery_plan(p.id, $1, p.webhook_id, $2, $3, $4, p.target_hash, $5)
      FROM jsonb_to_recordset($6::text::jsonb) AS p(id text, webhook_id text, target_hash text)
      ORDER BY p.webhook_id
    `, [event.tenantId, event.id, type, formId, payload, JSON.stringify(endpoints)])
  }, type => webhookEventSchema.safeParse(type).success)
}
