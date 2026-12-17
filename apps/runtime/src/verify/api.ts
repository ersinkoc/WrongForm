import { v } from '@oxog/vld'

const codePattern = /^[0-9A-HJKMNP-TV-Z]{10}$/u
const status = v.enum(['valid', 'revoked'])
const metadata = v.strictObject({
  tenantName: v.string(),
  formTitle: v.string(),
  submissionNumber: v.number().int().positive(),
  createdAt: v.iso.datetime(),
  sha256: v.string().regex(/^[0-9a-f]{64}$/u),
  status,
  signatureRecordedAt: v.iso.datetime().exactOptional(),
  logoUrl: v.string().regex(/^\/api\/public\/v1\/verify\/[0-9A-HJKMNP-TV-Z]{10}\/logo\?exp=[1-9][0-9]{0,15}&sig=[A-Za-z0-9_-]{43}$/u).exactOptional(),
})
const comparison = v.strictObject({ matches: v.boolean(), status })
const maxPdfBytes = 32 * 1024 * 1024

export type VerificationRecord = v.infer<typeof metadata>

export function readVerificationCode(pathname: string): string | undefined {
  return /^\/v\/([^/]+)\/?$/u.exec(pathname)?.[1]
}

export class VerificationError extends Error {
  constructor(readonly kind: 'missing' | 'limited' | 'invalidFile' | 'unavailable') {
    super(kind)
  }
}

function endpoint(code: string) {
  if (!codePattern.test(code)) throw new VerificationError('missing')
  return '/api/public/v1/verify/' + code
}

async function parseResponse<T>(response: Response, schema: v.Schema<T, unknown, unknown>) {
  if (response.status === 404) throw new VerificationError('missing')
  if (response.status === 429) throw new VerificationError('limited')
  if (!response.ok) throw new VerificationError('unavailable')
  return schema.parse(await response.json())
}

export async function fetchVerification(code: string, signal: AbortSignal) {
  return parseResponse(await fetch(endpoint(code), { signal, credentials: 'omit' }), metadata)
}

export async function comparePdf(code: string, file: File) {
  if (file.size < 5 || file.size > maxPdfBytes || await file.slice(0, 5).text() !== '%PDF-') {
    throw new VerificationError('invalidFile')
  }
  const bytes = await file.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const sha256 = Array.from(digest, octet => octet.toString(16).padStart(2, '0')).join('')
  return parseResponse(await fetch(endpoint(code) + '/check', {
    method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256 }),
  }), comparison)
}
