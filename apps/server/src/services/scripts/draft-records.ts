import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { appendAudit, WfError } from '@wrongform/kernel'
import type { SqlExecutor, SqlRow } from '@wrongform/kernel'
import { scriptSummary, scriptVersion, scriptVersionSummary } from '../../api/schemas/tenant-scripts.js'
import { recordTag } from '../tenancy/record-revision.js'
import type { ManagementScope } from '../tenancy/tenant-management.js'

export const scriptColumns = `s.id, s.kind, s.name, s.status, s.active_version AS "activeVersion", s.created_at AS "createdAt", s.updated_at AS "updatedAt",
  (SELECT max(v.version) FROM core.tenant_script_versions v WHERE v.tenant_id = s.tenant_id AND v.script_id = s.id) AS "latestVersion"`
export const versionColumns = 'version, source_hash AS "sourceHash", created_at AS "createdAt"'
const headRevision = v.string().regex(/^[1-9][0-9]{0,18}$/u)
const toIso = (value: unknown) => v.date().parse(value).toISOString()

export function readScript({ createdAt, updatedAt, ...fields }: SqlRow) {
  return scriptSummary.parse({ ...fields, createdAt: toIso(createdAt), updatedAt: toIso(updatedAt) })
}

export function readVersionSummary({ createdAt, ...row }: SqlRow) {
  return scriptVersionSummary.parse({ ...row, createdAt: toIso(createdAt) })
}

export function scriptTag(id: string, revision: string) {
  return recordTag(['tenant-script', id, revision])
}

export async function loadScript(tx: SqlExecutor, tenantId: string, id: string) {
  const [stored] = await tx.query(`
    SELECT ${scriptColumns}, s.revision::text AS revision FROM core.tenant_scripts s WHERE s.tenant_id = $1 AND s.id = $2
  `, [tenantId, id])
  if (!stored) throw new WfError('tenant_script.not_found', 'The organization script was not found')
  const { revision, ...record } = stored
  return { body: readScript(record), etag: scriptTag(id, headRevision.parse(revision)) }
}

export async function loadScriptVersion(tx: SqlExecutor, tenantId: string, id: string, version: number) {
  const [stored] = await tx.query(`
    SELECT ${versionColumns}, source FROM core.tenant_script_versions WHERE tenant_id = $1 AND script_id = $2 AND version = $3
  `, [tenantId, id, version])
  if (!stored) throw new WfError('tenant_script_version.not_found', 'The organization script version was not found')
  return scriptVersion.parse({ ...stored, createdAt: toIso(stored.createdAt) })
}

export async function insertScriptVersion(tx: SqlExecutor, { tenantId, actor }: ManagementScope, id: string,
  kind: v.infer<typeof scriptSummary>['kind'], version: number, source: string, authority = tx) {
  await tx.query(`
    INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
    VALUES ($1,$2,$3,$4,$5,$6)
  `, [tenantId, id, version, source, createHash('sha256').update(source).digest('hex'), actor.id])
  await appendAudit(authority, {
    tenantId, actor: { type: actor.kind, id: actor.id }, action: version === 1 ? 'tenant.script_created' : 'tenant.script_version_created',
    subject: { type: 'tenant_script', id }, data: { kind, version },
  })
}
