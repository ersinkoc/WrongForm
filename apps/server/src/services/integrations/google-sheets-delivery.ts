import { v } from '@oxog/vld'
import { appendAudit, migrateSchema, nodeIdSchema, opaqueTokenSchema, stableJobId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, PluginJobQueue, SecretStore, SqlExecutor, WorkerJobQueue } from '@wrongform/kernel'
import { submissionIdSchema } from '@wrongform/builder-core/query'
import { formIdSchema } from '../../api/schemas/forms.js'
import { startArchiveJobWorker } from '../exports/response-worker.js'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { googleSheetsFields } from './google-sheets-mappings.js'
import { googleSheetsConnectionAddress, readGoogleSheetsConnection } from './google-sheets.js'
import type { createGoogleSheetsDeliveryTransport } from './google-sheets.js'

const queueName = 'core.googleSheetsDelivery'
const failedQueue = 'core.googleSheetsDelivery.fail'
const consumerName = 'queue-google-sheets'
export const googleSheetsDeliveryConsumer = 'core.' + consumerName

const accepts = (type: string) => type === 'submission.created' || type === 'submission.updated'
const revision = v.string().regex(/^[1-9][0-9]{0,18}$/u)
const payload = v.strictObject({
  tenantId: tenantIdSchema, formId: formIdSchema, submissionId: submissionIdSchema,
  eventId: v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u), mappingRevision: revision,
})
type DeliveryJob = v.infer<typeof payload>
const candidate = v.strictObject({ formId: formIdSchema, publicationId: v.string() })
const targetRow = v.strictObject({
  revision, spreadsheetId: v.string(), sheetId: v.number().int().nonnegative(),
  connectionRevision: opaqueTokenSchema, fieldIds: v.array(nodeIdSchema).min(1).max(18_277),
})
const storedResponse = candidate.extend({
  occurredAt: v.date(), currentSchema: v.unknown(), originalSchema: v.unknown(), values: v.record(v.unknown()),
})
const reservationRow = v.strictObject({ metadata_id: v.number().int().positive() })
type Target = v.infer<typeof targetRow>

const liveResponse = `
  FROM core.submissions s
  JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
  JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
  WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    AND f.status IN ('published', 'closed') AND f.current_version_id IS NOT NULL
`

async function activeMapping(tx: SqlExecutor, tenantId: string, formId: string, publicationId: string, occurredAt: Date,
  expectedRevision: string | null = null, lock = false) {
  const [row] = await tx.query(`
    SELECT m.revision::text AS revision, m.spreadsheet_id AS "spreadsheetId", m.sheet_id AS "sheetId",
      m.connection_revision AS "connectionRevision", m.field_ids AS "fieldIds"
    FROM core.google_sheets_form_mappings m
    JOIN core.tenants t ON t.id = m.tenant_id AND t.status = 'active'
    WHERE m.tenant_id = $1 AND m.form_id = $2 AND m.publication_id = $3 AND m.enabled
      AND date_trunc('milliseconds', m.activated_at) <= $4
      AND ($5::bigint IS NULL OR m.revision = $5::bigint)
    ${lock ? 'FOR SHARE OF m' : ''}
  `, [tenantId, formId, publicationId, occurredAt, expectedRevision])
  return row ? targetRow.parse(row) : null
}

export function registerGoogleSheetsDelivery(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  return consumers.registerCore('submission.*', consumerName, async (event, context) => {
    const { tenantId, subject, id: eventId } = event
    if (!tenantId || subject.type !== 'submission') return
    const submissionId = submissionIdSchema.parse(subject.id)
    const [row] = await context.transaction.query(`
      SELECT s.form_id AS "formId", f.current_version_id AS "publicationId" ${liveResponse}
    `, [tenantId, submissionId])
    if (!row) return
    const { formId, publicationId } = candidate.parse(row)
    const target = await activeMapping(context.auditTransaction ?? context.transaction,
      tenantId, formId, publicationId, new Date(event.occurredAt))
    if (!target) return
    const job = payload.parse({ tenantId, formId, submissionId, eventId, mappingRevision: target.revision })
    const id = stableJobId('google-sheets-delivery', tenantId, eventId)
    await (context.jobQueue ?? queue).send(queueName, job, { id, singletonKey: id, deadLetter: failedQueue, retryLimit: 12, retryDelay: 60,
      expireInSeconds: 120, heartbeatSeconds: 30 })
  }, accepts)
}

