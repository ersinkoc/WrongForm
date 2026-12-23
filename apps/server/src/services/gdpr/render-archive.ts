import { v } from '@oxog/vld'
import { appendAudit, formValuesSchema, installationKeys, migrateSchema, TenantResponseKeyStore, WfError } from '@wrongform/kernel'
import type {
  DatabasePools, ExportColumn, ExportFile, ExportRow, InstallationKeySource, SecretStore, SqlExecutor,
  WrongformKernel,
} from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { verifyAttachment } from '../exports/attachments.js'
import { resolveExportFormat } from '../exports/render-output.js'
import { stageExport } from '../exports/staging.js'
import { storeCanonicalFile } from '../files/canonical-file.js'
import { createProtectedFileContent, fileContentKeyVersion } from '../files/protected-file-content.js'
import type { ProtectedFileContent } from '../files/protected-file-content.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { createPrivacySubmissionReader } from './matching.js'
import type { PrivacySubmissionMatch } from './matching.js'
import { createProtectedResponseValues } from '../submissions/protected-values.js'
import type { ManagementScope } from '../tenancy/tenant-management.js'
import { requireProtectedArchiveAccess } from './protected-archive-access.js'

const archiveBatchSize = 16
const fileBatchSize = 100
const columns: readonly ExportColumn[] = [
  { key: 'id', label: { en: 'Response ID' } }, { key: 'formId', label: { en: 'Form ID' } },
  { key: 'versionId', label: { en: 'Publication ID' } }, { key: 'number', label: { en: 'Response number' } },
  { key: 'createdAt', label: { en: 'Received at' } }, { key: 'values', label: { en: 'Answers' } },
]
const response = v.strictObject({ id: submissionIdSchema, formId: formIdSchema, versionId: v.string(),
  number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER), createdAt: v.date(), values: formValuesSchema,
  workspaceId: v.string(), schema: v.unknown(), encryptedValues: v.instanceof(Uint8Array).nullable(), keyVersion: v.number().int().positive().nullable(),
})
const exportedAnswers = v.record(v.json<ExportRow[string]>())
const attachment = v.strictObject({ id: respondentFileIdSchema, ownerId: submissionIdSchema, workspaceId: v.string(),
  contentKeyVersion: fileContentKeyVersion, name: v.string(), adapter: v.string(), storageKey: v.string(),
  size: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
type Pages = () => AsyncIterable<readonly PrivacySubmissionMatch[]>

interface ArchiveAccess {
  readonly authority: SqlExecutor
  readonly scope: ManagementScope | undefined
  readonly protectedWorkspaces: Set<string>
  readonly disclosed: Set<string>
}

async function authorizeDisclosure(access: ArchiveAccess, workspaceId: string, submissionId: string) {
  if (!access.protectedWorkspaces.has(workspaceId)) {
    await requireProtectedArchiveAccess(access.authority, access.scope, [workspaceId])
    access.protectedWorkspaces.add(workspaceId)
  }
  access.disclosed.add(submissionId)
}

async function* responseRows(tx: SqlExecutor, tenantId: string, pages: Pages, signal: AbortSignal,
  protection: Pick<ReturnType<typeof createProtectedResponseValues>, 'open'>, access: ArchiveAccess): AsyncGenerator<ExportRow> {
  for await (const page of pages()) {
    const rows = await tx.query(`
      SELECT s.id, s.form_id AS "formId", s.form_version_id AS "versionId", s.number::float8 AS number,
        s.created_at AS "createdAt", s."values", s.encrypted_values AS "encryptedValues", s.key_version AS "keyVersion",
        f.workspace_id AS "workspaceId", fv.schema
      FROM unnest($2::text[]) WITH ORDINALITY AS selected(id, position)
      JOIN core.submissions s ON s.tenant_id = $1 AND s.id = selected.id AND s.anonymized_at IS NULL
      JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id
      JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
      ORDER BY selected.position
    `, [tenantId, page.map(item => item.id)])
    for (const row of rows) {
      signal.throwIfAborted()
      const { createdAt, workspaceId, schema: storedSchema, encryptedValues, keyVersion, values, ...record } = response.parse(row)
      const schema = migrateSchema(storedSchema)
      if (!schema.success) throw new WfError('gdpr.invalid_publication', 'A stored privacy publication is invalid')
      const encrypted = encryptedValues !== null || keyVersion !== null
      const protectedResponse = encrypted || Object.values(schema.data.nodes).some(node => node.kind === 'field' && node.sensitive)
      if (protectedResponse) await authorizeDisclosure(access, workspaceId, record.id)
      const answers = encrypted ? await protection.open(access.authority, { tenantId, submissionId: record.id }, schema.data, { values, encryptedValues, keyVersion }) : values
      yield { ...record, values: exportedAnswers.parse(answers), createdAt: createdAt.toISOString() }
    }
  }
}

async function* responseFiles(tx: SqlExecutor, tenantId: string, pages: Pages, storage: UploadStorageSelection, signal: AbortSignal,
  protection: Pick<ProtectedFileContent, 'open'>, access: ArchiveAccess): AsyncGenerator<ExportFile> {
  for await (const page of pages()) {
    const ids = page.map(item => item.id)
    let after: string | null = null
    for (;;) {
      signal.throwIfAborted()
      const rows = await tx.query(`
        SELECT f.id, f.name, f.adapter, f.storage_key AS "storageKey", f.size::float8 AS size, f.sha256,
          f.content_key_version AS "contentKeyVersion", f.owner_id AS "ownerId", forms.workspace_id AS "workspaceId"
        FROM core.files f JOIN core.submissions s ON s.tenant_id = f.tenant_id AND s.id = f.owner_id
        JOIN core.forms forms ON forms.tenant_id = s.tenant_id AND forms.id = s.form_id
        WHERE f.tenant_id = $1 AND f.owner_type = 'submission' AND f.owner_id = ANY($2::text[])
          AND f.status = 'clean' AND f.sha256 IS NOT NULL AND (f.expires_at IS NULL OR f.expires_at > transaction_timestamp())
          AND ($3::text IS NULL OR f.id > $3) ORDER BY f.id LIMIT $4
      `, [tenantId, ids, after, fileBatchSize])
      for (const raw of rows) {
        signal.throwIfAborted()
        const file = attachment.parse(raw)
        const driver = uploadStorageFor(storage, file.adapter)?.driver
        if (!driver) throw new WfError('plugin.unavailable', 'Private attachment storage is unavailable')
        if (file.contentKeyVersion !== null) await authorizeDisclosure(access, file.workspaceId, file.ownerId)
        const body = await protection.open(access.authority, driver, tenantId, { ...file, fileId: file.id })
        after = file.id
        yield { filename: file.id + '-' + file.name, body: verifyAttachment(body, file, signal) }
      }
      if (rows.length < fileBatchSize) break
    }
  }
}

interface PrivacyArchiveInput {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly primary?: Pick<DatabasePools, 'withTenant'>
  readonly kernel: Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
  readonly masterKey: InstallationKeySource
  readonly secrets: Pick<SecretStore, 'getWithin'>
  readonly storage: UploadStorageSelection
  readonly tenantId: string
  readonly requestId: string
  readonly scope?: ManagementScope
  readonly signal: AbortSignal
}

interface PrivacyArchive {
  readonly body: ReadableStream<Uint8Array>
  readonly size: number
  readonly rowCount: number
  readonly mime: string
  readonly protectedWorkspaces: readonly string[]
}

export function stagePrivacyArchive<Result>({ database, primary, kernel, masterKey, secrets, storage, tenantId, requestId, scope, signal }: PrivacyArchiveInput,
  consume: (archive: PrivacyArchive) => Promise<Result>) {
  const read = createPrivacySubmissionReader(database, secrets, masterKey, primary)
  const keys = new TenantResponseKeyStore(installationKeys(masterKey).responses)
  const protection = createProtectedResponseValues(keys)
  const fileProtection = createProtectedFileContent(keys)
  const protectedWorkspaces = new Set<string>()
  const disclosed = new Set<string>()
  return stageExport(signal, async out => {
    try {
      return await read(tenantId, requestId, async ({ tx, authority, kind, pages }) => {
        const access = { authority, scope, protectedWorkspaces, disclosed }
        if (kind !== 'export') throw new WfError('validation.gdpr_kind', 'The personal data request does not request an export')
        const installations = await effectivePluginInstallations(authority, tenantId)
        const format = resolveExportFormat(kernel, installations, 'zip')
        let rowCount = 0
        async function* rows() {
          for await (const response of responseRows(tx, tenantId, pages, signal, protection, access)) {
            rowCount++
            yield response
          }
        }
        await format.write({ columns, rows: rows(), files: responseFiles(tx, tenantId, pages, storage, signal, fileProtection, access),
          options: { tableFormat: 'json' } }, out)
        return { rowCount, mime: format.mime, protectedWorkspaces: [...protectedWorkspaces].sort() }
      }, { batchSize: archiveBatchSize, signal })
    } finally {
      if (disclosed.size) await (primary ?? database).withTenant(tenantId, async tx => {
        const ids = [...disclosed]
        for (let offset = 0; offset < ids.length; offset += 200) {
          await appendAudit(tx, { tenantId, actor: { type: scope?.actor.kind ?? 'system', id: scope?.actor.id ?? null },
            action: 'submission.sensitive_read', subject: { type: 'gdpr_request', id: requestId },
            data: { submissionIds: ids.slice(offset, offset + 200) }, occurredAt: new Date().toISOString() })
        }
      })
    }
  }, ({ body, size, result }) => consume({ body, size, ...result }))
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
