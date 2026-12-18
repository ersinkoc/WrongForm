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
  configurationDigests: { application: digest('3'), renderer: digest('4') },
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

test('requires complete evidence and rejects changes to either artifact', () => {
  expect(verifyOfflineArchiveEvidence({ report }, candidate, 7, images)).toEqual({ state: 'missing' })
  expect(verifyOfflineArchiveEvidence({ report, sbom: Buffer.concat([sbom, Buffer.from('\n')]) }, candidate, 7, images))
    .toEqual({ state: 'invalid' })
  expect(verifyOfflineArchiveEvidence({ report: { ...report, revision: 'd'.repeat(40) }, sbom }, candidate, 7, images))
    .toEqual({ state: 'mismatch' })
  expect(verifyOfflineArchiveEvidence({ report: { ...report, configurationDigests: { application: digest('3'),
    renderer: digest('3') } }, sbom }, candidate, 7, images)).toEqual({ state: 'invalid' })
})
