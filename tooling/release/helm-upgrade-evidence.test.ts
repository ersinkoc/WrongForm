import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { inspectHelmUpgradeEvidence, recheckHelmUpgradeEvidence } from './helm-upgrade-evidence.ts'

const digest = (character: string) => 'sha256:' + character.repeat(64)
const previous = 'registry.example.test/wrongform@' + digest('a')
const candidate = 'registry.example.test/wrongform@' + digest('b')
const commit = 'c'.repeat(40)
const pods = (prefix: string, imageId: string) => ['api', 'api', 'worker'].map((role, index) => ({
  name: `${prefix}-${role}-${index}`, role, imageId,
}))
const report = {
  platform: 'linux/amd64',
  previous: { image: previous, repoDigests: [previous], id: digest('c'), runtimeId: digest('e'), revision: null },
  candidate: { image: candidate, repoDigests: [candidate], id: digest('d'), runtimeId: digest('f'), revision: commit, configurationDigest: digest('8') },
  previousPods: pods('previous', digest('e')),
  candidatePods: pods('candidate', digest('f')),
  samples: ['/readyz', '/admin/login'].map(path => ({ path, attempts: 13, attemptsDuringUpgrade: 10, errors: 0, firstError: null })),
  coreMigrations: { before: 207, after: 208, added: ['0208_ai_reserved_tenant_index.sql'] },
  data: { publicationRetained: true, originalResponseRetained: true, responseAcceptedAfterUpgrade: true, responseNumbers: [1, 2] },
}
const expected = { previous, candidate, commit }

const projections = {
  previous: report.previousPods.map(({ name, role }) => ({ name, role })),
  candidate: report.candidatePods.map(({ name, role }) => ({ name, role })),
}

test('binds Secret projection checks to the exact Pods observed on both sides', () => {
  const withProjections = { ...report, secretProjections: projections }
  expect(inspectHelmUpgradeEvidence(withProjections, expected)).toMatchObject({ state: 'passed', secretProjections: projections })
  for (const candidate of [
    projections.previous,
    projections.candidate.slice(1),
    [...projections.candidate.slice(1), projections.candidate[1]],
    projections.candidate.map((pod, index) => index === 0 ? { ...pod, role: 'worker' } : pod),
    [...projections.candidate, { name: 'other-renderer', role: 'renderer' }],
    projections.candidate.map(pod => ({ ...pod, secretName: 'extra' })),
  ]) {
    expect(inspectHelmUpgradeEvidence({ ...report, secretProjections: { ...projections, candidate } }, expected))
      .toEqual({ state: 'invalid' })
  }
})

test('requires both Helm reports to identify the same optional Secret check', () => {
  const optionalSecretProjections = {
    method: 'server-dry-run',
    features: { browserSetup: true, privateMetrics: true, databaseTls: true, rendererTls: true },
    workloads: { api: 2, worker: 1, renderer: 1 },
  }
  const raw = { ...report, optionalSecretProjections }
  const verified = inspectHelmUpgradeEvidence(raw, expected)
  expect(verified).toMatchObject({ state: 'passed', optionalSecretProjections })
  expect(recheckHelmUpgradeEvidence(raw, verified, commit)).toMatchObject({ state: 'passed', optionalSecretProjections })
  expect(recheckHelmUpgradeEvidence(report, verified, commit)).toMatchObject({ state: 'mismatch' })
  expect(recheckHelmUpgradeEvidence(raw, inspectHelmUpgradeEvidence(report, expected), commit)).toMatchObject({ state: 'mismatch' })
  for (const invalid of [
    { ...optionalSecretProjections, method: 'client-dry-run' },
    { ...optionalSecretProjections, workloads: { api: 1, worker: 1, renderer: 1 } },
    { ...optionalSecretProjections, features: { ...optionalSecretProjections.features, rendererTls: false } },
    { ...optionalSecretProjections, secretName: 'fixture' },
  ]) {
    expect(inspectHelmUpgradeEvidence({ ...report, optionalSecretProjections: invalid }, expected)).toEqual({ state: 'invalid' })
    expect(recheckHelmUpgradeEvidence(raw, { ...verified, optionalSecretProjections: invalid }, commit)).toEqual({ state: 'invalid' })
  }
})

test('requires the selected image digests, candidate revision and observed runtime image IDs', () => {
  expect(inspectHelmUpgradeEvidence(report, expected)).toMatchObject({
    state: 'passed', configurationDigest: report.candidate.configurationDigest, coreMigrations: report.coreMigrations,
  })
  expect(inspectHelmUpgradeEvidence(report, { ...expected, commit: 'a'.repeat(40) })).toMatchObject({ state: 'mismatch' })
  expect(inspectHelmUpgradeEvidence(report, { ...expected, previous: 'registry.example.test/wrongform@' + digest('9') }))
    .toMatchObject({ state: 'mismatch' })
  expect(inspectHelmUpgradeEvidence({ ...report, candidatePods: pods('candidate', digest('e')) }, expected))
    .toMatchObject({ state: 'invalid' })
  expect(inspectHelmUpgradeEvidence({ ...report, candidate: { ...report.candidate, repoDigests: [] } }, expected))
    .toMatchObject({ state: 'mismatch' })
})

