import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'

const digest = v.string().regex(/^[0-9a-f]{64}$/u)
const imageDigest = v.string().regex(/^sha256:[0-9a-f]{64}$/u)
const pair = v.strictObject({ application: imageDigest, renderer: imageDigest })
  .refine(images => images.application !== images.renderer)
const descriptorBytes = v.string().min(1).max(128 * 1024)
const descriptorLink = v.strictObject({ manifest: descriptorBytes, index: descriptorBytes.exactOptional() })
const manifest = v.object({ schemaVersion: v.literal(2),
  mediaType: v.enum(['application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json']),
  config: v.object({ digest: imageDigest }),
})
const index = v.object({ schemaVersion: v.literal(2),
  mediaType: v.enum(['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json']),
  manifests: v.array(v.object({ digest: imageDigest, mediaType: v.string() })).min(1),
})
const rehearsal = v.strictObject({
  headSha: v.string(), ciRunId: v.number().int().positive(),
  version: v.literal(1), revision: v.string(), archiveSha256: digest, sbomSha256: digest,
  configurationDigests: pair, images: pair,
  imageDescriptors: v.strictObject({ application: descriptorLink.nullable(), renderer: descriptorLink.nullable() }).exactOptional(),
})
const cyclonedx = v.object({ bomFormat: v.literal('CycloneDX'), specVersion: v.string().min(1), components: v.array(v.unknown()).min(1) })

export interface OfflineArchiveEvidence {
  readonly report?: unknown
  readonly sbom?: Buffer | null
  readonly runtimeSbom?: Buffer | null
}

function matchesConfiguration(image: string, configuration: string, link: v.infer<typeof descriptorLink> | null | undefined) {
  if (!link) return image === configuration
  const imageHash = (bytes: string) => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  const root = link.index ?? link.manifest
  if (imageHash(root) !== image) return false
  try {
    const leaf = manifest.parse(JSON.parse(link.manifest))
    if (leaf.config.digest !== configuration) return false
    if (link.index === undefined) return true
    const manifestHash = imageHash(link.manifest)
    return index.parse(JSON.parse(link.index)).manifests.some(item => item.digest === manifestHash && item.mediaType === leaf.mediaType)
  } catch { return false }
}

export function verifyOfflineArchiveEvidence(input: OfflineArchiveEvidence | undefined, candidate: string, runId: number | undefined,
  images: { readonly application: string; readonly renderer?: string } | undefined, requireIdenticalSbom = false) {
  if (input?.report === undefined || input.sbom === undefined || !images?.renderer || runId === undefined) {
    return { state: 'missing' as const }
  }
  const parsed = rehearsal.safeParse(input.report)
  if (!parsed.success || !input.sbom) return { state: 'invalid' as const }
  const report = parsed.data
  if (report.headSha !== candidate || report.revision !== candidate || report.ciRunId !== runId ||
      report.images.application !== images.application || report.images.renderer !== images.renderer ||
      !matchesConfiguration(report.images.application, report.configurationDigests.application, report.imageDescriptors?.application) ||
      !matchesConfiguration(report.images.renderer, report.configurationDigests.renderer, report.imageDescriptors?.renderer)) {
    return { state: 'mismatch' as const }
  }
  try {
    if (createHash('sha256').update(input.sbom).digest('hex') !== report.sbomSha256 ||
        !cyclonedx.safeParse(JSON.parse(input.sbom.toString('utf8'))).success) return { state: 'invalid' as const }
  } catch { return { state: 'invalid' as const } }
  if (requireIdenticalSbom) {
    if (input.runtimeSbom === undefined) return { state: 'missing' as const }
    if (input.runtimeSbom === null) return { state: 'invalid' as const }
    if (!input.sbom.equals(input.runtimeSbom)) return { state: 'mismatch' as const }
  }
  const { archiveSha256, sbomSha256, configurationDigests } = report
  return { state: 'passed' as const, archiveSha256, sbomSha256, configurationDigests }
}
