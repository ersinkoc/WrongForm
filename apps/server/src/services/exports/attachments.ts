import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import type { FormSchema } from '@wrongform/builder-core'
import { fileRefSchema, WfError } from '@wrongform/kernel'
import type { ExportFile, SqlExecutor } from '@wrongform/kernel'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { projectedFields } from '../submissions/submission-fields.js'
import { isSubmissionFileField } from '../submissions/submission-files.js'
import type { ExportPublication, ExportSubmission } from './projection.js'

interface FileReference {
  readonly responseId: string
  readonly fileId: string
}

const record = v.strictObject({ adapter: v.string(), storageKey: v.string(), name: v.string(),
  size: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), sha256: v.string().regex(/^[0-9a-f]{64}$/u) })
const fileBatchSize = 1_000

export function verifyAttachment(body: ReadableStream<Uint8Array>, file: Pick<v.infer<typeof record>, 'size' | 'sha256'>, signal?: AbortSignal) {
  const digest = createHash('sha256')
  let length = 0
  function mismatch(): never { throw new Error('Stored export attachment does not match the confirmed file') }
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      signal?.throwIfAborted()
      length += bytes.byteLength
      if (length > file.size) mismatch()
      digest.update(bytes)
      controller.enqueue(bytes)
    },
    flush() { if (length !== file.size || digest.digest('hex') !== file.sha256) mismatch() },
  }))
}

export async function* exportAttachments(tx: SqlExecutor, tenantId: string, storage: UploadStorageSelection, publication: ExportPublication,
  responses: AsyncIterable<ExportSubmission & { readonly schema: FormSchema }>, signal?: AbortSignal): AsyncGenerator<ExportFile> {
  const scopes = [publication.fields, ...Array.from(publication.repeats.values(), repeat => repeat.fields)]
  const admissible = new Map<string, string>()
  for (const fields of scopes) {
    for (const { node } of fields.values()) {
      if (isSubmissionFileField(node.type)) admissible.set(node.id, node.type)
    }
  }
  if (!admissible.size) return
  const pending: FileReference[] = []
  async function* readBatch(batch: readonly FileReference[]): AsyncGenerator<ExportFile> {
    const files = await tx.query(`
      SELECT f.adapter, f.storage_key AS "storageKey", f.name, f.size::float8 AS size, f.sha256
      FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS selected(response_id, file_id, position)
      JOIN core.files f ON f.tenant_id = $1 AND f.owner_type = 'submission' AND f.owner_id = selected.response_id AND f.id = selected.file_id
      WHERE f.status = 'clean' AND f.sha256 IS NOT NULL AND (f.expires_at IS NULL OR f.expires_at > transaction_timestamp())
      ORDER BY selected.position
    `, [tenantId, batch.map(ref => ref.responseId), batch.map(ref => ref.fileId)])
    for (const raw of files) {
      signal?.throwIfAborted()
      const file = record.parse(raw)
      const driver = uploadStorageFor(storage, file.adapter)?.driver
      if (!driver) throw new WfError('plugin.unavailable', 'Private attachment storage is unavailable')
      const body = await driver.get(file.storageKey)
      yield { filename: file.name, body: verifyAttachment(body, file, signal) }
    }
  }
  for await (const response of responses) {
    for (const { node, value } of projectedFields(response.schema, response.values)) {
      if (node.sensitive || admissible.get(node.id) !== node.type) continue
      const values: readonly unknown[] = Array.isArray(value) ? value : [value]
      for (const value of values) {
        const ref = fileRefSchema.safeParse(value)
        if (!ref.success || !respondentFileIdSchema.safeParse(ref.data.fileId).success) continue
        pending.push({ responseId: response.summary.id, fileId: ref.data.fileId })
        if (pending.length === fileBatchSize) {
          yield* readBatch(pending)
          pending.length = 0
        }
      }
    }
  }
  if (pending.length) yield* readBatch(pending)
}
