import { createHash } from 'node:crypto'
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
const sample = v.strictObject({
  profile: v.enum(['PAdES-B-B', 'PAdES-B-T']),
  files: v.array(v.strictObject({ file: v.string(), sha256: v.string().regex(/^[0-9a-f]{64}$/u) })).min(3).max(4),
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

function artifactBytes(directory: string, file: string) {
  const path = join(directory, file)
  const { size } = statSync(path)
  if (size === 0 || size > maxFileBytes) throw new Error('Invalid PAdES artifact file size')
  return readFileSync(path)
}

export function verifyPadesEvidence(directory: string | undefined, candidate: string, ciRunId?: number) {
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
    const manifest = evidence.parse(JSON.parse(artifactBytes(directory, manifestName).toString('utf8')))
    if (manifest.commit !== candidate || (ciRunId !== undefined && manifest.ciRunId !== ciRunId)) return invalid
    const profiles = manifest.samples.map(result => result.profile)
    if (new Set(profiles).size !== 2) return invalid
    for (const result of manifest.samples) {
      const expectedFiles = profileFiles[result.profile]
      const digests = new Map(result.files.map(file => [file.file, file.sha256]))
      if (result.files.length !== expectedFiles.length || digests.size !== expectedFiles.length ||
        digests.get(expectedFiles[0]) === digests.get(expectedFiles[1])) return invalid
      for (const file of expectedFiles) {
        if (digests.get(file) !== createHash('sha256').update(artifactBytes(directory, file)).digest('hex')) return invalid
      }
    }
    return { state: 'passed' as const, profiles, fileCount: files.length }
  } catch { return invalid }
}

if (import.meta.main) {
  const [directory, candidate, runId, ...extra] = process.argv.slice(2)
  if (!directory || !candidate || extra.length) throw new Error('Usage: node tooling/release/pades-evidence.ts ARTIFACT_DIR COMMIT [CI_RUN_ID]')
  const result = verifyPadesEvidence(directory, commit.parse(candidate), runId === undefined ? undefined : run.parse(Number(runId)))
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  if (result.state !== 'passed') process.exitCode = 1
}
