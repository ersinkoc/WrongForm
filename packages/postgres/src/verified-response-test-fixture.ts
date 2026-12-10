import { createHmac, hkdfSync } from 'node:crypto'
import { digestOpaqueToken, encryptVerifiedRespondentContact, newId, ResponseKeyRing, TenantResponseKeyStore } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'

export async function protectVerifiedResponseEmail(database: DatabasePools, masterKey: Uint8Array,
  { tenantId, formId, versionId, submissionId, address, existingSessionId }: {
    readonly tenantId: string; readonly formId: string; readonly versionId: string; readonly submissionId: string; readonly address: string; readonly existingSessionId?: string
  }, primary = database) {
  const keys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
  const sessionId = existingSessionId ?? newId('rs')
  const linkId = 'lnk_public_' + formId
  const identityKey = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-identity.v1', 32))
  const digest = createHmac('sha256', identityKey).update(JSON.stringify([tenantId, formId, 'email', address.toLowerCase()])).digest('hex')
  await primary.withTenant(tenantId, async authority => {
    const { key, version } = await keys.current(authority, tenantId)
    async function write(tx: SqlExecutor) {
      let contact: Uint8Array
      try {
        contact = encryptVerifiedRespondentContact(key, { tenantId, sessionId, formVersionId: versionId, channel: 'email', version }, address)
      } finally { key.fill(0) }
      const verified = { email: { keyVersion: version, ciphertext: Buffer.from(contact).toString('base64url') } }
      if (existingSessionId) {
        await tx.query('UPDATE core.respondent_sessions SET verified = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, sessionId, verified])
        return
      }
      await tx.query(`INSERT INTO core.respondent_sessions (id, tenant_id, form_id, form_version_id, link_id, token_hash, now_anchor, verified, locale, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp(),$7,'tr',clock_timestamp() + interval '1 hour')`,
      [sessionId, tenantId, formId, versionId, linkId, digestOpaqueToken(sessionId), verified])
    }
    if (primary === database) await write(authority)
    else await database.withTenant(tenantId, write)
  })
  await database.withPlatform('migrations', tx => tx.query(`UPDATE core.submissions SET respondent_email = NULL, verified_email_hash = $3,
    session_id = $4, link_id = $5 WHERE tenant_id = $1 AND id = $2`, [tenantId, submissionId, digest, sessionId, linkId]))
  return keys
}
