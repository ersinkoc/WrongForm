import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import { accessLinkMetadataSchema, validLinkText } from '../../api/schemas/access-links.js'
import type { createAccessLinkSchema } from '../../api/schemas/access-links.js'
import { slugSchema } from '../../api/schemas/platform-tenancy.js'
import type { FormScope } from '../forms/form-access.js'
import { recordTag } from '../tenancy/record-revision.js'
import { createAccessToken } from './access-link.js'

export const linkColumns = `
  id, form_id AS "formId", kind, slug, status, recipient, prefill, locked_keys AS "lockedKeys",
  opens_at AS "opensAt", closes_at AS "closesAt", max_submissions AS "maxSubmissions", used_count AS "usedCount",
  created_at AS "createdAt", updated_at AS "updatedAt", updated_at::text AS revision`

const linkRow = accessLinkMetadataSchema.extend({
  opensAt: v.date().nullable(), closesAt: v.date().nullable(), createdAt: v.date(), updatedAt: v.date(), revision: v.string(),
})
type LinkMetadata = v.infer<typeof accessLinkMetadataSchema>
type LinkConstraints = Pick<LinkMetadata, 'kind' | 'recipient' | 'usedCount' | 'opensAt' | 'closesAt' | 'maxSubmissions'>

export async function readTenantSlug(sql: SqlExecutor, tenantId: string): Promise<string> {
  const [tenant] = await sql.query('SELECT slug FROM core.tenants WHERE id = $1', [tenantId])
  return slugSchema.parse(tenant?.slug)
}

export function linkAddress(publicUrl: URL, path: string): string {
  return new URL(path, publicUrl).href
}

export function readLink(row: unknown, tenantSlug: string, publicUrl: URL) {
  if (!row) throw new WfError('links.not_found', 'The link was not found')
  const { createdAt, updatedAt, opensAt, closesAt, revision, ...record } = linkRow.parse(row)
  const metadata = {
    ...record, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(),
    opensAt: opensAt?.toISOString() ?? null, closesAt: closesAt?.toISOString() ?? null,
    publicUrl: record.slug === null ? null : linkAddress(publicUrl, '/f/' + tenantSlug + '/' + record.slug),
  }
  return { ...metadata, etag: recordTag(['access-link', revision, metadata]) }
}

export function checkLinkConstraints({ kind, recipient, opensAt, closesAt, maxSubmissions, usedCount }: LinkConstraints): void {
  if ((kind === 'personal') !== (recipient !== null)) throw new WfError('validation.link_recipient', 'A personal link requires its recipient')
  if (kind === 'single_use' && maxSubmissions !== 1) throw new WfError('validation.link_single_use', 'A single-use link accepts one submission')
  if (kind === 'expiring' && closesAt === null) throw new WfError('validation.link_expiry', 'An expiring link requires an end date')
  const start = opensAt === null ? null : Date.parse(opensAt)
  const end = closesAt === null ? null : Date.parse(closesAt)
  if (Number.isNaN(start) || Number.isNaN(end) || (start !== null && end !== null && start >= end)) {
    throw new WfError('validation.link_window', 'The link must open before it closes')
  }
  if (maxSubmissions !== null && usedCount > maxSubmissions) {
    throw new WfError('validation.link_limit', 'The limit cannot be below the number of submitted responses')
  }
}

export function encodeLinkPrefill(prefill: LinkMetadata['prefill']): string {
  return JSON.stringify(prefill, (key, value: unknown) => {
    if (!validLinkText(key) || (typeof value === 'string' && !validLinkText(value))) {
      throw new WfError('validation.link_prefill', 'Prefill values must contain valid text')
    }
    return value
  })
}

export async function insertTokenLink(tx: OutboxTransaction, { tenantId, actor }: FormScope, formId: string, input: v.infer<typeof createAccessLinkSchema>) {
  const { kind, prefill = {}, lockedKeys = [], recipient = null, opensAt = null, closesAt = null } = input
  const maxSubmissions = input.maxSubmissions === undefined ? (kind === 'single_use' ? 1 : null) : input.maxSubmissions
  checkLinkConstraints({ kind, recipient, opensAt, closesAt, maxSubmissions, usedCount: 0 })
  const id = newId('lnk')
  const { token, tokenHash } = createAccessToken()
  await tx.query(`
    INSERT INTO core.access_links
      (id, tenant_id, form_id, kind, token_hash, prefill, locked_keys, recipient, opens_at, closes_at, max_submissions, created_by)
    VALUES ($1,$2,$3,$4,$5,$6::text::jsonb,$7,$8::jsonb,$9,$10,$11,$12)
  `, [id, tenantId, formId, kind, tokenHash, encodeLinkPrefill(prefill), lockedKeys, recipient, opensAt, closesAt, maxSubmissions, actor.id])
  await tx.emit('link.created', { formId, kind }, { subject: { type: 'access_link', id } })
  return { id, token }
}
