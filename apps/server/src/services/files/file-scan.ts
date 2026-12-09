import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { newId } from '@wrongform/kernel'
import type { ClamAvScan, EventConsumers, SqlExecutor } from '@wrongform/kernel'
import { fileContentKeyVersion } from './protected-file-content.js'
import type { ProtectedFileContent } from './protected-file-content.js'
import { respondentFileIdSchema } from './tus-protocol.js'
import { uploadStorageFor, type UploadStorageSelection } from './upload-records.js'

type FileScan = (body: ReadableStream<Uint8Array>) => ReturnType<ClamAvScan>

const scanSource = v.strictObject({
  adapter: v.string(), storageKey: v.string(), contentKeyVersion: fileContentKeyVersion, size: v.number().int().nonnegative(), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
const scanResult = v.strictObject({
  clean: v.boolean(), signature: v.string().min(1).max(256).exactOptional(),
})
const fileOwner = v.strictObject({ ownerType: v.string(), ownerId: v.string(), mime: v.string(), size: v.number().int().nonnegative() })

async function scanVerifiedFile(stream: ReadableStream<Uint8Array>, file: v.infer<typeof scanSource>, scan: FileScan) {
  const digest = createHash('sha256')
  let size = 0
  let complete = false
  const checked = stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(part, controller) {
      size += part.byteLength
      if (size > file.size) throw new Error('Stored file did not match its verified content')
      digest.update(part)
      controller.enqueue(part)
    },
    flush() {
      complete = true
    },
  }))
  try {
    const result = scanResult.parse(await scan(checked))
    if (!complete || size !== file.size || digest.digest('hex') !== file.sha256) {
      throw new Error('Stored file did not match its verified content')
    }
    return result
  } finally {
    if (!complete) void checked.cancel().catch(() => {})
  }
}

async function retirePreviousCapture(tx: SqlExecutor, tenantId: string, id: string): Promise<void> {
  await tx.query(`
    UPDATE core.files previous SET status = 'deleted'
    FROM core.uploads replacement
    JOIN core.uploads previous_upload ON previous_upload.tenant_id = replacement.tenant_id
      AND previous_upload.file_id = replacement.metadata->>'replaceFileId'
      AND previous_upload.owner_session_id = replacement.owner_session_id
      AND previous_upload.metadata->'path' = replacement.metadata->'path'
    WHERE replacement.tenant_id = $1 AND replacement.file_id = $2
      AND previous.tenant_id = $1 AND previous.id = previous_upload.file_id
      AND previous.owner_type = 'respondent_session' AND previous.owner_id = replacement.owner_session_id
      AND previous.respondent_session_id = replacement.owner_session_id AND previous.status IN ('clean','quarantined')
  `, [tenantId, id])
}

export function registerFileScan({ consumers, storage, scan, protection }: {
  readonly consumers: EventConsumers
  readonly storage?: UploadStorageSelection
  readonly scan?: FileScan
  readonly protection?: ProtectedFileContent
}): void {
  consumers.registerCore('file.scan_requested', 'scan-file', async (event, { transaction, auditTransaction, signal, now }) => {
    const { tenantId, subject } = event
    if (tenantId === null || subject.type !== 'file') return
    const id = respondentFileIdSchema.parse(subject.id)
    const [row] = await transaction.query(`
      SELECT adapter, storage_key AS "storageKey", size::float8 AS size, sha256, content_key_version AS "contentKeyVersion" FROM core.files
      WHERE tenant_id = $1 AND id = $2 AND status = 'quarantined' AND scan->>'state' = 'pending'
    `, [tenantId, id])
    if (!row) return
    if (!scan || !storage) throw new Error('Private file scanning is unavailable')
    const file = scanSource.parse(row)
    const driver = uploadStorageFor(storage, file.adapter)?.driver
    if (!driver) throw new Error('The file storage is unavailable for scanning')
    signal.throwIfAborted()
    if (file.contentKeyVersion !== null && !protection) throw new Error('Private attachment encryption is unavailable')
    const body = protection ? await protection.open(auditTransaction ?? transaction, driver, tenantId, { ...file, fileId: id }) : await driver.get(file.storageKey)
    const result = await scanVerifiedFile(body, file, scan)
    signal.throwIfAborted()
    const status = result.clean ? 'clean' : 'rejected'
    const record = { state: status, checkedAt: now.toISOString(), ...(!result.clean && result.signature && { signature: result.signature }) }
    const [saved] = await transaction.query(`
      UPDATE core.files SET status = $7, scan = $8::jsonb
      WHERE tenant_id = $1 AND id = $2 AND status = 'quarantined' AND scan->>'state' = 'pending'
        AND adapter = $3 AND storage_key = $4 AND size = $5 AND sha256 = $6
      RETURNING owner_type AS "ownerType", owner_id AS "ownerId", mime, size::float8 AS size
    `, [tenantId, id, file.adapter, file.storageKey, file.size, file.sha256, status, record])
    if (!saved) return
    const owner = fileOwner.parse(saved)
    if (result.clean) await retirePreviousCapture(transaction, tenantId, id)
    else if (owner.ownerType === 'submission') {
      await transaction.query(`
        INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data, created_at)
        SELECT $3, tenant_id, id, 'file_rejected', '{"type":"system","id":null}', $4::jsonb, $5
        FROM core.submissions WHERE tenant_id = $1 AND id = $2
      `, [tenantId, owner.ownerId, newId('evt'), { fileId: id }, now])
    }
    await transaction.emit(result.clean ? 'file.accepted' : 'file.rejected', owner, { subject })
  })
}
