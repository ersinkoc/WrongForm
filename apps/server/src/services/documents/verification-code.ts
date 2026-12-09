import { randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const documentVerificationCode = v.string().regex(/^[0-9A-HJKMNP-TV-Z]{10}$/u)

function createDocumentVerificationCode(): string {
  return Array.from(randomBytes(10), byte => alphabet.charAt(byte & 31)).join('')
}

export async function claimDocumentVerificationCode(authority: SqlExecutor, tenantId: string, documentId: string, code: string): Promise<boolean> {
  const values = [tenantId, documentId, code]
  const [reserved] = await authority.query(`
    INSERT INTO core.document_verification_locations (tenant_id, document_id, verify_code)
    VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING verify_code
  `, values)
  if (reserved) return true
  const [existing] = await authority.query(`SELECT verify_code FROM core.document_verification_locations
    WHERE tenant_id = $1 AND document_id = $2 AND verify_code = $3`, values)
  return existing !== undefined
}

export async function reserveDocumentVerificationCode(authority: SqlExecutor, tenantId: string, documentId: string): Promise<string> {
  const readReserved = async () => {
    const [existing] = await authority.query(`SELECT verify_code FROM core.document_verification_locations
      WHERE tenant_id = $1 AND document_id = $2`, [tenantId, documentId])
    return existing ? documentVerificationCode.parse(existing.verify_code) : undefined
  }
  const existing = await readReserved()
  if (existing) return existing
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = createDocumentVerificationCode()
    if (await claimDocumentVerificationCode(authority, tenantId, documentId, code)) return code
    const concurrent = await readReserved()
    if (concurrent) return concurrent
  }
  throw new WfError('document.verify_code_unavailable', 'Could not reserve a document verification code')
}
