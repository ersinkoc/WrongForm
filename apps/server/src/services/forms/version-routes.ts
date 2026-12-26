import { v } from '@oxog/vld'
import { diff, formVersionDiffSchema } from '@wrongform/builder-core'
import { migrateSchema, WfError } from '@wrongform/kernel'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formVersionDetailSchema, formVersionSummary, formVersionsSchema } from '../../api/schemas/form-publication.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { withFormReadScope } from './form-access.js'
import { loadForm } from './form-records.js'

const route = '/api/v1/forms/{id}/versions'
const formId: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const versionId = formVersionDetailSchema.shape.id
const cursorVersion = v.string().regex(/^[1-9][0-9]{0,9}$/u).refine(value => Number(value) <= 2_147_483_647, 'Invalid version')
const noStore = { 'Cache-Control': 'no-store' }
const summaryColumns = `
  v.id, v.form_id AS "formId", v.version, v.draft_rev::text AS "draftRev", v.notes,
  v.published_by AS "publishedBy", v.published_at AS "publishedAt", COALESCE(f.current_version_id = v.id, false) AS current
`
const versionScope = `
  FROM core.form_versions v
  JOIN core.forms f ON f.tenant_id = v.tenant_id AND f.id = v.form_id AND f.deleted_at IS NULL
  JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
  WHERE v.tenant_id = $1 AND v.form_id = $2 AND f.workspace_id = $3
`
const summaryRow = formVersionSummary.extend({ draftRev: v.string(), publishedAt: v.date() })
const detailRow = formVersionDetailSchema.extend({ draftRev: v.string(), publishedAt: v.date(), schema: v.unknown() })
const diffRow = detailRow.pick({ id: true, version: true, schema: true })

function serializeRecord<Row extends { readonly draftRev: string; readonly publishedAt: Date }>(row: Row) {
  return { ...row, draftRev: Number(row.draftRev), publishedAt: row.publishedAt.toISOString() }
}

function storedSchema(raw: unknown) {
  const migrated = migrateSchema(raw)
  if (!migrated.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  return migrated.data
}

export function createFormVersionRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events'>,
  reader?: Pick<TenantContentReader, 'read'>): readonly HttpRoute[] {
  const read = withFormReadScope(kernel, reader)
  return [{
    path: route, method: 'get', operationId: 'listFormVersions', summary: 'List published versions of a readable form',
    authentication: 'required', parameters: [formId, ...paging],
    responses: { 200: { description: 'Published version summaries', schema: formVersionsSchema } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const collection = `form-versions/${id}`
      const { limit, after } = pagination(request, collection, cursorVersion)
      const versions = await read(async (tx, scope, authority) => {
        const form = await loadForm(tx, scope, id, 'forms:read', false, authority)
        return tx.query(`
          SELECT ${summaryColumns} ${versionScope}
            AND ($4::integer IS NULL OR v.version < $4)
          ORDER BY v.version DESC LIMIT $5
        `, [scope.tenantId, id, form.workspaceId, after === null ? null : Number(after), limit + 1])
      })
      const records = versions.map(row => formVersionSummary.parse(serializeRecord(summaryRow.parse(row))))
      return jsonResponse(page(collection, records, limit, row => String(row.version)), 200, noStore)
    },
  }, {
    path: `${route}/{versionId}`, method: 'get', operationId: 'getFormVersion', summary: 'Read an immutable published version',
    authentication: 'required', parameters: [formId, { in: 'path', name: 'versionId', required: true, schema: versionId }],
    responses: { 200: { description: 'Published version and its schema', schema: formVersionDetailSchema } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const version = versionId.parse(params.versionId)
      const stored = await read(async (tx, scope, authority) => {
        const form = await loadForm(tx, scope, id, 'forms:read', false, authority)
        const [row] = await tx.query(`
          SELECT ${summaryColumns}, v.schema, v.schema_hash AS "schemaHash", v.plugin_lock AS "pluginLock"
          ${versionScope} AND v.id = $4
        `, [scope.tenantId, id, form.workspaceId, version])
        if (!row) throw new WfError('form_versions.not_found', 'The published version was not found')
        return detailRow.parse(row)
      })
      return jsonResponse(formVersionDetailSchema.parse({ ...serializeRecord(stored), schema: storedSchema(stored.schema) }), 200, noStore)
    },
  }, {
    path: `${route}/{before}/diff/{after}`, method: 'get', operationId: 'compareFormVersions', summary: 'Compare two published versions of a readable form',
    authentication: 'required', parameters: [
      formId, { in: 'path', name: 'before', required: true, schema: versionId },
      { in: 'path', name: 'after', required: true, schema: versionId },
    ],
    responses: { 200: { description: 'Field, page and settings changes', schema: formVersionDiffSchema } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const beforeId = versionId.parse(params.before)
      const afterId = versionId.parse(params.after)
      const rows = await read(async (tx, scope, authority) => {
        const form = await loadForm(tx, scope, id, 'forms:read', false, authority)
        return tx.query(`
          SELECT v.id, v.version, v.schema ${versionScope} AND v.id = ANY($4::text[])
        `, [scope.tenantId, id, form.workspaceId, [beforeId, afterId]])
      })
      const snapshots = rows.map(row => diffRow.parse(row))
      const before = snapshots.find(snapshot => snapshot.id === beforeId)
      const after = snapshots.find(snapshot => snapshot.id === afterId)
      if (!before || !after) throw new WfError('form_versions.not_found', 'The published version was not found')
      const previous = storedSchema(before.schema)
      const next = before === after ? previous : storedSchema(after.schema)
      return jsonResponse(formVersionDiffSchema.parse({
        before: before.version, after: after.version, changes: diff(previous, next),
      }), 200, noStore)
    },
  }]
}