test('requires distinct healthy deployments, sufficient samples and intact application data', () => {
  const [readiness, login] = report.samples
  for (const sample of [
    { ...report, samples: [{ ...readiness, errors: 1, firstError: 'Fixture downtime' }, login] },
    { ...report, samples: [{ ...readiness, attemptsDuringUpgrade: 9 }, login] },
    { ...report, data: { ...report.data, originalResponseRetained: false } },
  ]) expect(inspectHelmUpgradeEvidence(sample, expected)).toMatchObject({ state: 'failed' })
  for (const sample of [
    { ...report, coreMigrations: { ...report.coreMigrations, after: 209 } },
    { ...report, samples: [readiness, readiness] },
    { ...report, candidatePods: report.previousPods },
  ]) expect(inspectHelmUpgradeEvidence(sample, expected)).toEqual({ state: 'invalid' })
})

test('reports historical measurements without accepting missing runtime provenance', () => {
  const historical: unknown = JSON.parse(readFileSync(new URL('../../docs/operations/evidence/helm-upgrade-5f732276.json', import.meta.url), 'utf8'))
  const result = inspectHelmUpgradeEvidence(historical, {
    previous: '127.0.0.1:32869/wrongform@' + 'sha256:7042a57dbc67f7bd93d4d9075444467edebb1fcdb2ccad1bbca0d206e47853c8',
    candidate: '127.0.0.1:32869/wrongform@' + 'sha256:9545382f42cade8c228dc6a32cd71e0003bae8c52f4aa9310a5f6f46b5a2d9b3',
    commit: '5f73227619d9a8fbfa69f3d95e49ef024307f114',
  })
  expect(result).toMatchObject({ state: 'unbound', samples: expect.arrayContaining([expect.objectContaining({ path: '/readyz' })]) })
})

test('requires the selected renderer digest and candidate revision when document evidence is requested', () => {
  const rendererImage = 'registry.example.test/wrongform-renderer@' + digest('e')
  const renderer = { image: rendererImage, id: digest('9'), repoDigests: [rendererImage],
    runtimeId: digest('a'), configurationDigest: digest('9'), revision: commit }
  const documents = { renderer, anonymousDenied: true, draftPreview: true, queuedPdf: true }
  const requested = { ...expected, renderer: rendererImage }
  expect(inspectHelmUpgradeEvidence(report, requested)).toMatchObject({ state: 'missing' })
  expect(inspectHelmUpgradeEvidence({ ...report, documents }, expected)).toMatchObject({ state: 'unbound' })
  expect(inspectHelmUpgradeEvidence({ ...report, documents }, requested))
    .toMatchObject({ state: 'passed', documents: { renderer: rendererImage, configurationDigest: digest('9') } })
  expect(inspectHelmUpgradeEvidence({ ...report, documents: { ...documents, renderer: { ...renderer, revision: '1'.repeat(40) } } }, requested))
    .toMatchObject({ state: 'mismatch' })
  expect(inspectHelmUpgradeEvidence({ ...report, documents: { ...documents, renderer: { ...renderer, repoDigests: [] } } }, requested))
    .toMatchObject({ state: 'mismatch' })

  const rendererPod = { name: 'candidate-renderer', role: 'renderer' }
  const rendered = { ...report, documents: { ...documents, rendererPod: rendererPod.name }, secretProjections: {
    ...projections, candidate: [rendererPod, ...projections.candidate],
  } }
  expect(inspectHelmUpgradeEvidence(rendered, requested)).toMatchObject({ state: 'passed' })
  expect(inspectHelmUpgradeEvidence({ ...rendered, secretProjections: projections }, requested)).toEqual({ state: 'invalid' })
  expect(inspectHelmUpgradeEvidence({ ...rendered, documents: { ...documents, rendererPod: 'other-renderer' } }, requested))
    .toEqual({ state: 'invalid' })
  expect(inspectHelmUpgradeEvidence({ ...rendered, documents }, requested)).toEqual({ state: 'invalid' })

  const tlsReport = { ...rendered, documents: { ...rendered.documents, rendererTls: true } }
  expect(inspectHelmUpgradeEvidence(rendered, { ...requested, rendererTls: true })).toMatchObject({ state: 'missing' })
  const verified = inspectHelmUpgradeEvidence(tlsReport, { ...requested, rendererTls: true })
  expect(verified).toMatchObject({ state: 'passed', documents: { rendererTls: true } })
  expect(verified).not.toHaveProperty('documents.rendererSeccompProfile')
  const profiled = { ...rendered, documents: { ...rendered.documents, rendererSeccompProfile: 'profiles/wrongform-renderer.json' } }
  expect(inspectHelmUpgradeEvidence(profiled, requested)).toMatchObject({
    state: 'passed', documents: { rendererSeccompProfile: 'profiles/wrongform-renderer.json' },
  })
  expect(recheckHelmUpgradeEvidence(rendered, verified, commit)).toMatchObject({ state: 'missing' })
  expect(recheckHelmUpgradeEvidence(tlsReport, verified, commit)).toMatchObject({ state: 'passed' })
  expect(inspectHelmUpgradeEvidence({ ...tlsReport, secretProjections: undefined }, requested)).toEqual({ state: 'invalid' })
  expect(recheckHelmUpgradeEvidence(tlsReport, { ...verified, documents: { renderer: rendererImage } }, commit))
    .toMatchObject({ state: 'mismatch' })
})
