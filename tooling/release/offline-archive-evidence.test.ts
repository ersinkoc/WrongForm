import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { verifyOfflineArchiveEvidence } from './offline-archive-evidence.ts'

const candidate = 'a'.repeat(40)
const digest = (character: string) => 'sha256:' + character.repeat(64)
const images = { application: digest('1'), renderer: digest('2') }
const sbom = Buffer.from('{"bomFormat":"CycloneDX","specVersion":"1.7","components":[{}]}\n')
const report = {
  headSha: candidate, ciRunId: 7, revision: candidate, version: 1,
  images, archiveSha256: '6'.repeat(64), sbomSha256: createHash('sha256').update(sbom).digest('hex'),
  configurationDigests: images,
}

test('correlates the archive rehearsal with the exact packaged images and SBOM bytes', () => {
  expect(verifyOfflineArchiveEvidence({ report, sbom }, candidate, 7, images)).toMatchObject({
    state: 'passed', configurationDigests: report.configurationDigests, archiveSha256: report.archiveSha256,
  })
  expect(verifyOfflineArchiveEvidence({ report, sbom }, candidate, 8, images)).toEqual({ state: 'mismatch' })
  expect(verifyOfflineArchiveEvidence({ report, sbom }, candidate, 7, { ...images, renderer: digest('5') }))
    .toEqual({ state: 'mismatch' })
  expect(verifyOfflineArchiveEvidence({ report, sbom }, candidate, 7, undefined)).toEqual({ state: 'missing' })
})

test.each([
  { ...images, application: digest('3') },
  { ...images, renderer: digest('4') },
  { application: images.renderer, renderer: images.application },
])('rejects different archived configurations even when packaged IDs match', configurationDigests => {
  expect(verifyOfflineArchiveEvidence({ report: { ...report, configurationDigests }, sbom }, candidate, 7, images))
    .toEqual({ state: 'mismatch' })
})

test('links the original OCI index and manifest bytes to the archived configuration', () => {
  const hash = (bytes: string) => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  const mediaType = 'application/vnd.oci.image.manifest.v1+json'
  const configuration = digest('3')
  const manifest = JSON.stringify({ schemaVersion: 2, mediaType, config: { digest: configuration } })
  const descriptors = [{ mediaType, digest: hash(manifest) }]
  const indexFor = (manifests: typeof descriptors) =>
    JSON.stringify({ schemaVersion: 2, mediaType: 'application/vnd.oci.image.index.v1+json', manifests })
  const index = indexFor(descriptors)
  const check = (application: string, link: { manifest: string; index?: string } | null) => {
    const tested = { ...images, application }
    return verifyOfflineArchiveEvidence({ sbom, report: { ...report, images: tested,
      configurationDigests: { ...images, application: configuration }, imageDescriptors: { application: link, renderer: null },
    } }, candidate, 7, tested)
  }
  expect(check(hash(index), { manifest, index })).toMatchObject({ state: 'passed' })
  expect(check(hash(manifest), { manifest })).toMatchObject({ state: 'passed' })
  expect(check(hash(index), { manifest: manifest + '\n', index })).toEqual({ state: 'mismatch' })
  expect(check(hash(index), { manifest, index: index + '\n' })).toEqual({ state: 'mismatch' })
  expect(check(hash(index), null)).toEqual({ state: 'mismatch' })
  const disconnectedIndex = indexFor([{ mediaType, digest: digest('4') }])
  expect(check(hash(disconnectedIndex), { manifest, index: disconnectedIndex })).toEqual({ state: 'mismatch' })
})

test('requires complete evidence and rejects changes to either artifact', () => {
  expect(verifyOfflineArchiveEvidence({ report }, candidate, 7, images)).toEqual({ state: 'missing' })
  expect(verifyOfflineArchiveEvidence({ report, sbom: Buffer.concat([sbom, Buffer.from('\n')]) }, candidate, 7, images))
    .toEqual({ state: 'invalid' })
  expect(verifyOfflineArchiveEvidence({ report: { ...report, revision: 'd'.repeat(40) }, sbom }, candidate, 7, images))
    .toEqual({ state: 'mismatch' })
  expect(verifyOfflineArchiveEvidence({ report: { ...report, configurationDigests: { application: digest('3'),
    renderer: digest('3') } }, sbom }, candidate, 7, images)).toEqual({ state: 'invalid' })
})

test('requires the standalone CI inventory to be the exact signed inventory for current candidates', () => {
  expect(verifyOfflineArchiveEvidence({ report, sbom, runtimeSbom: Buffer.from(sbom) }, candidate, 7, images, true))
    .toMatchObject({ state: 'passed', sbomSha256: report.sbomSha256 })
  expect(verifyOfflineArchiveEvidence({ report, sbom }, candidate, 7, images, true)).toEqual({ state: 'missing' })
  expect(verifyOfflineArchiveEvidence({ report, sbom, runtimeSbom: null }, candidate, 7, images, true))
    .toEqual({ state: 'invalid' })
  const runtimeSbom = Buffer.from(sbom.toString('utf8').trim())
  expect(verifyOfflineArchiveEvidence({ report, sbom, runtimeSbom }, candidate, 7, images, true))
    .toEqual({ state: 'mismatch' })
  expect(verifyOfflineArchiveEvidence({ report, sbom, runtimeSbom }, candidate, 7, images))
    .toMatchObject({ state: 'passed' })
})
