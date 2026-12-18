import { createHash, X509Certificate } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { join } from 'node:path'
import { v } from '@oxog/vld'

const profileFiles = {
  'PAdES-B-B': ['rsa-bb.pdf', 'rsa-bb-modified.pdf', 'rsa-bb-signer.cer'],
  'PAdES-B-T': ['rsa-bt.pdf', 'rsa-bt-modified.pdf', 'rsa-bt-signer.cer', 'rsa-bt-timestamp-authority.cer'],
} as const
const files = Object.values(profileFiles).flat()
const manifestName = 'manifest.json'
const maxFileBytes = 4 * 1024 * 1024
const commit = v.string().regex(/^[0-9a-f]{40}$/u)
const run = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const sha256 = v.string().regex(/^[0-9a-f]{64}$/u)
const sample = v.strictObject({
  profile: v.enum(['PAdES-B-B', 'PAdES-B-T']),
  files: v.array(v.strictObject({ file: v.string(), sha256 })).min(3).max(4),
  opensslCms: v.literal('CAdES Verification successful'),
  pdfsig: v.strictObject({
    signed: v.string().refine(text => text.includes('Total document signed') && /Signature Validation: Signature is Valid\./u.test(text)),
    modified: v.string().regex(/Signature Validation: (?:Digest Mismatch|Signature is Invalid)\./u),
  }),
})
const evidence = v.strictObject({
  version: v.literal(1), commit, ciRunId: run.exactOptional(), generatedAt: v.string().min(1),
  tools: v.strictObject({ openssl: v.string().min(1), pdfsig: v.string().min(1) }), samples: v.array(sample).length(2),
})
const fingerprint = v.string().regex(/^(?:[0-9a-f]{64}|(?:[0-9a-f]{2}:){31}[0-9a-f]{2})$/iu)
const observation = {
  signerFingerprintSha256: fingerprint, signatureValid: v.boolean(), signerTrusted: v.boolean(),
  appearanceVisible: v.boolean(), modifiedRejected: v.boolean(),
}
const reviewedAt = v.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u)
const reviewSchema = v.strictObject({
  version: v.literal(1), commit, ciRunId: run, manifestSha256: sha256, reviewedAt,
  readerVersion: v.string().trim().min(1).max(80), os: v.string().trim().min(1).max(100),
  bb: v.strictObject(observation),
  bt: v.strictObject({ ...observation, timestampValid: v.boolean(), timestampAuthorityFingerprintSha256: fingerprint }),
})

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const normalizedFingerprint = (value: string) => value.replaceAll(':', '').toLowerCase()

function inspectReaderReview(input: unknown, manifest: v.infer<typeof evidence>, manifestSha256: string, certificateBytes: readonly Buffer[]) {
  const parsed = reviewSchema.safeParse(input)
  if (!parsed.success) return { state: 'invalid' as const }
  const review = parsed.data
  const reviewed = Date.parse(review.reviewedAt)
  const generated = Date.parse(manifest.generatedAt)
  if (!Number.isFinite(reviewed) || new Date(reviewed).toISOString() !== review.reviewedAt ||
    !Number.isFinite(generated) || reviewed < generated) return { state: 'invalid' as const }

  const digests = new Map(manifest.samples.flatMap(sample => sample.files.map(({ file, sha256 }) => [file, sha256] as const)))
  const { bb, bt } = review
  if (review.commit !== manifest.commit || review.ciRunId !== manifest.ciRunId || review.manifestSha256 !== manifestSha256 ||
    normalizedFingerprint(bb.signerFingerprintSha256) !== digests.get('rsa-bb-signer.cer') ||
    normalizedFingerprint(bt.signerFingerprintSha256) !== digests.get('rsa-bt-signer.cer') ||
    normalizedFingerprint(bt.timestampAuthorityFingerprintSha256) !== digests.get('rsa-bt-timestamp-authority.cer')) {
    return { state: 'mismatch' as const }
  }
  try {
    const certificates = certificateBytes.map(bytes => new X509Certificate(bytes))
    const validFrom = Math.max(...certificates.map(certificate => certificate.validFromDate.getTime()))
    const validTo = Math.min(...certificates.map(certificate => certificate.validToDate.getTime()))
    if (!Number.isFinite(validFrom) || !Number.isFinite(validTo)) return { state: 'invalid' as const }
    if (reviewed < validFrom || reviewed > validTo) return { state: 'failed' as const }
  } catch { return { state: 'invalid' as const } }
  if (!bt.timestampValid || [bb, bt].some(result =>
    !result.signatureValid || !result.signerTrusted || !result.appearanceVisible || !result.modifiedRejected)) {
    return { state: 'failed' as const }
  }
  return {
    state: 'passed' as const, commit: review.commit, ciRunId: review.ciRunId, manifestSha256,
    readerVersion: review.readerVersion, os: review.os, reviewedAt: review.reviewedAt,
  }
}

