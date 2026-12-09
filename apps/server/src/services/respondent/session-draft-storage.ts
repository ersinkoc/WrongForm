import { decryptRespondentDraftValues, encryptRespondentDraftValues, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantResponseKeyStore } from '@wrongform/kernel'
import { v } from '@oxog/vld'
import { respondentDraftSchema } from '../../api/schemas/respondent.js'
import { encodeLinkPrefill } from '../links/link-records.js'
import type { PreparedRespondent } from './session-start.js'

export type DraftKeys = Pick<TenantResponseKeyStore, 'current' | 'forVersion'>

const draftRow = respondentDraftSchema.extend({
  encryptedValues: v.custom<Uint8Array>(value => value instanceof Uint8Array).nullable(),
  keyVersion: v.number().int().positive().nullable(),
})

function draftScope({ link, form, session }: PreparedRespondent) {
  return { tenantId: link.tenantId, formVersionId: form.versionId, sessionId: session.id }
}

export async function saveRespondentDraft(tx: SqlExecutor, respondent: PreparedRespondent, values: Readonly<Record<string, unknown>>,
  pageId: string | null, keys?: DraftKeys, keyAuthority = tx) {
  const scope = draftScope(respondent)
  let encoded = encodeLinkPrefill(values)
  let ciphertext: Uint8Array | null = null
  let keyVersion: number | null = null
  if (Object.values(respondent.form.schema.nodes).some(node => node.kind === 'field' && node.sensitive)) {
    if (!keys) throw new WfError('encryption.key_unavailable', 'The draft encryption key is unavailable')
    const { key, version } = await keys.current(keyAuthority, scope.tenantId, tx === keyAuthority ? undefined : { create: false })
    try { ciphertext = encryptRespondentDraftValues(key, { ...scope, version }, values) }
    finally { key.fill(0) }
    keyVersion = version
    encoded = '{}'
  }
  await tx.query(`
    INSERT INTO core.respondent_drafts AS draft (session_id, tenant_id, values, current_page_id, updated_at, expires_at, encrypted_values, key_version)
    VALUES ($1,$2,$3::text::jsonb,$4,clock_timestamp(),$5,$6::bytea,$7)
    ON CONFLICT (session_id) DO UPDATE SET values = EXCLUDED.values, current_page_id = EXCLUDED.current_page_id,
      updated_at = EXCLUDED.updated_at, expires_at = EXCLUDED.expires_at, encrypted_values = EXCLUDED.encrypted_values,
      key_version = EXCLUDED.key_version
    WHERE draft.tenant_id = EXCLUDED.tenant_id
  `, [scope.sessionId, scope.tenantId, encoded, pageId, respondent.session.expiresAt, ciphertext, keyVersion])
}

export async function readSavedRespondentDraft(tx: SqlExecutor, respondent: PreparedRespondent, now: Date, keys?: DraftKeys, keyAuthority = tx) {
  const scope = draftScope(respondent)
  const [stored] = await tx.query(`
    SELECT values, current_page_id AS "pageId", encrypted_values AS "encryptedValues", key_version AS "keyVersion"
    FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2 AND expires_at > $3
  `, [scope.tenantId, scope.sessionId, now])
  if (!stored) return
  const { values, pageId, encryptedValues, keyVersion } = draftRow.parse(stored)
  if (encryptedValues === null && keyVersion === null) return { values, pageId }
  if (encryptedValues === null || keyVersion === null || Object.keys(values).length) {
    throw new WfError('encryption.invalid_ciphertext', 'The draft encryption row is incomplete')
  }
  if (!keys) throw new WfError('encryption.key_unavailable', 'The draft encryption key is unavailable')
  const { key } = await keys.forVersion(keyAuthority, scope.tenantId, keyVersion)
  try { return { values: decryptRespondentDraftValues(key, { ...scope, version: keyVersion }, encryptedValues), pageId } }
  finally { key.fill(0) }
}

export async function hasSavedRespondentDraft(tx: SqlExecutor, { link, session }: PreparedRespondent, now: Date) {
  const [draft] = await tx.query(`
    SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2 AND expires_at > $3
  `, [link.tenantId, session.id, now])
  return draft !== undefined
}
