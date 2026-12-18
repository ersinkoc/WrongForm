import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { appendAudit, can, migrateSchema, nodeIdSchema, opaqueTokenSchema, textSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { requireFormPermission, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

const path = '/api/v1/forms/{id}/google-sheets'
const form = { in: 'path', name: 'id', required: true, schema: formIdSchema } as const
const sheetId = v.number().int().min(0).max(2_147_483_647)
const publicationId = v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u)
const spreadsheetId = v.string().regex(/^[A-Za-z0-9_-]{1,128}$/u)
const fieldIds = v.array(nodeIdSchema).min(1).max(18_277)
  .refine(ids => new Set(ids).size === ids.length, 'Choose each form field once.')
const mapping = v.strictObject({ publicationId, spreadsheetId, sheetId, fieldIds, enabled: v.boolean() })
const mappingRow = mapping.extend({ connectionRevision: opaqueTokenSchema, revision: v.string().regex(/^[1-9][0-9]{0,18}$/u) })
const availableField = v.strictObject({ id: nodeIdSchema, key: v.string(), label: textSchema })
const stateSchema = v.strictObject({
  publicationId: publicationId.nullable(), spreadsheetId: spreadsheetId.nullable(),
  fields: v.array(availableField), mapping: mapping.nullable(), active: v.boolean(),
})
const update = v.union([
  v.strictObject({ enabled: v.literal(false) }),
  v.strictObject({ enabled: v.literal(true), sheetId, fieldIds }),
])
const columns = `publication_id AS "publicationId", spreadsheet_id AS "spreadsheetId", connection_revision AS "connectionRevision",
  sheet_id AS "sheetId", field_ids AS "fieldIds", enabled, revision::text AS revision`

interface MappingTarget {
  readonly spreadsheetId: string
  readonly revision: string
}

function enabledTarget({ target, publicationId }: { target: MappingTarget | null; publicationId: string | null }) {
  if (!target || !publicationId) throw new WfError('conflict.google_sheets_target', 'A connected spreadsheet and a published form are required')
  return { target, publicationId }
}

interface GoogleSheetsMappingOptions {
  readonly kernel: TenantManagementKernel
  readonly content?: Pick<TenantContentRouter, 'write'>
  readonly readTarget: (event: HttpRequest, tx: SqlExecutor, tenantId: string) => Promise<MappingTarget | null>
  readonly inspectTarget: (event: HttpRequest, revision: string) => Promise<{
    readonly spreadsheetId: string
    readonly tabs: readonly { readonly sheetId: number; readonly columnCount: number }[]
  }>
}

export function googleSheetsFields({ nodes, pages, settings }: FormSchema) {
  return [...nodesInScope(nodes, pages.flatMap(page => page.children))].flatMap(node => {
    if (node.kind !== 'field' || node.sensitive) return []
    return [{ id: node.id, key: node.key, label: node.label ?? { [settings.defaultLocale]: node.key } }]
  })
}

async function publicationFields(tx: SqlExecutor, tenantId: string, formId: string, versionId: string | null) {
  if (!versionId) return []
  const [record] = await tx.query('SELECT schema FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND id = $3', [tenantId, formId, versionId])
  const schema = migrateSchema(record?.schema)
  if (!schema.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  return googleSheetsFields(schema.data)
}

function response(formId: string, current: { publicationId: string | null; target: MappingTarget | null; fields: v.infer<typeof availableField>[] },
  state: v.infer<typeof mappingRow> | null) {
  const etag = recordTag(['google-sheets-mapping', formId, current.publicationId, current.target, state?.revision ?? null])
  const body = stateSchema.parse({
    publicationId: current.publicationId, spreadsheetId: current.target?.spreadsheetId ?? null, fields: current.fields,
    mapping: state && mapping.parse({
      publicationId: state.publicationId, spreadsheetId: state.spreadsheetId, sheetId: state.sheetId, fieldIds: state.fieldIds, enabled: state.enabled,
    }),
    active: state?.enabled === true && state.publicationId === current.publicationId &&
      state.connectionRevision === current.target?.revision && state.spreadsheetId === current.target?.spreadsheetId,
  })
  return { etag, body }
}

function mappingResponse(result: ReturnType<typeof response>) {
  return jsonResponse(result.body, 200, { 'Cache-Control': 'no-store', ETag: result.etag })
}

export function googleSheetsMappingRoutes({ kernel, content, readTarget, inspectTarget }: GoogleSheetsMappingOptions): HttpRoute[] {
  const withScope = withFormScope(kernel, content)
  async function load(event: HttpRequest, tx: SqlExecutor, scope: FormScope, authority: SqlExecutor, formId: string, lock = false) {
    if (scope.actor.kind !== 'user' || !can(scope.permissions, 'tenant:manage')) {
      throw new WfError('auth.forbidden', 'Google Sheets mappings require an organization manager')
    }
    const ids = [scope.tenantId, formId]
    if (lock) await authority.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`google-sheets-mapping:${scope.tenantId}:${formId}`])
    const selected = await loadForm(tx, scope, formId, 'submissions:read', lock, authority)
    if (tx === authority) requireFormPermission(scope, 'submissions:export', selected.workspaceId)
    else await requireFormWorkspace(authority, scope, 'submissions:export', selected.workspaceId, lock)
    const target = await readTarget(event, authority, scope.tenantId)
    const fields = await publicationFields(tx, scope.tenantId, formId, selected.currentVersionId)
    const [row] = await authority.query(`SELECT ${columns} FROM core.google_sheets_form_mappings WHERE tenant_id = $1 AND form_id = $2`, ids)
    const stored = row ? mappingRow.parse(row) : null
    return { current: { publicationId: selected.currentVersionId, target, fields }, stored }
  }

  return [{
    method: 'get', path, authentication: 'required', operationId: 'getFormGoogleSheetsMapping',
    summary: 'Read the form’s Google Sheets mapping and available fields', parameters: [form],
    responses: { 200: { description: 'Mapping and current publication', schema: stateSchema, headers: etagHeader } },
    handler(event) {
      const id = formIdSchema.parse(event.params.id)
      return withScope(async (tx, scope, authority) => {
        const { current, stored } = await load(event, tx, scope, authority, id)
        return mappingResponse(response(id, current, stored))
      })
    },
  }, jsonBodyRoute({
    method: 'put', path, authentication: 'required', operationId: 'saveFormGoogleSheetsMapping',
    summary: 'Verify and save or pause the form’s Google Sheets mapping', parameters: [form, ifMatch], body: update,
    maxBodyBytes: 620_000,
    responses: { 200: { description: 'Saved mapping and current publication', schema: stateSchema, headers: etagHeader } },
  }, async (event, patch) => {
    const id = formIdSchema.parse(event.params.id)
    if (patch.enabled) {
      const target = await withScope(async (tx, scope, authority) => {
        const { current, stored } = await load(event, tx, scope, authority, id)
        checkRevision(event.request, response(id, current, stored).etag)
        const { target } = enabledTarget(current)
        const available = new Set<string>(current.fields.map(field => field.id))
        if (patch.fieldIds.some((fieldId: string) => !available.has(fieldId))) {
          throw new WfError('validation.google_sheets_fields', 'Choose fields from the current publication')
        }
        return target
      })
      const file = await inspectTarget(event, target.revision)
      const tab = file.tabs.find(candidate => candidate.sheetId === patch.sheetId)
      if (file.spreadsheetId !== target.spreadsheetId || !tab || tab.columnCount < 1 + patch.fieldIds.length) {
        throw new WfError('validation.google_sheets_tab', 'Choose a spreadsheet tab with enough columns')
      }
    }

    return withScope(async (tx, scope, authority) => {
      const { current, stored } = await load(event, tx, scope, authority, id, true)
      checkRevision(event.request, response(id, current, stored).etag)
      if (!patch.enabled && !stored?.enabled) return mappingResponse(response(id, current, stored))
      const enabled = patch.enabled && { ...enabledTarget(current), sheetId: patch.sheetId, fieldIds: patch.fieldIds }
      if (enabled && stored?.enabled && stored.publicationId === enabled.publicationId &&
          stored.spreadsheetId === enabled.target.spreadsheetId && stored.connectionRevision === enabled.target.revision &&
          stored.sheetId === enabled.sheetId && stored.fieldIds.length === enabled.fieldIds.length &&
          stored.fieldIds.every((id, index) => id === enabled.fieldIds[index])) {
        return mappingResponse(response(id, current, stored))
      }
      const [row] = enabled ? await authority.query(`
        INSERT INTO core.google_sheets_form_mappings AS m (tenant_id, form_id, publication_id, spreadsheet_id,
          connection_revision, sheet_id, field_ids, enabled)
        VALUES ($1, $2, $3, $4, $5, $6, $7::text[], true)
        ON CONFLICT (tenant_id, form_id) DO UPDATE SET publication_id = EXCLUDED.publication_id,
          spreadsheet_id = EXCLUDED.spreadsheet_id, connection_revision = EXCLUDED.connection_revision,
          sheet_id = EXCLUDED.sheet_id, field_ids = EXCLUDED.field_ids, enabled = true,
          activated_at = statement_timestamp(), revision = m.revision + 1
        RETURNING ${columns}
      `, [scope.tenantId, id, enabled.publicationId, enabled.target.spreadsheetId, enabled.target.revision, enabled.sheetId, enabled.fieldIds])
        : await authority.query(`
          UPDATE core.google_sheets_form_mappings SET enabled = false, revision = revision + 1
          WHERE tenant_id = $1 AND form_id = $2 RETURNING ${columns}
        `, [scope.tenantId, id])
      await appendAudit(authority, {
        tenantId: scope.tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'integration.google_sheets_mapping_changed',
        subject: { type: 'form', id }, data: { enabled: patch.enabled }, occurredAt: scope.now.toISOString(),
      })
      return mappingResponse(response(id, current, mappingRow.parse(row)))
    })
  })]
}
