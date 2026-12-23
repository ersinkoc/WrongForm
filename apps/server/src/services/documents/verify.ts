import { v } from '@oxog/vld'
import { responseDocumentIdSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, InstallationKeySource, RequestContextStore, SqlExecutor, TenantContentReader } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { loadDocumentAssets, readDocumentLogo } from './print-assets.js'
import { createVerificationLogoUrls, verificationRoutePath } from './verification-logo-url.js'
import { documentVerificationCode } from './verification-code.js'

const sha256 = v.string().regex(/^[0-9a-f]{64}$/u)
const status = v.enum(['valid', 'revoked'])
const recordedSigningTime = v.iso.datetime()
const metadata = v.strictObject({
  tenantName: v.string(),
  formTitle: v.string(),
  submissionNumber: v.number().int().positive(),
  createdAt: v.iso.datetime(),
  sha256,
  status,
  signatureRecordedAt: recordedSigningTime.exactOptional(),
  logoUrl: v.string().exactOptional(),
})
const metadataRow = metadata.omit({ logoUrl: true, signatureRecordedAt: true })
  .extend({ createdAt: v.date(), formId: v.string(), recordedAt: v.string().nullable() })
const checkInput = v.strictObject({ sha256 })
const checkResult = v.strictObject({ matches: v.boolean(), status })
const noStore = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }
const unavailable = { description: 'Unknown verification code or unavailable document' }
const limited = { description: 'Verification rate limit exceeded' }
const parameters = [{ in: 'path', name: 'verifyCode', required: true, schema: v.string() }] as const

function notFound() {
  return new WfError('document.verification.not_found', 'The document verification record was not found')
}

async function readVerification(database: DatabasePools, event: HttpRequest, includeLogo: boolean, content?: Pick<TenantContentReader, 'read'>) {
  const code = documentVerificationCode.safeParse(event.params.verifyCode)
  if (event.customDomain || !code.success) throw notFound()
  const [location] = await database.withPlatform('tenancy', sql => sql.query(
    'SELECT tenant_id, document_id FROM core.document_verification_locations WHERE verify_code = $1', [code.data],
  ))
  if (!location) throw notFound()
  const tenantId = v.string().parse(location.tenant_id)
  const documentId = responseDocumentIdSchema.parse(location.document_id)
  return database.withTenant(tenantId, async authority => {
    const [tenant] = await authority.query("SELECT name FROM core.tenants WHERE id = $1 AND status = 'active' FOR SHARE", [tenantId])
    if (!tenant) throw notFound()
    const read = async (sql: SqlExecutor) => {
      const [stored] = await sql.query(`
        SELECT f.title AS "formTitle", f.id AS "formId", s.number::float8 AS "submissionNumber",
          d.created_at AS "createdAt", d.sha256, d.signed ->> 'recordedAt' AS "recordedAt",
          CASE WHEN d.revoked_at IS NULL THEN 'valid' ELSE 'revoked' END AS status
        FROM core.documents d
        JOIN core.submissions s ON s.tenant_id = d.tenant_id AND s.id = d.submission_id
        JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
        WHERE d.tenant_id = $1 AND d.verify_code = $2 AND d.id = $3 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      `, [tenantId, code.data, documentId])
      if (!stored) throw notFound()
      const { formId, createdAt, recordedAt, ...record } = metadataRow.parse({ ...stored, tenantName: tenant.name })
      const signature = recordedSigningTime.safeParse(recordedAt)
      const logo = includeLogo ? await readDocumentLogo(sql, tenantId, formId) : undefined
      return { document: { ...record, createdAt: createdAt.toISOString(), ...(signature.success && { signatureRecordedAt: signature.data }) },
        logo, code: code.data }
    }
    return content ? content.read(tenantId, authority, read) : read(authority)
  })
}

const rateLimit: NonNullable<HttpRoute['rateLimit']> = ({ clientIp }) => ({
  namespace: 'document-verify-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs: 600_000,
})

export function createDocumentVerifyRoutes(database: DatabasePools, branding?: {
  readonly storage: UploadStorageSelection
  readonly masterKey: InstallationKeySource
  readonly requests: RequestContextStore
}, content?: Pick<TenantContentReader, 'read'>): readonly HttpRoute[] {
  const logos = branding && createVerificationLogoUrls(branding.masterKey)
  const routes: HttpRoute[] = [{
    path: verificationRoutePath, method: 'get', operationId: 'getDocumentVerification', summary: 'Read public document verification details',
    parameters, rateLimit, responses: { 200: { description: 'Document verification details', schema: metadata }, 404: unavailable, 429: limited },
    async handler(event) {
      const { document, logo, code } = await readVerification(database, event, Boolean(branding), content)
      const logoUrl = logo && logos && branding && uploadStorageFor(branding.storage, logo.adapter)
        ? logos.issue({ code, fileId: logo.fileId, sha256: logo.sha256 }, branding.requests.require().now) : undefined
      return jsonResponse({ ...document, ...(logoUrl && { logoUrl }) }, 200, noStore)
    },
  }, jsonBodyRoute({
    path: `${verificationRoutePath}/check`, method: 'post', operationId: 'checkDocumentVerification', summary: 'Compare a local PDF digest',
    parameters, rateLimit, body: checkInput, maxBodyBytes: 128,
    responses: { 200: { description: 'Digest comparison', schema: checkResult }, 404: unavailable, 429: limited },
  }, async (event, input) => {
    const { document } = await readVerification(database, event, false, content)
    return jsonResponse({ matches: document.sha256 === input.sha256, status: document.status }, 200, noStore)
  })]
  if (branding && logos) routes.push({
    path: `${verificationRoutePath}/logo`, method: 'get', operationId: 'getDocumentVerificationLogo', summary: 'Get the assigned verification logo',
    parameters, rateLimit, responses: { 200: { description: 'Verified theme logo', contentType: 'application/octet-stream' }, 404: unavailable, 429: limited },
    async handler(event) {
      const { logo, code } = await readVerification(database, event, true, content)
      const request = event.request
      if (!logo || !logos.verify({ code, fileId: logo.fileId, sha256: logo.sha256 }, new URL(request.url).searchParams, branding.requests.require().now)) {
        throw notFound()
      }
      const { paths, assets } = await loadDocumentAssets([logo], branding.storage, request.signal)
      const path = paths.get(logo.fileId)
      const image = path && assets[path]
      if (!image) throw notFound()
      return new Response(new Uint8Array(image), { headers: { ...noStore, 'Content-Type': logo.mime } })
    },
  })
  return routes
}
