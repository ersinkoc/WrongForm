import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, ExportColumn, ExportFile, ExportRow, SecretStore, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { verifyAttachment } from '../exports/attachments.js'
import { resolveExportFormat } from '../exports/render-output.js'
import { stageExport } from '../exports/staging.js'
import { storeCanonicalFile } from '../files/canonical-file.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { createPrivacySubmissionReader } from './matching.js'
import type { PrivacySubmissionMatch } from './matching.js'

const archiveBatchSize = 16
const fileBatchSize = 100
const columns: readonly ExportColumn[] = [
  { key: 'id', label: { en: 'Response ID' } }, { key: 'formId', label: { en: 'Form ID' } },
  { key: 'versionId', label: { en: 'Publication ID' } }, { key: 'number', label: { en: 'Response number' } },
  { key: 'createdAt', label: { en: 'Received at' } }, { key: 'values', label: { en: 'Answers' } },
]
const response = v.strictObject({ id: submissionIdSchema, formId: formIdSchema, versionId: v.string(),
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER), createdAt: v.date(), values: v.record(v.json<ExportRow[string]>()),
})
const attachment = v.strictObject({ id: respondentFileIdSchema, name: v.string(), adapter: v.string(), storageKey: v.string(),
  size: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
type Pages = () => AsyncIterable<readonly PrivacySubmissionMatch[]>

async function* responseRows(tx: SqlExecutor, tenantId: string, pages: Pages, signal: AbortSignal): AsyncGenerator<ExportRow> {
  for await (const page of pages()) {
    const rows = await tx.query(`
      SELECT s.id, s.form_id AS "formId", s.form_version_id AS "versionId", s.number::float8 AS number,
        s.created_at AS "createdAt", s."values"
      FROM unnest($2::text[]) WITH ORDINALITY AS selected(id, position)
      JOIN core.submissions s ON s.tenant_id = $1 AND s.id = selected.id AND s.anonymized_at IS NULL ORDER BY selected.position
    `, [tenantId, page.map(item => item.id)])
    for (const row of rows) {
      signal.throwIfAborted()
      const { createdAt, ...record } = response.parse(row)
      yield { ...record, createdAt: createdAt.toISOString() }
    }
  }
}

async function* responseFiles(tx: SqlExecutor, tenantId: string, pages: Pages, storage: UploadStorageSelection, signal: AbortSignal): AsyncGenerator<ExportFile> {
  for await (const page of pages()) {
    const ids = page.map(item => item.id)
    let after: string | null = null
    for (;;) {
      signal.throwIfAborted()
      const rows = await tx.query(`
        SELECT id, name, adapter, storage_key AS "storageKey", size::float8 AS size, sha256 FROM core.files
        WHERE tenant_id = $1 AND owner_type = 'submission' AND owner_id = ANY($2::text[])
          AND status = 'clean' AND sha256 IS NOT NULL AND (expires_at IS NULL OR expires_at > transaction_timestamp())
          AND ($3::text IS NULL OR id > $3) ORDER BY id LIMIT $4
      `, [tenantId, ids, after, fileBatchSize])
      for (const raw of rows) {
        signal.throwIfAborted()
        const file = attachment.parse(raw)
        const driver = uploadStorageFor(storage, file.adapter)?.driver
        if (!driver) throw new WfError('plugin.unavailable', 'Private attachment storage is unavailable')
        const body = await driver.get(file.storageKey)
        after = file.id
        yield { filename: file.id + '-' + file.name, body: verifyAttachment(body, file, signal) }
      }
      if (rows.length < fileBatchSize) break
    }
  }
}

interface PrivacyArchiveInput {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly kernel: Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
  readonly masterKey: Uint8Array
  readonly secrets: Pick<SecretStore, 'getWithin'>
  readonly storage: UploadStorageSelection
  readonly tenantId: string
  readonly requestId: string
  readonly signal: AbortSignal
}

interface PrivacyArchive {
  readonly body: ReadableStream<Uint8Array>
  readonly size: number
  readonly rowCount: number
  readonly mime: string
}

export function stagePrivacyArchive<Result>({ database, kernel, masterKey, secrets, storage, tenantId, requestId, signal }: PrivacyArchiveInput,
  consume: (archive: PrivacyArchive) => Promise<Result>) {
  const read = createPrivacySubmissionReader(database, secrets, masterKey)
  return stageExport(signal, out => read(tenantId, requestId, async ({ tx, kind, pages }) => {
    if (kind !== 'export') throw new WfError('validation.gdpr_kind', 'The personal data request does not request an export')
    const installations = await effectivePluginInstallations(tx, tenantId)
    const format = resolveExportFormat(kernel, installations, 'zip')
    let rowCount = 0
    async function* rows() {
      for await (const response of responseRows(tx, tenantId, pages, signal)) {
        rowCount++
        yield response
      }
    }
    await format.write({ columns, rows: rows(), files: responseFiles(tx, tenantId, pages, storage, signal),
      options: { tableFormat: 'json' } }, out)
    return { rowCount, mime: format.mime }
  }, { batchSize: archiveBatchSize, signal }), ({ body, size, result }) => consume({ body, size, ...result }))
}

export async function storePrivacyArchive(storage: UploadStorageSelection, storageKey: string,
  { body, size, mime, rowCount }: PrivacyArchive, signal: AbortSignal) {
  const sha256 = await storeCanonicalFile(storage.driver, { storageKey, size, mime }, body)
  if ((await storage.driver.head(storageKey))?.size !== size) throw new Error('The complete privacy package is unavailable in private storage')
  signal.throwIfAborted()
  return { rowCount, mime, size, sha256 }
}

export function renderPrivacyExport(input: PrivacyArchiveInput & { readonly storageKey: string }) {
  return stagePrivacyArchive(input, archive => storePrivacyArchive(input.storage, input.storageKey, archive, input.signal))
}
