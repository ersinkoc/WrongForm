import { v } from '@oxog/vld'
import {
  createExportScheduleSchema, exportScheduleIdSchema, exportScheduleSchema, exportSchedulesPageSchema, patchExportScheduleSchema,
  responseExportRequestSchema, submissionAssigneeIdSchema, submissionAssigneesPageSchema,
} from '@wrongform/builder-core/query'
import type { CreateExportSchedule, ExportSchedule } from '@wrongform/builder-core/query'
import { newId, WfError } from '@wrongform/kernel'
import type { CronScheduleClock, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { eligibleSubmissionMembers, memberSearchSchema } from '../submissions/assignees.js'
import { setSubmissionQueryTimeout } from '../submissions/query-compiler.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { planResponseExport } from './export-request.js'

const path = '/api/v1/forms/{id}/export-schedules'
const itemPath = `${path}/{scheduleId}` as const
const formId: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const scheduleId: HttpParameter = { in: 'path', name: 'scheduleId', required: true, schema: exportScheduleIdSchema }
const columns = `id, form_id AS "formId", name, cron, time_zone AS "timeZone", format, query, recipient_ids AS "recipientIds",
  enabled, next_at AS "nextAt", last_run_at AS "lastRunAt", last_queued_count AS "lastQueuedCount",
  last_failure_code AS "lastFailureCode", revision::float8 AS revision, created_at AS "createdAt", updated_at AS "updatedAt"`
const owned = 'tenant_id = $1 AND form_id = $2 AND created_by = $3'
const row = exportScheduleSchema.extend({ nextAt: v.date().nullable(), lastRunAt: v.date().nullable(), createdAt: v.date(), updatedAt: v.date() })
const permissions = ['submissions:read', 'submissions:export'] as const

type ScheduleKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>

function readRecord(raw: unknown) {
  const { nextAt, lastRunAt, createdAt, updatedAt, ...record } = row.parse(raw)
  return exportScheduleSchema.parse({ ...record, nextAt: nextAt?.toISOString() ?? null, lastRunAt: lastRunAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() })
}

function tag({ id, revision }: ExportSchedule) { return recordTag(['export-schedule', id, revision]) }

async function authorizedForm(tx: SqlExecutor, scope: FormScope, id: string, authority: SqlExecutor, lock = false) {
  if (scope.actor.kind !== 'user') throw new WfError('auth.forbidden', 'Export schedules require a user session')
  const form = await loadForm(tx, scope, id, permissions[0], false, authority)
  if (tx === authority) requireFormPermission(scope, permissions[1], form.workspaceId)
  else await requireFormWorkspace(authority, scope, permissions[1], form.workspaceId, lock)
  return form
}

async function readOwned(tx: SqlExecutor, scope: FormScope, form: string, id: string, lock = false) {
  const [stored] = await tx.query(`SELECT ${columns} FROM core.export_schedules WHERE ${owned} AND id = $4 ${lock ? 'FOR UPDATE' : ''}`,
    [scope.tenantId, form, scope.actor.id, id])
  if (!stored) throw new WfError('export_schedule.not_found', 'The export schedule was not found')
  return readRecord(stored)
}

async function validateRecipients(tx: SqlExecutor, tenantId: string, workspaceId: string, userIds: readonly string[]) {
  const eligible = await eligibleSubmissionMembers(tx, tenantId, workspaceId, { limit: userIds.length, permissions, userIds })
  if (eligible.length !== userIds.length) throw new WfError('validation.export_schedule_recipients', 'Choose recipients who can read and export these responses')
}

function validateDefinition({ format, query }: Pick<CreateExportSchedule, 'format' | 'query'>) {
  const parsed = responseExportRequestSchema.safeParse({ ...query, format })
  if (!parsed.success) throw new WfError('validation.export_schedule_query', 'The export options are invalid for this format', { issues: parsed.error.issues })
}

export function createExportScheduleRoutes({ kernel, clock, storageAvailable, content }: {
  readonly kernel: ScheduleKernel
  readonly clock: CronScheduleClock
  readonly storageAvailable: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}): readonly HttpRoute[] {
  const withReadScope = withFormReadScope(kernel, content)
  const withWriteScope = withFormScope(kernel, content)
  function occurrence({ cron, timeZone }: Pick<CreateExportSchedule, 'cron' | 'timeZone'>, now: Date) {
    const nextAt = clock.nextCronOccurrence(cron, timeZone, now)
    if (!nextAt) throw new WfError('validation.export_schedule_cron', 'Choose a valid repeating time and time zone')
    return nextAt
  }
  return [{
    path, method: 'get', operationId: 'listFormExportSchedules', summary: 'List the session user’s export schedules',
    authentication: 'required', parameters: [formId, ...paging],
    responses: { 200: { description: 'Export schedules', schema: exportSchedulesPageSchema } },
    async handler({ request, params }) {
      const form = formIdSchema.parse(params.id)
      const key = `export-schedules/${form}`
      const { limit, after } = pagination(request, key, exportScheduleIdSchema)
      const rows = await withReadScope(async (tx, scope, authority) => {
        await authorizedForm(tx, scope, form, authority)
        return tx.query(`SELECT ${columns} FROM core.export_schedules WHERE ${owned}
          AND ($4::text IS NULL OR id < $4) ORDER BY id DESC LIMIT $5`, [scope.tenantId, form, scope.actor.id, after, limit + 1])
      })
      return jsonResponse(exportSchedulesPageSchema.parse(page(key, rows.map(readRecord), limit)), 200, privateFileHeaders)
    },
  }, {
    path: `${path}/recipients`, method: 'get', operationId: 'listExportScheduleRecipients', summary: 'Find members who can read and export this form’s responses',
    authentication: 'required', parameters: [formId, { in: 'query', name: 'q', required: false, schema: memberSearchSchema }, ...paging],
    responses: { 200: { description: 'Eligible recipients', schema: submissionAssigneesPageSchema } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const search = memberSearchSchema.parse(new URL(request.url).searchParams.get('q') ?? '')
      const key = `export-recipients/${id}/${canonicalJsonHash([search]).slice(0, 16)}`
      const { limit, after } = pagination(request, key, submissionAssigneeIdSchema)
      const rows = await withReadScope(async (tx, scope, authority) => {
        await setSubmissionQueryTimeout(tx)
        const form = await authorizedForm(tx, scope, id, authority)
        return eligibleSubmissionMembers(authority, scope.tenantId, form.workspaceId, { limit: limit + 1, permissions, search, after })
      })
      return jsonResponse(submissionAssigneesPageSchema.parse(page(key, rows, limit)), 200, privateFileHeaders)
    },
  }, {
    path: itemPath, method: 'get', operationId: 'getExportSchedule', summary: 'Read an owned export schedule and its revision',
    authentication: 'required', parameters: [formId, scheduleId],
    responses: { 200: { description: 'Export schedule', schema: exportScheduleSchema, headers: etagHeader } },
    async handler({ params }) {
      const form = formIdSchema.parse(params.id)
      const id = exportScheduleIdSchema.parse(params.scheduleId)
      const record = await withReadScope(async (tx, scope, authority) => {
        await authorizedForm(tx, scope, form, authority)
        return readOwned(tx, scope, form, id)
      })
      return jsonResponse(record, 200, { ...privateFileHeaders, ETag: tag(record) })
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createExportSchedule', summary: 'Create a recurring export for eligible workspace members',
    authentication: 'required', parameters: [formId, idempotencyKey], body: createExportScheduleSchema, maxBodyBytes: 65_536,
    responses: { 201: { description: 'Export schedule created', schema: exportScheduleSchema, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const formId = formIdSchema.parse(params.id)
    const settings = { ...input, enabled: input.enabled ?? true }
    const record = await withWriteScope(async (tx, scope, authority) => {
      await setSubmissionQueryTimeout(tx)
      const form = await authorizedForm(tx, scope, formId, authority, true)
      const { tenantId, actor, locale, now } = scope
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'export.schedule.create' }, request.headers.get('idempotency-key'),
        [formId, canonicalJsonHash(settings)], exportScheduleSchema, async () => {
          const { name, cron, timeZone, format, query, recipientIds, enabled } = settings
          const first = occurrence(settings, now)
          validateDefinition(settings)
          await validateRecipients(authority, tenantId, form.workspaceId, recipientIds)
          if (enabled) await planResponseExport(tx, kernel, tenantId, form, locale, format, query, storageAvailable, undefined, authority)
          const id = newId('esc')
          const [stored] = await tx.query(`
            INSERT INTO core.export_schedules (id,tenant_id,form_id,created_by,name,cron,time_zone,format,query,recipient_ids,enabled,next_at,created_at,updated_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::text::jsonb,$10::text[],$11,$12,$13,$13) RETURNING ${columns}
          `, [id, tenantId, formId, actor.id, name, cron, timeZone, format, JSON.stringify(query), recipientIds, enabled, enabled ? first : null, now])
          await tx.emit('export.schedule_created', { enabled }, { subject: { type: 'export_schedule', id } })
          return readRecord(stored)
        })
    })
    return jsonResponse(record, 201, { ...privateFileHeaders, ETag: tag(record) })
  }), jsonBodyRoute({
    path: itemPath, method: 'patch', operationId: 'updateExportSchedule', summary: 'Update or pause an owned export schedule',
    authentication: 'required', parameters: [formId, scheduleId, ifMatch], body: patchExportScheduleSchema, maxBodyBytes: 65_536,
    responses: { 200: { description: 'Updated export schedule', schema: exportScheduleSchema, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const formId = formIdSchema.parse(params.id)
    const id = exportScheduleIdSchema.parse(params.scheduleId)
    const record = await withWriteScope(async (tx, scope, authority) => {
      await setSubmissionQueryTimeout(tx)
      const form = await authorizedForm(tx, scope, formId, authority, true)
      const current = await readOwned(tx, scope, formId, id, true)
      checkRevision(request, tag(current))
      const settings = {
        name: input.name ?? current.name, cron: input.cron ?? current.cron, timeZone: input.timeZone ?? current.timeZone,
        format: input.format ?? current.format, query: input.query ?? current.query, recipientIds: input.recipientIds ?? current.recipientIds,
        enabled: input.enabled ?? current.enabled,
      }
      const { name, cron, timeZone, format, query, recipientIds, enabled } = settings
      const { tenantId, actor, locale, now } = scope
      const resuming = enabled && !current.enabled
      const changedTime = cron !== current.cron || timeZone !== current.timeZone
      const planned = changedTime || resuming ? occurrence(settings, now) : current.nextAt
      if (input.recipientIds || resuming) await validateRecipients(authority, tenantId, form.workspaceId, recipientIds)
      if (input.query || input.format || resuming) {
        validateDefinition(settings)
        if (enabled) await planResponseExport(tx, kernel, tenantId, form, locale, format, query, storageAvailable, undefined, authority)
      }
      const [stored] = await tx.query(`
        UPDATE core.export_schedules SET name = $5, cron = $6, time_zone = $7, format = $8, query = $9::text::jsonb,
          recipient_ids = $10::text[], enabled = $11, next_at = $12, updated_at = $13
        WHERE ${owned} AND id = $4 RETURNING ${columns}
      `, [tenantId, formId, actor.id, id, name, cron, timeZone, format, JSON.stringify(query), recipientIds, enabled, enabled ? planned : null, now])
      await tx.emit('export.schedule_updated', { enabled }, { subject: { type: 'export_schedule', id } })
      return readRecord(stored)
    })
    return jsonResponse(record, 200, { ...privateFileHeaders, ETag: tag(record) })
  })]
}