function artifactBytes(directory: string, file: string) {
  const path = join(directory, file)
  const { size } = statSync(path)
  if (size === 0 || size > maxFileBytes) throw new Error('Invalid PAdES artifact file size')
  return readFileSync(path)
}

export function verifyPadesEvidence(directory: string | undefined, candidate: string, ciRunId?: number,
  review?: { readonly input: unknown }) {
  if (!directory) return { state: 'missing' as const }
  const invalid = { state: 'invalid' as const }
  let entries: Dirent[]
  try { entries = readdirSync(directory, { withFileTypes: true }) } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
      ? { state: 'missing' as const } : invalid
  }
  if (!entries.some(entry => entry.name === manifestName)) return { state: 'missing' as const }
  try {
    const expected = new Set([manifestName, ...files])
    if (entries.length !== expected.size || entries.some(entry => !entry.isFile() || !expected.has(entry.name))) return invalid
    const manifestBytes = artifactBytes(directory, manifestName)
    const manifest = evidence.parse(JSON.parse(manifestBytes.toString('utf8')))
    if (manifest.commit !== candidate || (ciRunId !== undefined && manifest.ciRunId !== ciRunId)) return invalid
    const profiles = manifest.samples.map(result => result.profile)
    if (new Set(profiles).size !== 2) return invalid
    const certificateBytes: Buffer[] = []
    for (const result of manifest.samples) {
      const expectedFiles = profileFiles[result.profile]
      const digests = new Map(result.files.map(file => [file.file, file.sha256]))
      if (result.files.length !== expectedFiles.length || digests.size !== expectedFiles.length ||
        digests.get(expectedFiles[0]) === digests.get(expectedFiles[1])) return invalid
      for (const file of expectedFiles) {
        const bytes = artifactBytes(directory, file)
        if (digests.get(file) !== digest(bytes)) return invalid
        if (review && file.endsWith('.cer')) certificateBytes.push(bytes)
      }
    }
    return { state: 'passed' as const, profiles, fileCount: files.length,
      ...(review && { reader: inspectReaderReview(review.input, manifest, digest(manifestBytes), certificateBytes) }) }
  } catch { return invalid }
}

if (import.meta.main) {
  const [directory, candidate, runId, reviewPath, ...extra] = process.argv.slice(2)
  if (!directory || !candidate || extra.length) {
    throw new Error('Usage: node tooling/release/pades-evidence.ts ARTIFACT_DIR COMMIT [CI_RUN_ID [READER_REVIEW_JSON]]')
  }
  const review = reviewPath === undefined ? undefined : { input: JSON.parse(readFileSync(reviewPath, 'utf8')) as unknown }
  const result = verifyPadesEvidence(directory, commit.parse(candidate), runId === undefined ? undefined : run.parse(Number(runId)), review)
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  if (result.state !== 'passed' || (review && result.reader?.state !== 'passed')) process.exitCode = 1
}
