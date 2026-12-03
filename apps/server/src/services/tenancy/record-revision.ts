import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlRow } from '@wrongform/kernel'
import type { HttpParameter } from '../../http/route.js'

const etagSchema = v.string().regex(/^"[0-9a-f]{64}"$/u)
const revisionSchema = v.string().regex(/^[1-9][0-9]{0,18}$/u)
export const ifMatch = { in: 'header', name: 'If-Match', required: true, schema: etagSchema } as const satisfies HttpParameter
export const etagHeader = { ETag: etagSchema }
export const revisionColumn = 'revision::text AS revision'

export function recordTag(parts: readonly unknown[]): string {
  return `"${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}"`
}

export function versioned<Body extends { readonly id: string }>(
  kind: 'plan' | 'tenant' | 'role' | 'workspace' | 'workspace_grant' | 'member' | 'webhook' | 'theme' | 'domain' | 'dataset', row: SqlRow | undefined, read: (value: unknown) => Body,
  includeRepresentation = false,
) {
  if (!row) throw new WfError(`${kind}.not_found`, 'The requested resource was not found')
  const { revision, ...record } = row
  const body = read(record)
  const version = revisionSchema.parse(revision)
  return { body, etag: recordTag(includeRepresentation ? [kind, body.id, version, body] : [kind, body.id, version]) }
}

export function checkRevision(request: Request, etag: string) {
  if (request.headers.get('if-match') !== etag) throw new WfError('conflict.stale', 'The resource has changed since it was read')
}
