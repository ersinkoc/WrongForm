import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { v } from '@oxog/vld'
import { tenantIdSchema, WfError } from '@wrongform/kernel'

const count = v.string().regex(/^(0|[1-9][0-9]*)$/u)
const sha256 = v.string().regex(/^[0-9a-f]{64}$/u)
const fileId = v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u)

export const backupDumpName = 'database.dump'
export const backupManifestName = 'manifest.jsonl'
export const backupCounts = v.strictObject({ tenants: count, forms: count, submissions: count, files: count, auditEntries: count })
export const backupLedger = v.array(v.strictObject({ owner: v.string().min(1), name: v.string().min(1), checksum: sha256 }))
export const backupObject = v.strictObject({
  id: fileId, tenantId: tenantIdSchema, adapter: v.string(), storageKey: v.string(), size: count,
  sha256: sha256.nullable(), status: v.enum(['uploading', 'quarantined', 'clean', 'rejected']),
})

const headerSchema = v.strictObject({
  kind: v.literal('backup'), version: v.literal(1), kernelVersion: v.string().min(1), postgresVersion: v.string().min(1),
  createdAt: v.iso.datetime({ offset: true }),
  archive: v.strictObject({ name: v.literal(backupDumpName), sha256 }),
  totals: backupCounts, migrations: backupLedger,
})
const objectSchema = backupObject.extend({ kind: v.literal('object') })

export function formatBackupObject({ id, tenantId, adapter, storageKey, size, sha256, status }: v.infer<typeof backupObject>) {
  return JSON.stringify({ kind: 'object', id, tenantId, adapter, storageKey, size, sha256, status }) + '\n'
}

export async function assertBackupFile(path: string) {
  const file = await lstat(path).catch(() => undefined)
  if (!file?.isFile()) throw new WfError('backup.input_unavailable', 'The backup directory must contain regular archive and manifest files')
}

export async function readBackupManifest(path: string) {
  const invalid = new WfError('backup.manifest_invalid', 'The backup manifest is malformed or incomplete')
  const input = createReadStream(path, { encoding: 'utf8' })
  const lines = createInterface({ input, crlfDelay: Infinity })
  const inventory = createHash('sha256')
  let header: v.infer<typeof headerSchema> | undefined
  let objects = 0n
  try {
    for await (const line of lines) {
      const value: unknown = JSON.parse(line)
      if (!header) {
        header = headerSchema.parse(value)
        continue
      }
      inventory.update(formatBackupObject(objectSchema.parse(value)))
      objects += 1n
    }
    if (!header || objects !== BigInt(header.totals.files)) throw invalid
    return { ...header, objectsSha256: inventory.digest('hex') }
  } catch {
    throw invalid
  } finally {
    lines.close()
    input.destroy()
  }
}

export async function hashBackupDump(path: string) {
  const file = await open(path, 'r')
  try {
    const { bytesRead, buffer } = await file.read({ length: 5, position: 0 })
    if (bytesRead !== 5 || buffer.toString('ascii', 0, 5) !== 'PGDMP') {
      throw new WfError('backup.dump_invalid', 'The PostgreSQL dump has an invalid archive header')
    }
    const hash = createHash('sha256')
    for await (const chunk of file.createReadStream({ start: 0, autoClose: false })) hash.update(chunk)
    return hash.digest('hex')
  } finally { await file.close() }
}
