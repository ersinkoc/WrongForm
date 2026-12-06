import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { documentVerificationCode } from './verification-code.js'

const sha256 = v.string().regex(/^[0-9a-f]{64}$/u)
const status = v.enum(['valid', 'revoked'])
const metadata = v.strictObject({
  tenantName: v.string(),
  formTitle: v.string(),
  submissionNumber: v.number().int().positive(),
  createdAt: v.iso.datetime(),
  sha256,
  status,
})
const metadataRow = metadata.extend({ createdAt: v.date() })
const checkInput = v.strictObject({ sha256 })
const checkResult = v.strictObject({ matches: v.boolean(), status })
const noStore = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }
const verificationPath = '/api/public/v1/verify/{verifyCode}'
const unavailable = { description: 'Unknown verification code or unavailable document' }
const limited = { description: 'Verification rate limit exceeded' }
const parameters = [{ in: 'path', name: 'verifyCode', required: true, schema: v.string() }] as const

function notFound() {
  return new WfError('document.verification.not_found', 'The document verification record was not found')
}

async function readVerification(database: DatabasePools, event: HttpRequest) {
  const code = documentVerificationCode.safeParse(event.params.verifyCode)
  if (event.customDomain || !code.success) throw notFound()
  const [location] = await database.withPlatform('tenancy', sql => sql.query(
    'SELECT tenant_id FROM core.documents WHERE verify_code = $1', [code.data],
  ))
  if (!location) throw notFound()
  const tenantId = v.string().parse(location.tenant_id)
  const [stored] = await database.withTenant(tenantId, sql => sql.query(`
    SELECT t.name AS "tenantName", f.title AS "formTitle", s.number::float8 AS "submissionNumber",
      d.created_at AS "createdAt", d.sha256, CASE WHEN d.revoked_at IS NULL THEN 'valid' ELSE 'revoked' END AS status
    FROM core.documents d
    JOIN core.tenants t ON t.id = d.tenant_id AND t.status = 'active'
    JOIN core.submissions s ON s.tenant_id = d.tenant_id AND s.id = d.submission_id
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    WHERE d.tenant_id = $1 AND d.verify_code = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  `, [tenantId, code.data]))
  if (!stored) throw notFound()
  const row = metadataRow.parse(stored)
  return { ...row, createdAt: row.createdAt.toISOString() }
}

const rateLimit: NonNullable<HttpRoute['rateLimit']> = ({ clientIp }) => ({
  namespace: 'document-verify-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: 600_000,
})

export function createDocumentVerifyRoutes(database: DatabasePools): readonly HttpRoute[] {
  return [{
    path: verificationPath, method: 'get', operationId: 'getDocumentVerification', summary: 'Read public document verification details',
    parameters, rateLimit, responses: { 200: { description: 'Document verification details', schema: metadata }, 404: unavailable, 429: limited },
    async handler(event) {
      return jsonResponse(await readVerification(database, event), 200, noStore)
    },
  }, jsonBodyRoute({
    path: `${verificationPath}/check`, method: 'post', operationId: 'checkDocumentVerification', summary: 'Compare a local PDF digest',
    parameters, rateLimit, body: checkInput, maxBodyBytes: 128,
    responses: { 200: { description: 'Digest comparison', schema: checkResult }, 404: unavailable, 429: limited },
  }, async (event, input) => {
    const document = await readVerification(database, event)
    return jsonResponse({ matches: document.sha256 === input.sha256, status: document.status }, 200, noStore)
  })]
}
