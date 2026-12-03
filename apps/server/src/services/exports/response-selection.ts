import { v } from '@oxog/vld'
import type { Cond, QueryField } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { ExportFile, SqlExecutor, SqlParameter, WrongformKernel } from '@wrongform/kernel'
import { engineFields } from '../builder-catalog/contributions.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { readSubmissionPublication } from '../submissions/query-catalog.js'
import { compileSubmissionQuery, setSubmissionQueryTimeout } from '../submissions/query-compiler.js'
import { submissionQueryFields } from '../submissions/query-fields.js'
import { serializeSubmissionSummary, submissionSummaryColumns, submissionSummaryRow } from '../submissions/submission-record.js'
import { exportAttachments } from './attachments.js'
import { compileExportPublication } from './projection.js'
import { createExportTables } from './repeat.js'
import type { ExportTables } from './repeat.js'

interface SelectionInput {
  readonly tenantId: string
  readonly formId: string
  readonly workspaceId: string
  readonly versionId: string
  readonly latestNumber: number
  readonly locale: string
  readonly ids?: readonly string[]
  readonly query: { readonly filter?: Cond; readonly columns?: readonly QueryField[] }
  readonly repeat?: 'rows' | 'tables'
  readonly attachmentStorage?: UploadStorageSelection
  readonly installations?: Awaited<ReturnType<typeof effectivePluginInstallations>>
  readonly signal?: AbortSignal
  readonly onPage?: (read: number) => void | Promise<void>
}

type SelectionKernel = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
const submissionRow = submissionSummaryRow.extend({ values: v.record(v.string(), v.unknown()) })
const pageSize = 1000
interface PreparedExport extends ExportTables { readonly files?: AsyncIterable<ExportFile> }

export async function prepareExportSelection(tx: SqlExecutor, kernel: SelectionKernel, input: SelectionInput): Promise<PreparedExport> {
  const { tenantId, formId, workspaceId, versionId, latestNumber, locale, ids, query, repeat } = input
  await setSubmissionQueryTimeout(tx)
  const [form] = await tx.query(`
    SELECT f.id FROM core.forms f
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.tenants t ON t.id = f.tenant_id AND t.status = 'active'
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.workspace_id = $3 AND f.deleted_at IS NULL
  `, [tenantId, formId, workspaceId])
  if (!form) throw new WfError('forms.not_found', 'The form was not found')

  const installations = input.installations ?? await effectivePluginInstallations(tx, tenantId)
  const current = await readSubmissionPublication(tx, kernel, tenantId, formId, versionId, installations)
  const publication = compileExportPublication(current.schema, current.fields, locale)
  const allowedFields = new Set([...publication.fields.values()].map(({ node }) => node.key))
  const catalog = new Map([...submissionQueryFields(current.schema, engineFields(current.fields))].filter(([, field]) =>
    field.storage !== 'value' || allowedFields.has(field.key),
  ))
  const initial: readonly SqlParameter[] = [tenantId, formId, latestNumber]
  const compiled = compileSubmissionQuery(query.filter ? { filter: query.filter } : {}, catalog, initial)
  const parameters = [...compiled.parameters]
  const selectedIds = ids === undefined ? '' : `AND s.id = ANY($${parameters.push(ids)}::text[])`
  const nextNumber = '$' + (parameters.length + 1)

  async function* read(onPage?: SelectionInput['onPage']) {
    let last = 0
    let count = 0
    let previous = { id: versionId, publication, schema: current.schema }
    for (;;) {
      input.signal?.throwIfAborted()
      const page = await tx.query(`
        SELECT ${submissionSummaryColumns}, s."values"
        FROM core.submissions s JOIN core.form_versions fv
          ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
        WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.number <= $3
          AND s.number > ${nextNumber} AND s.deleted_at IS NULL ${selectedIds} AND (${compiled.where})
        ORDER BY s.number ASC LIMIT ${pageSize}
      `, [...parameters, last])
      for (const raw of page) {
        const { values, ...summary } = submissionRow.parse(raw)
        last = summary.number
        if (summary.versionId !== previous.id) {
          if (summary.versionId === versionId) previous = { id: versionId, publication, schema: current.schema }
          else {
            const old = await readSubmissionPublication(tx, kernel, tenantId, formId, summary.versionId, installations)
            previous = { id: summary.versionId, publication: compileExportPublication(old.schema, old.fields, locale), schema: old.schema }
          }
        }
        yield { values, summary: serializeSubmissionSummary(summary), publication: previous.publication, schema: previous.schema }
      }
      count += page.length
      if (page.length > 0) await onPage?.(count)
      if (page.length < pageSize) return
    }
  }
  const options = { ...(query.columns && { columns: query.columns }), ...(repeat && { repeat }) }
  const output = createExportTables(publication, read, options, () => read(input.onPage))
  return input.attachmentStorage
    ? { ...output, files: exportAttachments(tx, tenantId, input.attachmentStorage, publication, read(), input.signal) }
    : output
}