async function readSource(tx: SqlExecutor, { tenantId, formId, submissionId, eventId }: DeliveryJob, lock: boolean) {
  const [row] = await tx.query(`
    SELECT s.form_id AS "formId", f.current_version_id AS "publicationId", e.occurred_at AS "occurredAt",
      live.schema AS "currentSchema", original.schema AS "originalSchema", s."values"
    FROM core.submissions s
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions live ON live.tenant_id = f.tenant_id AND live.form_id = f.id AND live.id = f.current_version_id
    JOIN core.form_versions original ON original.tenant_id = s.tenant_id AND original.form_id = s.form_id AND original.id = s.form_version_id
    JOIN core.outbox e ON e.tenant_id = s.tenant_id AND e.id = $4 AND e.type IN ('submission.created', 'submission.updated')
      AND e.payload #>> '{subject,type}' = 'submission' AND e.payload #>> '{subject,id}' = s.id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.form_id = $3 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      AND f.status IN ('published', 'closed')
    ${lock ? 'FOR SHARE OF f, w FOR NO KEY UPDATE OF s' : ''}
  `, [tenantId, submissionId, formId, eventId])
  return row ? storedResponse.parse(row) : null
}

function rowParameters(job: DeliveryJob, target: Target) {
  return [job.tenantId, job.formId, target.spreadsheetId, target.sheetId, job.submissionId] as const
}

async function readReservation(tx: SqlExecutor, ids: ReturnType<typeof rowParameters>) {
  const [row] = await tx.query(`
    SELECT metadata_id FROM core.google_sheets_row_reservations
    WHERE tenant_id = $1 AND form_id = $2 AND spreadsheet_id = $3 AND sheet_id = $4 AND submission_id = $5
  `, ids)
  return row && reservationRow.parse(row).metadata_id
}

function cell(value: unknown): string | number | boolean | null {
  if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value
  return value == null ? null : JSON.stringify(value) ?? null
}

