import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'

const digest = v.string().regex(/^[0-9a-f]{64}$/u)
const imageDigest = v.string().regex(/^sha256:[0-9a-f]{64}$/u)
const pair = v.strictObject({ application: imageDigest, renderer: imageDigest })
  .refine(images => images.application !== images.renderer)
const rehearsal = v.strictObject({
  headSha: v.string(), ciRunId: v.number().int().positive(),
  version: v.literal(1), revision: v.string(), archiveSha256: digest, sbomSha256: digest,
  configurationDigests: pair, images: pair,
})
const cyclonedx = v.object({ bomFormat: v.literal('CycloneDX'), specVersion: v.string().min(1), components: v.array(v.unknown()).min(1) })

export interface OfflineArchiveEvidence {
  readonly report?: unknown
  readonly sbom?: Buffer | null
}

export function verifyOfflineArchiveEvidence(input: OfflineArchiveEvidence | undefined, candidate: string, runId: number | undefined,
  images: { readonly application: string; readonly renderer?: string } | undefined) {
  if (input?.report === undefined || input.sbom === undefined || !images?.renderer || runId === undefined) {
    return { state: 'missing' as const }
  }
  const parsed = rehearsal.safeParse(input.report)
  if (!parsed.success || !input.sbom) return { state: 'invalid' as const }
  const report = parsed.data
  if (report.headSha !== candidate || report.revision !== candidate || report.ciRunId !== runId ||
      report.images.application !== images.application || report.images.renderer !== images.renderer) {
    return { state: 'mismatch' as const }
  }
  try {
    if (createHash('sha256').update(input.sbom).digest('hex') !== report.sbomSha256 ||
        !cyclonedx.safeParse(JSON.parse(input.sbom.toString('utf8'))).success) return { state: 'invalid' as const }
  } catch { return { state: 'invalid' as const } }
  const { archiveSha256, sbomSha256, configurationDigests } = report
  return { state: 'passed' as const, archiveSha256, sbomSha256, configurationDigests }
}
