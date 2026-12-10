import type { FormSchema, Node } from '@wrongform/builder-core'
import { emptySchema, newId, satisfiesVersionRange, tenantIdSchema } from '@wrongform/kernel'
import type { EventOrigin, Outbox, SqlExecutor } from '@wrongform/kernel'
import { insertFormDraft } from '../forms/form-records.js'
import { reserveFormCapacity } from './tenant-usage.js'

type Field = Extract<Node, { kind: 'field' }>

function demoField(type: Field['type'], key: string, label: string, options: Partial<Pick<Field, 'props' | 'layout' | 'logic' | 'placeholder'>>): Field {
  return {
    id: newId('nd'), kind: 'field', type, typeVersion: 1, key, label: { tr: label }, props: {}, layout: { span: 12 }, ...options,
  }
}

function demoDraft(): FormSchema {
  const base = emptySchema('tr')
  const request = [
    demoField('core-fields/text', 'request_title', 'Talep başlığı', {
      layout: { span: 7 }, logic: { required: true }, placeholder: { tr: 'Örn. Ekip içi eğitim' },
    }),
    demoField('core-fields/rating', 'urgency', 'Öncelik', {
      layout: { span: 5 }, props: { max: 5, icon: 'star' }, logic: { required: true },
    }),
    demoField('core-fields/textarea', 'details', 'Talebi kısaca anlat', {
      props: { rows: 4, autoGrow: true },
    }),
    demoField('core-fields/textarea', 'urgent_reason', 'Neden acil?', {
      props: { rows: 3, autoGrow: true }, logic: { visible: 'urgency >= 4', required: true },
    }),
  ]
  const planning = [
    demoField('core-fields/time', 'preferred_time', 'Tercih edilen saat', {
      layout: { span: 6 }, props: { min: '08:00', max: '18:00', stepMinutes: 15 },
    }),
    demoField('core-fields/number', 'participants', 'Katılımcı sayısı', {
      layout: { span: 6 }, props: { min: 1, decimals: 0 },
    }),
  ]
  return {
    ...base,
    settings: { ...base.settings, mode: 'wizard', wizard: { progress: 'steps', allowBack: true, validateOnNext: true, summaryPage: false } },
    pages: [
      { id: newId('pg'), title: { tr: 'Talebin ayrıntıları' }, description: { tr: 'Konuyu ve önceliğini seç.' }, children: request.map(field => field.id) },
      { id: newId('pg'), title: { tr: 'Planlama' }, description: { tr: 'Uygun saat aralığı 08.00–18.00.' }, children: planning.map(field => field.id) },
    ],
    nodes: Object.fromEntries([...request, ...planning].map(field => [field.id, field])),
  }
}

export async function seedDemoForm(sql: SqlExecutor, outbox: Pick<Outbox, 'bind'>, origin: EventOrigin & { tenantId: string }, owner: string) {
  const { tenantId } = origin
  if (!tenantIdSchema.safeParse(tenantId).success) return
  const [available] = await sql.query(`
    SELECT w.id, i.version FROM core.workspaces w
    JOIN core.tenants t ON t.id = w.tenant_id AND t.status = 'active' AND t.db_target = 'shared'
    JOIN core.tenant_plugins p ON p.tenant_id = w.tenant_id AND p.plugin_id = 'core-fields' AND p.enabled
    JOIN core.plugin_installations i ON i.plugin_id = p.plugin_id AND i.status = 'installed'
      AND i.trust = 'core' AND i.package_name = '@wrongform/plugin-core-fields'
    WHERE w.tenant_id = $1 AND w.parent_id IS NULL AND w.archived_at IS NULL
  `, [tenantId])
  if (typeof available?.id !== 'string' || typeof available.version !== 'string'
    || !satisfiesVersionRange(available.version, '>=0.4.0 <1.0.0')) return

  await sql.query('SET LOCAL ROLE wrongform_app')
  await sql.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
  const id = tenantId.replace(/^tnt_/u, 'frm_')
  const [existing] = await sql.query('SELECT deleted_at FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, id])
  if (existing) return existing.deleted_at === null ? id : undefined
  if (!await reserveFormCapacity(sql, sql, tenantId)) return
  const form = await insertFormDraft(sql, {
    id, tenantId, workspaceId: available.id, slug: 'demo-ekip-talebi', title: 'Örnek ekip talebi', draft: demoDraft(), createdBy: owner,
  })
  if (!form) return
  await outbox.bind(sql, origin).emit('form.created', { title: form.title, workspaceId: form.workspaceId }, {
    subject: { type: 'form', id: form.id },
  })
  return form.id
}