function project(source: v.infer<typeof storedResponse>, target: Target) {
  const current = migrateSchema(source.currentSchema)
  const original = migrateSchema(source.originalSchema)
  if (!current.success || !original.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  const active = new Set(googleSheetsFields(current.data).map(field => field.id))
  const originalKeys = new Map(googleSheetsFields(original.data).map(field => [field.id, field.key]))
  return target.fieldIds.map(id => {
    const key = active.has(id) ? originalKeys.get(id) : undefined
    return key && Object.hasOwn(source.values, key) ? cell(source.values[key]) : null
  })
}

interface DeliveryOptions {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly assignment?: TenantJobAssignment
  readonly secrets: Pick<SecretStore, 'getWithin' | 'putWithin'>
  readonly transport: ReturnType<typeof createGoogleSheetsDeliveryTransport>
}

async function auditDeliveryFailure(authority: SqlExecutor, job: DeliveryJob, reason: 'provider_rejected' | 'retry_exhausted') {
  const action = 'integration.google_sheets_delivery_failed'
  // In assigned storage the response lock can end before the authority transaction commits.
  await authority.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${action}:${job.tenantId}:${job.eventId}`])
  const [existing] = await authority.query(`
    SELECT 1 FROM core.audit_log WHERE tenant_id = $1 AND subject_type = 'submission'
      AND subject_id = $2 AND action = $3 AND data->>'eventId' = $4 LIMIT 1
  `, [job.tenantId, job.submissionId, action, job.eventId])
  if (!existing) await appendAudit(authority, {
    tenantId: job.tenantId, actor: { type: 'system', id: null }, action,
    subject: { type: 'submission', id: job.submissionId }, data: { reason, eventId: job.eventId },
  })
}

export function createGoogleSheetsDeliveryJob({ database, assignment, secrets, transport }: DeliveryOptions) {
  async function connectedTarget(tx: SqlExecutor, tenantId: string, target: Target) {
    const raw = await secrets.getWithin(tx, googleSheetsConnectionAddress(tenantId))
    const connection = readGoogleSheetsConnection(raw, transport.binding)
    return connection?.revision === target.connectionRevision && connection.spreadsheetId === target.spreadsheetId ? connection : null
  }

  async function handle(input: unknown, signal: AbortSignal) {
    const job = payload.parse(input)
    signal.throwIfAborted()
    const reserve = await withTenantJobPlacement(database, assignment, job.tenantId, async (tx, authority) => {
      const source = await readSource(tx, job, false)
      if (!source) return false
      const target = await activeMapping(authority, job.tenantId, job.formId, source.publicationId, source.occurredAt, job.mappingRevision)
      if (!target || !await connectedTarget(authority, job.tenantId, target)) return false
      const ids = rowParameters(job, target)
      if (!await readReservation(authority, ids)) await authority.query(`
        INSERT INTO core.google_sheets_row_reservations (tenant_id, form_id, spreadsheet_id, sheet_id, submission_id)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (tenant_id, form_id, spreadsheet_id, sheet_id, submission_id) DO NOTHING
      `, ids)
      return true
    })
    if (!reserve) return

    const retry = await withTenantJobPlacement(database, assignment, job.tenantId, async (tx, authority) => {
      const source = await readSource(tx, job, true)
      if (!source) return false
      const target = await activeMapping(authority, job.tenantId, job.formId, source.publicationId, source.occurredAt, job.mappingRevision, true)
      if (!target) return false
      const metadataId = await readReservation(authority, rowParameters(job, target))
      if (metadataId === undefined) throw new WfError('db.google_sheets_reservation_missing', 'The spreadsheet row reservation was not found')
      const address = googleSheetsConnectionAddress(job.tenantId)
      await authority.query('SELECT name FROM core.secrets WHERE tenant_id = $1 AND owner = $2 AND name = $3 FOR UPDATE',
        [address.tenantId, address.owner, address.name])
      const connection = await connectedTarget(authority, job.tenantId, target)
      if (!connection) return false
      const cells = project(source, target)
      const active = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
      try {
        active.throwIfAborted()
        const grant = await transport.refresh(connection.refreshToken, active)
        if (grant.refreshToken !== connection.refreshToken) {
          await secrets.putWithin(authority, address, JSON.stringify({ ...connection, refreshToken: grant.refreshToken }))
        }
        await transport.write({ spreadsheetId: target.spreadsheetId, sheetId: target.sheetId, metadataId, submissionId: job.submissionId,
          accessToken: grant.accessToken, cells }, active)
        return false
      } catch (error) {
        if (!transport.permanentlyRejected(error)) return true
        await auditDeliveryFailure(authority, job, 'provider_rejected')
        return false
      }
    })
    signal.throwIfAborted()
    if (retry) throw new WfError('plugin.unavailable', 'Google Sheets delivery could not finish')
  }

  async function markExhausted(input: unknown) {
    const job = payload.parse(input)
    await withTenantJobPlacement(database, assignment, job.tenantId, async (tx, authority) => {
      const source = await readSource(tx, job, true)
      if (!source) return
      const target = await activeMapping(authority, job.tenantId, job.formId, source.publicationId, source.occurredAt, job.mappingRevision, true)
      if (target && await connectedTarget(authority, job.tenantId, target)) await auditDeliveryFailure(authority, job, 'retry_exhausted')
    })
  }

  return { handle, markExhausted }
}

export function startGoogleSheetsDeliveryWorker(queue: WorkerJobQueue, job: ReturnType<typeof createGoogleSheetsDeliveryJob>,
  report: (stage: 'write' | 'fail') => void) {
  return startArchiveJobWorker(queue, { write: queueName, failed: failedQueue }, job, report)
}
