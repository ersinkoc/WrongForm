import { createHash, X509Certificate } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inspectReadiness, markdownReport } from './readiness.ts'
import { verifyPadesEvidence } from './pades-evidence.ts'
import type { CandidateSecurityReports } from './security-evidence.ts'
import { writeSdkEvidence } from './sdk-evidence.ts'

const candidate = 'a'.repeat(40)
const repository = 'ersinkoc/WrongForm'
const phase7 = '### P7-T16 — Security suite\n- [x] Durum\n\n## 4. Çıkış kapısı\n\n- [x] Security suite\n- [x] Browser evidence\n'
const phase8 = Array.from({ length: 15 }, (_, index) => {
  const id = 'P8-T' + String(index + 1).padStart(2, '0')
  return '### ' + id + ' — Feature\n- [x] Durum'
}).join('\n\n')
const run = {
  id: 101, head_sha: candidate, head_branch: 'main', event: 'push', path: '.github/workflows/ci.yml',
  status: 'completed', conclusion: 'success',
}

const safariReport = {
  headSha: candidate, ciRunId: run.id, browser: 'safari', platform: 'darwin', platformVersion: '26.4',
  publishedResponses: 1, attachmentSelection: 'browser-drop',
}
const reports = {
  arm64: { ...safariReport, architecture: 'arm64', version: '27.2' },
  x64: { ...safariReport, architecture: 'x64', platformVersion: '15.8.3', version: '26.6' },
}
const iosRun = { ...run, id: 103, event: 'workflow_dispatch', path: '.github/workflows/native-ios-safari.yml' }
const iosReport = {
  headSha: candidate, ciRunId: iosRun.id, browser: 'safari', version: '16.0', platform: 'ios',
  platformVersion: '16.0', architecture: 'x64', viewportWidth: 390, attachmentSelection: 'browser-drop', publishedResponses: 1,
}
const iosEvidence: { response: unknown; report?: unknown } = { response: { workflow_runs: [iosRun] }, report: iosReport }
const helmRun = { ...run, id: 105, head_sha: 'b'.repeat(40), event: 'workflow_dispatch', path: '.github/workflows/helm-upgrade.yml' }
const previousDigest = 'registry.example.test/wrongform@sha256:' + 'a'.repeat(64)
const candidateDigest = 'registry.example.test/wrongform@sha256:' + 'b'.repeat(64)
const applicationImageConfiguration = 'sha256:' + 'a'.repeat(64)
const helmPods = (name: string, imageId: string) => ['api', 'api', 'worker'].map((role, index) => ({ name: `${name}-${index}`, role, imageId }))
const helmCandidate = {
  image: candidateDigest, repoDigests: [candidateDigest], id: 'sha256:' + 'd'.repeat(64), revision: candidate, runtimeId: 'new-image',
}
const helmReport = {
  platform: 'linux/amd64',
  previous: { image: previousDigest, repoDigests: [previousDigest], id: 'sha256:' + 'c'.repeat(64), revision: null, runtimeId: 'old-image' },
  candidate: { ...helmCandidate, configurationDigest: applicationImageConfiguration },
  previousPods: helmPods('old', 'old-image'), candidatePods: helmPods('new', 'new-image'),
  coreMigrations: { before: 10, after: 10, added: [] },
  samples: ['/readyz', '/admin/login'].map(path => ({ path, attempts: 13, attemptsDuringUpgrade: 12, errors: 0, firstError: null })),
  data: { publicationRetained: true, originalResponseRetained: true, responseAcceptedAfterUpgrade: true, responseNumbers: [1, 2] },
}
const helmVerification = { state: 'passed', previous: previousDigest, candidate: candidateDigest, revision: candidate }
const baselineImage = Buffer.from(previousDigest + '\n')
const baselineAsset = { name: 'wrongform-application-digest.txt', state: 'uploaded', size: baselineImage.length,
  digest: 'sha256:' + createHash('sha256').update(baselineImage).digest('hex') }
const baselineRelease = { requestedTag: 'v0.9.0', tag_name: 'v0.9.0', draft: false, published_at: '2026-11-01T10:00:00Z', assets: [baselineAsset] }
const baseline = { release: baselineRelease, image: baselineImage }
const helmEvidence = { runId: helmRun.id, run: helmRun, report: helmReport, verification: helmVerification, baseline }
let temporary: string
let sdkDirectory: string
let qualityDirectory: string
let pluginDirectory: string
let padesDirectory: string

const securityReports = {
  advisories: { advisories: {}, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } } },
  passiveHttp: { '@programName': 'ZAP', site: [], insights: [
    { site: 'http://wrongform-fixture:3000', key: 'insight.endpoint.total', statistic: '8' },
    { site: 'http://wrongform-fixture:3000', key: 'insight.endpoint.method.GET', statistic: '100' },
  ] },
  authorization: { summary: { operations: 1, withEvidence: 1, withoutEvidence: 0 },
    operations: [{ operationId: 'acceptTenantInvitationWithProof', method: 'post', path: '/api/v1/invitations/accept',
      authentication: 'none', evidence: ['tenant-invitation-contract'] }] },
  packagedOpenApi: { openapi: '3.1.0', paths: { '/api/v1/invitations/accept': {
    post: { operationId: 'acceptTenantInvitationWithProof', 'x-wrongform-authentication': 'none' },
  } } },
}

function prepareSecurityFixture(override: Partial<Record<keyof typeof securityReports, object>> = {}): CandidateSecurityReports {
  const identity = { headSha: candidate, ciRunId: run.id }
  return {
    advisories: { ...identity, ...securityReports.advisories, ...override.advisories },
    passiveHttp: { ...identity, ...securityReports.passiveHttp, ...override.passiveHttp },
    authorization: { ...identity, ...securityReports.authorization, ...override.authorization },
    packagedOpenApi: { ...securityReports.packagedOpenApi, ...override.packagedOpenApi },
  }
}

const pluginInventory = { kernel: '0.0.0', packages: [
  { source: 'plugins/alpha', name: '@wrongform/plugin-alpha', version: '0.1.0' },
  { source: 'plugins/examples/beta', name: '@wrongform/plugin-beta', version: '0.2.0' },
] }
const pluginRun = { ...run, id: 102, event: 'workflow_dispatch', path: '.github/workflows/plugin-compat.yml' }
const pluginItems = pluginInventory.packages.map((pkg, index) => ({
  ...pkg, id: index === 0 ? 'alpha' : 'beta', engine: '>=0.9.0 <2.0.0', title: { en: pkg.name }, description: { en: pkg.name },
  contributions: [], permissions: [], compatible: true,
}))

function preparePluginFixture(directory: string, workflowRun = pluginRun, items = pluginItems,
  identity: { headSha?: string; ciRunId?: number; catalogSha256?: string } = {}) {
  mkdirSync(directory)
  const catalog = JSON.stringify({ kernel: pluginInventory.kernel, checkedAt: '2026-03-16T08:30:12.000Z', items })
  writeFileSync(join(directory, 'runs.json'), JSON.stringify({ workflow_runs: [workflowRun] }))
  writeFileSync(join(directory, 'plugin-catalog.json'), catalog)
  writeFileSync(join(directory, 'plugin-catalog-evidence.json'), JSON.stringify({
    headSha: candidate, ciRunId: pluginRun.id, catalogSha256: createHash('sha256').update(catalog).digest('hex'), ...identity,
  }))
}

const images = { application: applicationImageConfiguration, renderer: 'sha256:' + 'b'.repeat(64) }
const matrixVersions = { 'chrome-current': '159.0.8154.112', 'chrome-previous': '158.0.8127.107',
  'edge-current': '159.0.4402.70', 'edge-previous': '158.0.4370.61', firefox: '159.0', webkit: '27.2' }
const nativeFirefoxVersions = { 'firefox-current': '162.0.1', 'firefox-previous': '161.0.1' }
const browserResults = (versions: Record<string, string>) => ['shared', 'assigned'].flatMap(placement =>
  Object.entries(versions).map(([browser, version]) => ({ browser, version, placement, publishedResponses: 2 })))
const matrixReport = { imageId: images.application, requestedBrowsers: Object.keys(matrixVersions), results: browserResults(matrixVersions) }
const nativeFirefoxReport = { imageId: images.application, results: browserResults(nativeFirefoxVersions) }
const archiveSbom = Buffer.from('{"bomFormat":"CycloneDX","specVersion":"1.7","components":[{}]}\n')
const offlineArchiveEvidence = {
  sbom: archiveSbom,
  report: { version: 1, revision: candidate, headSha: candidate, ciRunId: run.id, images,
    archiveSha256: 'c'.repeat(64), sbomSha256: createHash('sha256').update(archiveSbom).digest('hex'),
    configurationDigests: images },
}
const engineMeasurement = { samplesMs: Array<number>(11).fill(2), medianMs: 2 }
const qualityFixtures = {
  'wrongform-runtime-quality': { fieldCount: 50, profile: 'mobile-slow-4g-simulated',
    runtimeGzipBytes: 110_000, lighthouseLcpMs: [720, 740, 710], median: 720 },
  'wrongform-engine-timing': { results: ['node', 'chromium (chromium)'].map(runtime => ({
    runtime, fieldCount: 500, warmupRuns: 16, status: 'passed', creation: engineMeasurement, reevaluation: engineMeasurement,
  })) },
  'wrongform-submission-latency': { submissionFields: 100, samples: 12, samplesMs: Array<number>(12).fill(45), submissionP95Ms: 45 },
  'wrongform-automatic-pdf-latency': { pages: 5, samplesMs: Array<number>(20).fill(1500), p95Ms: 1500, warmupMs: 700, images },
  'wrongform-packaged-accessibility': { imageId: images.application,
    tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'],
    results: ['shared', 'assigned'].flatMap(placement =>
      ['sign-in', 'organization-confirmation', 'forms', 'editor', 'respondent', 'verification-dialog'].flatMap(stage =>
        [390, 1440].map(width => ({ placement, stage, width, violations: [] })))),
    keyboard: ['shared', 'assigned'].map(placement => ({ placement, width: 390, returnedFocus: true })),
  },
  'wrongform-packaged-localization': { images, admin: { locales: ['en', 'tr'], persistsAfterReload: true }, viewport: { width: 390, height: 844 },
    forms: ['ar', 'he'].map(locale => ({ locale, direction: 'rtl', pdfPages: 1, firstX: 500, secondX: 250 })),
  },
}

function prepareQualityFixture(directory: string, override: Partial<Record<keyof typeof qualityFixtures, object>> = {}) {
  mkdirSync(directory)
  for (const [file, fixture] of Object.entries(qualityFixtures)) {
    const change = override[file as keyof typeof qualityFixtures]
    writeFileSync(join(directory, `${file}.json`), JSON.stringify({ headSha: candidate, ciRunId: run.id, ...fixture, ...change }))
  }
  writeFileSync(join(directory, 'wrongform-company-browsers.json'), JSON.stringify(matrixReport))
  writeFileSync(join(directory, 'wrongform-native-firefox.json'), JSON.stringify(nativeFirefoxReport))
}

function prepareArchiveFixture(directory: string, commit = candidate, runId = run.id) {
  mkdirSync(directory)
  for (const name of ['schema', 'engine', 'plugin-sdk']) {
    writeFileSync(join(directory, `wrongform-${name}-1.0.0.tgz`), `${name} fixture bytes`)
  }
  writeSdkEvidence(directory, commit, runId)
}

function preparePadesFixture(directory: string, identity: { commit?: string; ciRunId?: number; generatedAt?: string } = {},
  certificates = new Map<string, Buffer>()) {
  mkdirSync(directory)
  const samples = (['PAdES-B-B', 'PAdES-B-T'] as const).map(profile => {
    const name = profile === 'PAdES-B-B' ? 'rsa-bb' : 'rsa-bt'
    const names = [name + '.pdf', name + '-modified.pdf', name + '-signer.cer']
    if (profile === 'PAdES-B-T') names.push(name + '-timestamp-authority.cer')
    const files = names.map(file => {
      const contents = certificates.get(file) ?? 'Fixture bytes for ' + file
      writeFileSync(join(directory, file), contents)
      return { file, sha256: createHash('sha256').update(contents).digest('hex') }
    })
    return { profile, files, opensslCms: 'CAdES Verification successful', pdfsig: {
      signed: '  - Total document signed\n  - Signature Validation: Signature is Valid.',
      modified: '  - Signature Validation: Digest Mismatch.',
    } }
  })
  const manifest = { version: 1, commit: candidate, ciRunId: run.id, generatedAt: '2026-03-16T08:30:12.000Z',
    tools: { openssl: 'OpenSSL fixture', pdfsig: 'pdfsig fixture' }, samples, ...identity }
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify(manifest))
  return manifest
}

const audit = (workflow_runs: unknown[] = [run], security = phase7, features = phase8, desktopSafariReports: unknown = reports,
  sdk = sdkDirectory, quality = qualityDirectory, plugins = pluginDirectory, pades = padesDirectory,
  nativeIos = iosEvidence, candidateSecurityReports = prepareSecurityFixture(),
  capacityEvidence?: { readonly runId: number; readonly run: unknown; readonly report?: unknown },
  helmUpgradeEvidence?: Parameters<typeof inspectReadiness>[0]['helmUpgradeEvidence'],
  archiveEvidence: Parameters<typeof inspectReadiness>[0]['offlineArchiveEvidence'] = offlineArchiveEvidence,
  manualEvidence?: unknown,
  asvs: Parameters<typeof inspectReadiness>[0]['asvs'] = { state: 'passed', awaiting: [], trackedOpen: [] },
  version?: string) =>
  inspectReadiness({ candidate, repository, ...(version && { version }),
  phase7: security, phase8: features, response: { workflow_runs }, desktopSafariReports, sdkDirectory: sdk, qualityDirectory: quality,
  pluginEvidence: { directory: plugins, inventory: pluginInventory }, padesDirectory: pades, nativeIos, candidateSecurityReports,
    ...(capacityEvidence && { capacityEvidence }), ...(helmUpgradeEvidence && { helmUpgradeEvidence }),
    ...(archiveEvidence && { offlineArchiveEvidence: archiveEvidence }),
    ...(manualEvidence !== undefined && { manualEvidence }),
    ...(asvs && { asvs }),
  })

describe('release candidate readiness', () => {
  it('requires the tested image archive and the exact SBOM for the source and CI gate', () => {
    const auditArchive = (evidence: NonNullable<Parameters<typeof inspectReadiness>[0]['offlineArchiveEvidence']>) =>
      audit(undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, evidence)
    expect(audit()).toMatchObject({ sourceAndCiPassed: true, offlineArchive: { state: 'passed' } })
    expect(auditArchive({})).toMatchObject({ sourceAndCiPassed: false, offlineArchive: { state: 'missing' } })
    const mismatched = { ...offlineArchiveEvidence, report: { ...offlineArchiveEvidence.report,
      images: { ...images, renderer: 'sha256:' + 'f'.repeat(64) } } }
    expect(auditArchive(mismatched)).toMatchObject({ sourceAndCiPassed: false, offlineArchive: { state: 'mismatch' } })
    const differentArchive = { ...offlineArchiveEvidence, report: { ...offlineArchiveEvidence.report,
      configurationDigests: { ...images, application: 'sha256:' + 'd'.repeat(64) } } }
    expect(auditArchive(differentArchive)).toMatchObject({ sourceAndCiPassed: false, offlineArchive: { state: 'mismatch' } })
  })

  it('applies the standalone SBOM requirement from the selected candidate spec', () => {
    const features = phase8 + '\n### P8-T16r1 — Sign the published inventory\n- [x] Durum\n'
    const inspect = (archive: typeof offlineArchiveEvidence & { runtimeSbom?: Buffer }) =>
      audit(undefined, undefined, features, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, archive)
    expect(inspect(offlineArchiveEvidence)).toMatchObject({ sourceAndCiPassed: false, offlineArchive: { state: 'missing' } })
    expect(inspect({ ...offlineArchiveEvidence, runtimeSbom: Buffer.from(archiveSbom.toString('utf8').trim()) }))
      .toMatchObject({ sourceAndCiPassed: false, offlineArchive: { state: 'mismatch' } })
    expect(inspect({ ...offlineArchiveEvidence, runtimeSbom: Buffer.from(archiveSbom) }))
      .toMatchObject({ sourceAndCiPassed: true, offlineArchive: { state: 'passed' } })
  })
  const capacityRun = { ...run, id: 104, head_sha: 'b'.repeat(40), event: 'workflow_dispatch',
    path: '.github/workflows/installation-capacity.yml' }
  const measurement = { mode: 'full', status: 'measured', headSha: candidate, sourceClean: true,
    organizations: 1_000, versions: 100_000, responses: 50_000_000, measuredFormResponses: 1_000_000,
    postgres: '19.0', databaseBytes: 100_000_000_000, p95Ms: { first: 20, continuation: 30 },
    samplesMs: { first: Array<number>(20).fill(20), continuation: Array<number>(20).fill(30) } }
  const auditCapacity = (workflowRun: unknown, report?: unknown) =>
    audit(undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, { runId: capacityRun.id, run: workflowRun, report }, helmEvidence)

  it('requires both sign-in outcomes in a new Helm rehearsal', () => {
    const newPhase7 = phase7 + '\n### P7-T14g — Session continuity\n- [x] Durum\n'
    const inspect = (data: object) => audit(undefined, newPhase7, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, { ...helmEvidence, report: { ...helmReport, data } }).helmUpgrade
    expect(inspect(helmReport.data).state).toBe('missing')
    expect(inspect({ ...helmReport.data, managementSessionRetained: true }).state).toBe('missing')
    expect(inspect({ ...helmReport.data, managementSessionRetained: false, passwordLoginAfterUpgrade: true }).state).toBe('failed')
    expect(inspect({ ...helmReport.data, managementSessionRetained: true, passwordLoginAfterUpgrade: false }).state).toBe('failed')
    expect(inspect({ ...helmReport.data, managementSessionRetained: true, passwordLoginAfterUpgrade: true }).state).toBe('passed')
  })

  it('requires complete Helm documents evidence from the renderer tested by candidate CI', () => {
    const newPhase7 = phase7 + '\n### P7-T14ha — Split-workload document rehearsal\n- [x] Durum\n'
    const rendererImage = 'registry.example.test/wrongform-renderer@sha256:' + 'b'.repeat(64)
    const renderer = { image: rendererImage, repoDigests: [rendererImage], id: images.renderer, revision: candidate,
      runtimeId: 'renderer-image', configurationDigest: images.renderer }
    const documents = { renderer, anonymousDenied: true, draftPreview: true, queuedPdf: true }
    const verification = { ...helmVerification, documents: { renderer: rendererImage } }
    const inspect = (evidence: NonNullable<Parameters<typeof inspectReadiness>[0]['helmUpgradeEvidence']> = helmEvidence) =>
      audit(undefined, newPhase7, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, evidence)
    expect(inspect().helmUpgrade).toMatchObject({ state: 'missing', missingDocuments: true })
    expect(inspect({ ...helmEvidence, verification, report: { ...helmReport, documents: { ...documents, queuedPdf: false } } }).helmUpgrade)
      .toMatchObject({ state: 'failed' })
    expect(inspect({ ...helmEvidence, verification, report: { ...helmReport, documents: {
      ...documents, renderer: { ...renderer, configurationDigest: 'sha256:' + 'f'.repeat(64) },
    } } }).helmUpgrade).toMatchObject({ state: 'mismatch', expectedRendererDigest: images.renderer })
    const passed = inspect({ ...helmEvidence, verification, report: { ...helmReport, documents } })
    expect(passed.helmUpgrade).toMatchObject({ state: 'passed', documents: { renderer: rendererImage } })
    expect(markdownReport(passed)).toContain('Split Helm document rehearsal · passed')
  })

  it('requires matching Helm Secret projection checks for candidates containing the check', () => {
    const newPhase8 = phase8 + '\n### P8-T16aq — Record Helm Secret projection evidence\n- [x] Durum\n'
    const inspect = (report: unknown) => audit(undefined, undefined, newPhase8, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, { ...helmEvidence, report })
    expect(inspect(helmReport).helmUpgrade).toMatchObject({ state: 'missing', missingSecretProjections: true })
    const project = ({ name, role }: { name: string; role: string }) => ({ name, role })
    const secretProjections = { previous: helmReport.previousPods.map(project), candidate: helmReport.candidatePods.map(project) }
    const valid = inspect({ ...helmReport, secretProjections })
    expect(valid.helmUpgrade).toMatchObject({ state: 'passed', secretProjections })
    expect(markdownReport(valid)).toContain('Helm Secret projections · passed')
    expect(inspect({ ...helmReport, secretProjections: { ...secretProjections, candidate: secretProjections.previous } }).helmUpgrade)
      .toMatchObject({ state: 'invalid' })
  })

  it('requires optional Helm Secret proof for candidates containing the check', () => {
    const newPhase8 = phase8 + '\n### P8-T16au — Record optional Helm Secret evidence\n- [x] Durum\n'
    const inspect = (evidence = helmEvidence) => audit(undefined, undefined, newPhase8, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, evidence)
    const optionalSecretProjections = {
      method: 'server-dry-run', features: { browserSetup: true, privateMetrics: true, databaseTls: true, rendererTls: true },
      workloads: { api: 2, worker: 1, renderer: 1 },
    }
    const missing = inspect()
    expect(missing.helmUpgrade).toMatchObject({ state: 'missing', missingOptionalSecretProjections: true })
    expect(markdownReport(missing)).toContain('Optional Helm Secret projections · missing')
    const report = { ...helmReport, optionalSecretProjections }
    const verification = { ...helmVerification, optionalSecretProjections }
    expect(inspect({ ...helmEvidence, report }).helmUpgrade).toMatchObject({ state: 'mismatch' })
    expect(inspect({ ...helmEvidence, verification }).helmUpgrade).toMatchObject({ state: 'mismatch' })
    const valid = inspect({ ...helmEvidence, report, verification })
    expect(valid.helmUpgrade).toMatchObject({ state: 'passed', optionalSecretProjections })
    expect(markdownReport(valid)).toContain('Optional Helm Secret projections · passed')
  })

  it('requires a verified Helm rehearsal for the selected candidate', () => {
    const auditHelm = (helm?: Parameters<typeof audit>[11], archive?: Parameters<typeof audit>[12]) =>
      audit(undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, { runId: capacityRun.id, run: capacityRun, report: measurement }, helm, archive)
    const passed = auditHelm(helmEvidence)
    expect(passed.automatedAcceptancePassed).toBe(true)
    expect(passed.helmUpgrade).toMatchObject({ state: 'passed', id: 105, previous: previousDigest, candidate: candidateDigest,
      baseline: { state: 'passed', tag: 'v0.9.0' } })
    expect(markdownReport(passed)).toContain('[Helm upgrade run 105](https://github.com/ersinkoc/WrongForm/actions/runs/105) · passed')

    const otherImage = 'sha256:' + 'd'.repeat(64)
    const changedImage = auditHelm({ ...helmEvidence, report: {
      ...helmReport, candidate: { ...helmReport.candidate, configurationDigest: otherImage },
    } })
    expect(changedImage).toMatchObject({ sourceAndCiPassed: true, automatedAcceptancePassed: false, helmUpgrade: {
      state: 'mismatch', configurationDigest: otherImage, expectedConfigurationDigest: applicationImageConfiguration,
    } })
    expect(markdownReport(changedImage)).toContain(otherImage)
    for (const archive of [{}, { ...offlineArchiveEvidence, sbom: Buffer.from('different SBOM') }]) {
      expect(auditHelm(helmEvidence, archive)).toMatchObject({
        automatedAcceptancePassed: false, helmUpgrade: { state: 'unbound', configurationDigest: applicationImageConfiguration },
      })
    }

    expect(auditHelm()).toMatchObject({ automatedAcceptancePassed: false, helmUpgrade: { state: 'missing' } })
    const differentImage = Buffer.from(candidateDigest + '\n')
    const differentAsset = { ...baselineAsset, digest: 'sha256:' + createHash('sha256').update(differentImage).digest('hex') }
    const baselines = [
      [undefined, 'missing'],
      [{ release: baselineRelease }, 'missing'],
      [{ ...baseline, release: { ...baselineRelease, draft: true } }, 'invalid'],
      [{ ...baseline, release: { ...baselineRelease, published_at: null } }, 'invalid'],
      [{ ...baseline, release: { ...baselineRelease, requestedTag: 'v1.0.0', tag_name: 'v1.0.0' } }, 'invalid'],
      [{ ...baseline, release: { ...baselineRelease, tag_name: 'v0.8.0' } }, 'mismatch'],
      [{ ...baseline, release: { ...baselineRelease, assets: [baselineAsset, baselineAsset] } }, 'invalid'],
      [{ ...baseline, image: differentImage }, 'invalid'],
      [{ release: { ...baselineRelease, assets: [differentAsset] }, image: differentImage }, 'mismatch'],
    ] as const
    for (const [proof, state] of baselines) {
      expect(auditHelm({ ...helmEvidence, ...(proof ? { baseline: proof } : { baseline: {} }) })).toMatchObject({
        automatedAcceptancePassed: false, helmUpgrade: { state: 'unbound', baseline: { state } },
      })
    }
    const cases = [
      [{ run: { ...helmRun, id: 106 } }, 'mismatch'],
      [{ run: { ...helmRun, path: run.path } }, 'mismatch'],
      [{ run: { ...helmRun, status: 'queued', conclusion: null } }, 'pending'],
      [{ run: { ...helmRun, conclusion: 'failure' } }, 'failed'],
      [{ report: undefined }, 'missing'],
      [{ verification: undefined }, 'missing'],
      [{ verification: { ...helmVerification, revision: 'd'.repeat(40) } }, 'mismatch'],
      [{ verification: { ...helmVerification, previous: 'test:latest' } }, 'invalid'],
      [{ report: { ...helmReport, candidate: helmCandidate } }, 'unbound'],
      [{ report: { ...helmReport, data: { ...helmReport.data, originalResponseRetained: false } } }, 'failed'],
      [{ report: { ...helmReport, previousPods: helmPods('old', 'wrong-image') } }, 'invalid'],
    ] as const
    for (const [change, state] of cases) {
      expect(auditHelm({ ...helmEvidence, ...change })).toMatchObject({
        sourceAndCiPassed: true, automatedAcceptancePassed: false, helmUpgrade: { state },
      })
    }
  })

  it('accepts a measured full capacity run whose checkout matches the selected candidate', () => {
    const report = auditCapacity(capacityRun, measurement)
    expect(report.sourceAndCiPassed).toBe(true)
    expect(report.automatedAcceptancePassed).toBe(true)
    expect(report.candidateAcceptancePassed).toBe(false)
    expect(report.manualAcceptance).toEqual({ passed: false, deferred: [], checks: { stripe: 'missing', iyzico: 'missing', reader: 'missing' } })
    expect(report.capacity).toMatchObject({ state: 'passed', id: 104, responses: 50_000_000 })
    expect(markdownReport(report)).toContain('[Installation capacity run 104](https://github.com/ersinkoc/WrongForm/actions/runs/104) · passed')
  })

  it('accepts a candidate regression run on top of the recorded full rehearsal', () => {
    const report = auditCapacity(capacityRun, { ...measurement, mode: 'regression', responses: 10_000_000 })
    expect(report).toMatchObject({ automatedAcceptancePassed: true, capacity: { state: 'passed', responses: 10_000_000 } })
    expect(markdownReport(report)).toContain('recorded 50,000,000 response rehearsal')
  })

  it('keeps acceptance open for absent, partial, unrelated, unsuccessful, or invalid capacity evidence', () => {
    expect(audit()).toMatchObject({ automatedAcceptancePassed: false, capacity: { state: 'missing' } })
    const cases = [
      [capacityRun, undefined, 'missing'],
      [capacityRun, { ...measurement, mode: 'smoke', organizations: 4, versions: 12, responses: 40_000,
        measuredFormResponses: 10_000 }, 'partial'],
      [capacityRun, { ...measurement, headSha: capacityRun.head_sha }, 'mismatch'],
      [{ ...capacityRun, id: 105 }, measurement, 'mismatch'],
      [{ ...capacityRun, head_branch: 'review' }, measurement, 'mismatch'],
      [{ ...capacityRun, event: 'push' }, measurement, 'mismatch'],
      [{ ...capacityRun, path: run.path }, measurement, 'mismatch'],
      [{ ...capacityRun, conclusion: 'failure' }, measurement, 'failed'],
      [{ ...capacityRun, status: 'queued', conclusion: null }, measurement, 'pending'],
      [capacityRun, { ...measurement, p95Ms: { first: 10, continuation: 30 } }, 'invalid'],
    ] as const
    for (const [workflowRun, raw, state] of cases) {
      expect(auditCapacity(workflowRun, raw)).toMatchObject({
        sourceAndCiPassed: true, automatedAcceptancePassed: false, capacity: { state },
      })
    }
  })
  beforeAll(() => {
    temporary = mkdtempSync(join(tmpdir(), 'wrongform-release-evidence-'))
    sdkDirectory = join(temporary, 'candidate')
    prepareArchiveFixture(sdkDirectory)
    qualityDirectory = join(temporary, 'quality')
    prepareQualityFixture(qualityDirectory)
    pluginDirectory = join(temporary, 'plugins')
    preparePluginFixture(pluginDirectory)
    padesDirectory = join(temporary, 'pades')
    preparePadesFixture(padesDirectory)
  })

  afterAll(() => rmSync(temporary, { recursive: true, force: true }))

  it('uses the exact candidate CI run and the completed phase markers', () => {
    const report = audit()
    expect(report.sourceAndCiPassed).toBe(true)
    expect(report.ci).toMatchObject({ url: 'https://github.com/ersinkoc/WrongForm/actions/runs/101' })
    expect(report.phase7Exit).toEqual({ passed: true, open: [] })
    expect(report.features).toHaveLength(15)
    expect(markdownReport(report)).toContain('[CI run 101](https://github.com/ersinkoc/WrongForm/actions/runs/101)')
    expect(report.nativeIos).toMatchObject({ state: 'passed', id: 103, version: '16.0', viewportWidth: 390 })
    expect(markdownReport(report)).toContain('[Native iOS Safari run 103](https://github.com/ersinkoc/WrongForm/actions/runs/103) · passed')
    expect(report.sdk).toMatchObject({ state: 'passed', version: '1.0.0', archives: {
      schema: expect.stringMatching(/^[0-9a-f]{64}$/u), engine: expect.stringMatching(/^[0-9a-f]{64}$/u),
      'plugin-sdk': expect.stringMatching(/^[0-9a-f]{64}$/u),
    } })
    expect(markdownReport(report)).toContain('`wrongform-plugin-sdk-1.0.0.tgz`')
    expect(report.quality.passed).toBe(true)
    expect(report.securityReports).toMatchObject({ passed: true, checks: {
      advisories: { state: 'passed' }, passiveHttp: { state: 'passed', metrics: { endpoints: 8 } },
      authorization: { state: 'passed', metrics: { operations: 1 } },
    } })
    expect(Object.values(report.quality.checks).map(check => check.state)).toEqual(Array<string>(6).fill('passed'))
    expect(markdownReport(report)).toContain('Candidate quality reports · passed')
    expect(report.plugins).toMatchObject({ state: 'passed', id: 102, catalog: { count: 2, kernel: '0.0.0' } })
    expect(markdownReport(report)).toContain('[Plugin compatibility run 102]')
    expect(report.pades).toMatchObject({ state: 'passed', profiles: ['PAdES-B-B', 'PAdES-B-T'], fileCount: 7 })
    expect(markdownReport(report)).toContain('PAdES evidence package · passed')
  })

  it('requires feature subtasks even when every parent is complete', () => {
    const features = phase8 + [
      '', '### P8-T01f — Retention', '- [?] Durum',
      '', '### P8-T05ee — Checkout correction', '- [ ] Durum',
      '', '### P8-T07o — Timestamping', '- [x] Durum',
      '', '### P8-T16 — Publication', '- [ ] Durum',
      '', '### P8-T16aw — Candidate checks', '- [ ] Durum',
    ].join('\n')
    const report = audit(undefined, undefined, features)
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.features).toEqual(expect.arrayContaining([
      { id: 'P8-T01f', state: 'approval' }, { id: 'P8-T05ee', state: 'open' }, { id: 'P8-T07o', state: 'passed' },
    ]))
    expect(markdownReport(report)).toContain('P8-T01f · approval')
    expect(markdownReport(report)).toContain('P8-T05ee · open')
    const completed = audit(undefined, undefined, features.replace('- [?] Durum', '- [x] Durum').replace('- [ ] Durum', '- [x] Durum'))
    expect(completed.sourceAndCiPassed).toBe(true)
    expect(completed.features).toHaveLength(18)
  })

  it('reports repeated and malformed feature subtasks as invalid', () => {
    const features = phase8 + [
      '', '### P8-T02a — Repeated', '- [x] Durum',
      '', '### P8-T02a — Repeated again', '- [x] Durum',
      '', '### P8-T02b — No status', '- Something else',
    ].join('\n')
    const report = audit(undefined, undefined, features)
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.features.filter(task => task.state !== 'passed')).toEqual([
      { id: 'P8-T02a', state: 'invalid' }, { id: 'P8-T02b', state: 'invalid' },
    ])
  })

  it('requires both Linux browser reports on the packaged PDF application image', () => {
    expect(audit()).toMatchObject({ linuxBrowsers: { state: 'passed', scenarios: 16, publishedResponses: 32,
      versions: { ...matrixVersions, ...nativeFirefoxVersions } } })
    expect(markdownReport(audit())).toContain('Linux packaged browser coverage · passed')
    const cases = [
      { matrix: undefined, firefox: nativeFirefoxReport, state: 'missing' },
      { matrix: matrixReport, firefox: undefined, state: 'missing' },
      { matrix: { ...matrixReport, results: matrixReport.results.map(result => ({ ...result, placement: 'shared' })) },
        firefox: nativeFirefoxReport, state: 'invalid' },
      { matrix: { ...matrixReport, results: browserResults({ ...matrixVersions, 'edge-previous': '157.0' }) },
        firefox: nativeFirefoxReport, state: 'gap' },
      { matrix: matrixReport, firefox: { ...nativeFirefoxReport, results: browserResults({ ...nativeFirefoxVersions, 'firefox-previous': '162.0' }) },
        state: 'gap' },
      { matrix: matrixReport, firefox: { ...nativeFirefoxReport, results: nativeFirefoxReport.results.map(result => ({ ...result, publishedResponses: 1 })) },
        state: 'invalid' },
      { matrix: matrixReport, firefox: { ...nativeFirefoxReport, imageId: images.renderer }, state: 'mismatch' },
      { matrix: { ...matrixReport, imageId: images.renderer }, firefox: { ...nativeFirefoxReport, imageId: images.renderer }, state: 'mismatch' },
    ] as const
    cases.forEach(({ matrix, firefox, state }, index) => {
      const directory = join(temporary, `linux-browser-case-${index}`)
      prepareQualityFixture(directory)
      for (const [file, contents] of [['wrongform-company-browsers.json', matrix], ['wrongform-native-firefox.json', firefox]] as const) {
        const path = join(directory, file)
        if (contents === undefined) unlinkSync(path)
        else writeFileSync(path, JSON.stringify(contents))
      }
      expect(audit([run], phase7, phase8, reports, sdkDirectory, directory)).toMatchObject({
        ci: { state: 'passed' }, sourceAndCiPassed: false, linuxBrowsers: { state },
      })
    })
  })

  it('joins portable Docker image IDs only for the same verified CI application archive', () => {
    const proof = { headSha: candidate, ciRunId: run.id, archiveSha256: 'c'.repeat(64), preparedImageId: images.application,
      loadedImageId: images.application }
    const browserId = 'sha256:' + 'd'.repeat(64)
    const browserProof = { ...proof, loadedImageId: browserId }
    const matrix = { ...matrixReport, imageId: browserId, applicationArchive: browserProof }
    const firefox = { ...nativeFirefoxReport, imageId: browserId, applicationArchive: browserProof }
    const directory = join(temporary, 'portable-linux-browser-image')
    prepareQualityFixture(directory, { 'wrongform-automatic-pdf-latency': { applicationArchive: proof } })
    writeFileSync(join(directory, 'wrongform-company-browsers.json'), JSON.stringify(matrix))
    const features = phase8 + '\n\n### P8-T16aj — Portable image proof\n- [x] Durum\n'
    const check = () => audit([run], phase7, features, reports, sdkDirectory, directory)
    const cases = [
      [firefox, 'passed'],
      [{ ...firefox, applicationArchive: undefined }, 'mismatch'],
      [{ ...firefox, imageId: images.application }, 'mismatch'],
      [{ ...firefox, applicationArchive: { ...browserProof, archiveSha256: 'e'.repeat(64) } }, 'mismatch'],
      [{ ...firefox, applicationArchive: { ...browserProof, preparedImageId: browserId } }, 'mismatch'],
      [{ ...firefox, applicationArchive: { ...browserProof, headSha: 'f'.repeat(40) } }, 'mismatch'],
      [{ ...firefox, applicationArchive: { ...browserProof, ciRunId: run.id + 1 } }, 'mismatch'],
      [{ ...firefox, applicationArchive: { ...browserProof, archiveSha256: 'invalid' } }, 'invalid'],
    ] as const
    for (const [report, state] of cases) {
      writeFileSync(join(directory, 'wrongform-native-firefox.json'), JSON.stringify(report))
      expect(check()).toMatchObject({ quality: { passed: true }, linuxBrowsers: { state } })
    }
    const legacy = join(temporary, 'legacy-linux-browser-image')
    prepareQualityFixture(legacy)
    expect(audit([run], phase7, features, reports, sdkDirectory, legacy).linuxBrowsers.state).toBe('mismatch')
    expect(audit([run], phase7, phase8, reports, sdkDirectory, legacy).linuxBrowsers.state).toBe('passed')
  })

  it('requires all security reports from the candidate and checks their contents', () => {
    const auditSecurity = (checks: CandidateSecurityReports) => audit([run], phase7, phase8, reports, sdkDirectory,
      qualityDirectory, pluginDirectory, padesDirectory, iosEvidence, checks)
    const missing = auditSecurity({})
    expect(missing.securityReports.checks.authorization.state).toBe('missing')
    expect(missing.sourceAndCiPassed).toBe(false)
    const rejected = prepareSecurityFixture({
      advisories: { metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high: 0, critical: 0 } } },
      passiveHttp: { ciRunId: 99 },
      authorization: { operations: [{ ...securityReports.authorization.operations[0], evidence: [] }] },
    })
    const report = auditSecurity(rejected)
    expect(report.securityReports.checks).toMatchObject({
      advisories: { state: 'failed' }, passiveHttp: { state: 'mismatch' }, authorization: { state: 'failed' },
    })
    expect(report.sourceAndCiPassed).toBe(false)
    expect(markdownReport(report)).toContain('Candidate security reports · open')
  })

  it('checks authorization coverage against the complete packaged route inventory', () => {
    const auditSecurity = (checks: CandidateSecurityReports) => audit([run], phase7, phase8, reports, sdkDirectory,
      qualityDirectory, pluginDirectory, padesDirectory, iosEvidence, checks)
    const fixture = prepareSecurityFixture()
    const path = '/api/v1/invitations/accept'
    const operation = { operationId: 'acceptTenantInvitationWithProof', 'x-wrongform-authentication': 'none' }
    const additional = { get: { operationId: 'packagedButMissing', 'x-wrongform-authentication': 'required' } }
    expect(auditSecurity(fixture).securityReports.checks.authorization.state).toBe('passed')
    expect(auditSecurity({ ...fixture, packagedOpenApi: undefined }).securityReports.checks.authorization.state).toBe('missing')
    for (const paths of [
      { [path]: { post: operation }, '/other-packaged-operation': additional },
      { [path]: { put: operation } },
      { '/api/v1/other-invitation-path': { post: operation } },
      { [path]: { post: { ...operation, 'x-wrongform-authentication': 'required' } } },
    ]) {
      const report = auditSecurity({ ...fixture, packagedOpenApi: { openapi: '3.1.0', paths } })
      expect(report.securityReports.checks.authorization.state).toBe('mismatch')
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('requires a completed main iOS run and its own mobile journey report', () => {
    const auditIos = (response: unknown, report?: unknown) =>
      audit([run], phase7, phase8, reports, sdkDirectory, qualityDirectory, pluginDirectory, padesDirectory, { response, report })
    const cases = [
      [[], iosReport, 'missing'],
      [[{ ...iosRun, status: 'in_progress', conclusion: null }], iosReport, 'pending'],
      [[{ ...iosRun, conclusion: 'failure' }], iosReport, 'failed'],
      [[{ ...iosRun, head_branch: 'other' }], iosReport, 'mismatch'],
      [[{ ...iosRun, head_sha: 'b'.repeat(40) }], iosReport, 'mismatch'],
      [[{ ...iosRun, path: '.github/workflows/ci.yml' }], iosReport, 'mismatch'],
      [[{ ...iosRun, event: 'pull_request' }], iosReport, 'mismatch'],
      [[iosRun], undefined, 'missing'],
      [[iosRun], { ...iosReport, headSha: 'b'.repeat(40) }, 'invalid'],
      [[iosRun], { ...iosReport, ciRunId: run.id }, 'invalid'],
      [[iosRun], { ...iosReport, platform: 'darwin' }, 'invalid'],
      [[iosRun], { ...iosReport, platformVersion: '17.0' }, 'invalid'],
      [[iosRun], { ...iosReport, viewportWidth: 431 }, 'invalid'],
      [[iosRun], { ...iosReport, attachmentSelection: 'native-file-input' }, 'invalid'],
      [[iosRun], { ...iosReport, publishedResponses: 0 }, 'invalid'],
    ] as const
    for (const [workflow_runs, journey, state] of cases) {
      const report = auditIos({ workflow_runs }, journey)
      expect(report.nativeIos.state).toBe(state)
      expect(report.sourceAndCiPassed).toBe(false)
    }
    expect(auditIos({ workflow_runs: [{ ...iosRun, event: 'push' }] }, iosReport).sourceAndCiPassed).toBe(true)
    expect(auditIos(null, iosReport).nativeIos.state).toBe('invalid')
  })

  it('selects the latest iOS run that was not cancelled and keeps newer failures visible', () => {
    const cancelled = { ...iosRun, id: 106, conclusion: 'cancelled' }
    const push = { ...iosRun, event: 'push' }
    const auditIos = (workflow_runs: unknown[], report: unknown = iosReport) =>
      audit([run], phase7, phase8, reports, sdkDirectory, qualityDirectory, pluginDirectory, padesDirectory,
        { response: { workflow_runs }, report }).nativeIos
    expect(auditIos([cancelled, push])).toMatchObject({ state: 'passed', id: push.id })
    expect(auditIos([cancelled, push], { ...iosReport, ciRunId: cancelled.id })).toMatchObject({ state: 'invalid', id: push.id })
    expect(auditIos([cancelled])).toMatchObject({ state: 'cancelled', id: cancelled.id })
    expect(auditIos([cancelled, { ...iosRun, id: 104, conclusion: 'failure' }, push])).toMatchObject({ state: 'failed', id: 104 })
    expect(auditIos([cancelled, { ...iosRun, id: 104, status: 'in_progress', conclusion: null }, push]))
      .toMatchObject({ state: 'pending', id: 104 })
  })

  it('requires both PAdES profiles and the exact files from the candidate run', () => {
    const auditPades = (directory: string) => audit([run], phase7, phase8, reports, sdkDirectory, qualityDirectory, pluginDirectory, directory)
    const missing = auditPades(join(temporary, 'absent-pades'))
    expect(missing.pades.state).toBe('missing')
    expect(missing.sourceAndCiPassed).toBe(false)
    const otherCommit = join(temporary, 'pades-wrong-commit')
    preparePadesFixture(otherCommit, { commit: 'b'.repeat(40) })
    const otherRun = join(temporary, 'pades-wrong-run')
    preparePadesFixture(otherRun, { ciRunId: 99 })
    const altered = join(temporary, 'pades-altered')
    preparePadesFixture(altered)
    writeFileSync(join(altered, 'rsa-bb.pdf'), 'Different PDF bytes')
    const missingCertificate = join(temporary, 'pades-missing-certificate')
    preparePadesFixture(missingCertificate)
    unlinkSync(join(missingCertificate, 'rsa-bt-timestamp-authority.cer'))
    const extra = join(temporary, 'pades-extra')
    preparePadesFixture(extra)
    writeFileSync(join(extra, 'unexpected.pem'), 'Unrequested fixture file')
    const duplicate = join(temporary, 'pades-duplicate-profile')
    const original = preparePadesFixture(duplicate)
    writeFileSync(join(duplicate, 'manifest.json'), JSON.stringify({ ...original, samples: [original.samples[0], original.samples[0]] }))
    const linked = join(temporary, 'pades-linked-file')
    preparePadesFixture(linked)
    unlinkSync(join(linked, 'rsa-bb.pdf'))
    symlinkSync(join(padesDirectory, 'rsa-bb.pdf'), join(linked, 'rsa-bb.pdf'))
    const badVerification = join(temporary, 'pades-bad-verification')
    const failed = preparePadesFixture(badVerification)
    const signed = failed.samples[0]!
    writeFileSync(join(badVerification, 'manifest.json'), JSON.stringify({ ...failed, samples: [
      { ...signed, pdfsig: { ...signed.pdfsig, modified: signed.pdfsig.signed } }, failed.samples[1],
    ] }))
    for (const directory of [otherCommit, otherRun, altered, missingCertificate, extra, duplicate, linked, badVerification]) {
      const report = auditPades(directory)
      expect(report.pades.state).toBe('invalid')
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('checks both Reader profiles against the verified manifest and certificate bytes', () => {
    const certificateFiles = ['rsa-bb-signer.cer', 'rsa-bt-signer.cer', 'rsa-bt-timestamp-authority.cer']
    const pem = readFileSync(new URL('./fixtures/pades-reader-certificates.pem', import.meta.url), 'utf8')
    const fixtureCertificates = pem.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/gu) ?? []
    expect(fixtureCertificates).toHaveLength(certificateFiles.length)
    const validity = fixtureCertificates.map(certificate => new X509Certificate(certificate))
    const certificates = new Map(certificateFiles.map((file, index) => [file, validity[index]!.raw]))
    const validFrom = Math.max(...validity.map(certificate => certificate.validFromDate.getTime()))
    const validTo = Math.min(...validity.map(certificate => certificate.validToDate.getTime()))
    const generatedAt = new Date(validFrom - 60_000).toISOString()
    const readerDirectory = join(temporary, 'reader-certificates')
    preparePadesFixture(readerDirectory, { generatedAt }, certificates)
    const digest = (file: string, directory = readerDirectory) =>
      createHash('sha256').update(readFileSync(join(directory, file))).digest('hex')
    const observed = { signatureValid: true, signerTrusted: true, appearanceVisible: true, modifiedRejected: true }
    const review = {
      version: 1, commit: candidate, ciRunId: run.id, manifestSha256: digest('manifest.json'),
      reviewedAt: new Date(validFrom + 1_000).toISOString(), readerVersion: '2025.001.001', os: 'Windows fixture',
      bb: { ...observed, signerFingerprintSha256: digest('rsa-bb-signer.cer') },
      bt: { ...observed, signerFingerprintSha256: digest('rsa-bt-signer.cer'), timestampValid: true,
        timestampAuthorityFingerprintSha256: digest('rsa-bt-timestamp-authority.cer').match(/../gu)?.join(':').toUpperCase() },
    }
    const check = (input: unknown, directory = readerDirectory) => verifyPadesEvidence(directory, candidate, run.id, { input })
    expect(verifyPadesEvidence(readerDirectory, candidate, run.id)).not.toHaveProperty('reader')
    expect(check(review)).toMatchObject({ state: 'passed', reader: { state: 'passed', commit: candidate, ciRunId: run.id,
      manifestSha256: review.manifestSha256,
      reviewedAt: review.reviewedAt, readerVersion: review.readerVersion, os: review.os } })

    function payment(provider: 'stripe' | 'iyzico', amountMinor: number, currency: string) {
      return {
        provider, mode: 'sandbox', headSha: candidate, sourceClean: true, completedAt: '2026-03-16T08:30:12.000Z',
        unpaidStatus: 402, changedPriceStatus: 402, storedResponses: 1,
        payment: { amountMinor, currency, refundedMinor: amountMinor, status: 'refunded' },
        refunds: [125, amountMinor - 125].map(amount => ({ amountMinor: amount, currency, status: 'succeeded' })),
      }
    }
    const stripe = payment('stripe', 500, 'EUR')
    const iyzico = payment('iyzico', 525, 'TRY')
    const checks = { stripe, iyzico, reader: review }
    const inspect = (manualEvidence: unknown, pades = readerDirectory, capacity = measurement, version?: string) =>
      audit(undefined, undefined, undefined, undefined, undefined, undefined, undefined, pades,
        undefined, undefined, { runId: capacityRun.id, run: capacityRun, report: capacity }, helmEvidence, undefined, manualEvidence, undefined, version)
    const accepted = inspect(checks)
    expect(accepted).toMatchObject({ automatedAcceptancePassed: true, candidateAcceptancePassed: true,
      manualAcceptance: { passed: true, checks: { stripe: 'passed', iyzico: 'passed', reader: 'passed' } } })
    expect(markdownReport(accepted)).toContain('Candidate acceptance passed.')
    expect(markdownReport(accepted)).not.toContain(review.os)
    for (const [evidence, expected] of [
      [{ stripe, reader: review }, { iyzico: 'missing' }],
      [{ ...checks, stripe: { ...stripe, headSha: 'b'.repeat(40) } }, { stripe: 'mismatch' }],
      [{ ...checks, stripe: { ...stripe, mode: 'recorded' } }, { stripe: 'invalid' }],
      [{ ...checks, iyzico: { ...iyzico, storedResponses: 2 } }, { iyzico: 'failed' }],
      [{ ...checks, reader: { ...review, ciRunId: 99 } }, { reader: 'mismatch' }],
      [{ ...checks, reader: { ...review, bt: { ...review.bt, timestampValid: false } } }, { reader: 'failed' }],
      [null, { stripe: 'invalid', iyzico: 'invalid', reader: 'invalid' }],
    ] as const) {
      expect(inspect(evidence)).toMatchObject({ automatedAcceptancePassed: true, candidateAcceptancePassed: false,
        manualAcceptance: { passed: false, checks: expected } })
    }
    expect(inspect(checks, join(temporary, 'missing-pades-for-manual-review'))).toMatchObject({
      candidateAcceptancePassed: false, manualAcceptance: { checks: { reader: 'unverified' } },
    })
    expect(inspect(checks, readerDirectory, { ...measurement, sourceClean: false })).toMatchObject({
      candidateAcceptancePassed: false, automatedAcceptancePassed: false, manualAcceptance: { passed: true },
    })

    const deferred = inspect({}, undefined, undefined, '1.0.0')
    expect(deferred).toMatchObject({ candidateAcceptancePassed: true,
      manualAcceptance: { passed: false, deferred: ['stripe', 'iyzico', 'reader'], checks: { stripe: 'missing' } } })
    expect(markdownReport(deferred)).toContain('Deferred for this release · stripe, iyzico, reader')
    expect(inspect({ stripe }, undefined, undefined, '1.0.0')).toMatchObject({ candidateAcceptancePassed: true,
      manualAcceptance: { deferred: ['iyzico', 'reader'] } })
    for (const version of ['0.9.0', '1.0.0-rc.1', '1.0.1', '1.1.0']) {
      expect(inspect({}, undefined, undefined, version)).toMatchObject({ candidateAcceptancePassed: false, manualAcceptance: { deferred: [] } })
    }
    for (const evidence of [null, { stripe: { ...stripe, storedResponses: 2 } }, { iyzico: { ...iyzico, headSha: 'b'.repeat(40) } }]) {
      expect(inspect(evidence, undefined, undefined, '1.0.0').candidateAcceptancePassed).toBe(false)
    }
    expect(inspect({}, undefined, { ...measurement, sourceClean: false }, '1.0.0').candidateAcceptancePassed).toBe(false)

    for (const mismatch of [{ commit: 'b'.repeat(40) }, { ciRunId: run.id + 1 }, { manifestSha256: '0'.repeat(64) },
      { bb: { ...review.bb, signerFingerprintSha256: review.bt.signerFingerprintSha256 } },
      { bt: { ...review.bt, timestampAuthorityFingerprintSha256: review.bt.signerFingerprintSha256 } }]) {
      expect(check({ ...review, ...mismatch })).toMatchObject({ state: 'passed', reader: { state: 'mismatch' } })
    }
    for (const failed of [{ bb: { ...review.bb, modifiedRejected: false } }, { bt: { ...review.bt, timestampValid: false } },
      { bt: { ...review.bt, signerTrusted: false } }, { bb: { ...review.bb, appearanceVisible: false } },
      { reviewedAt: new Date(validFrom - 1).toISOString() }, { reviewedAt: new Date(validTo + 1).toISOString() }]) {
      expect(check({ ...review, ...failed })).toMatchObject({ state: 'passed', reader: { state: 'failed' } })
    }
    for (const invalid of [{ reviewedAt: new Date(validFrom - 60_001).toISOString() }, { reviewedAt: '2026-02-31T08:40:00.000Z' },
      { bt: review.bb }, { readerVersion: '' }]) {
      expect(check({ ...review, ...invalid })).toMatchObject({ state: 'passed', reader: { state: 'invalid' } })
    }

    const invalidCertificate = join(temporary, 'reader-with-invalid-certificate')
    const certificate = 'rsa-bt-timestamp-authority.cer'
    preparePadesFixture(invalidCertificate, { generatedAt },
      new Map(certificates).set(certificate, Buffer.from('not a certificate')))
    expect(check({ ...review, manifestSha256: digest('manifest.json', invalidCertificate),
      bt: { ...review.bt, timestampAuthorityFingerprintSha256: digest(certificate, invalidCertificate) } }, invalidCertificate))
      .toMatchObject({ state: 'passed', reader: { state: 'invalid' } })

    const changed = join(temporary, 'reader-with-changed-comparison')
    preparePadesFixture(changed, { generatedAt }, certificates)
    writeFileSync(join(changed, 'rsa-bt-modified.pdf'), 'Different comparison PDF')
    expect(check(review, changed)).toEqual({ state: 'invalid' })
  })

  it('accepts a nominated native iOS run only for its reported checkout and journey', () => {
    const manual = { ...iosRun, head_sha: 'b'.repeat(40) }
    const inspect = (workflow: unknown = manual, report: unknown = iosReport, runId = manual.id) => inspectReadiness({
      candidate, repository, phase7, phase8, response: { workflow_runs: [run] },
      nativeIos: { manualRun: { runId, run: workflow }, report },
    }).nativeIos
    expect(inspect()).toMatchObject({ state: 'passed', id: manual.id, viewportWidth: 390 })
    expect(inspect({ ...manual, head_branch: 'other' }).state).toBe('mismatch')
    expect(inspect({ ...manual, path: run.path }).state).toBe('mismatch')
    expect(inspect({ ...manual, event: 'push' }).state).toBe('mismatch')
    expect(inspect({ ...manual, status: 'queued', conclusion: null }).state).toBe('pending')
    expect(inspect({ ...manual, conclusion: 'failure' }).state).toBe('failed')
    expect(inspect(manual, iosReport, 890).state).toBe('mismatch')
    expect(inspect(manual, { ...iosReport, headSha: manual.head_sha }).state).toBe('invalid')
    expect(inspect(manual, { ...iosReport, ciRunId: run.id }).state).toBe('invalid')
    expect(inspect(manual, { ...iosReport, publishedResponses: 0 }).state).toBe('invalid')
  })

  it('requires a completed plugin run on the candidate and a catalog for that run', () => {
    const auditPlugins = (directory: string) => audit([run], phase7, phase8, reports, sdkDirectory, qualityDirectory, directory)
    expect(auditPlugins(join(temporary, 'missing-plugins')).plugins.state).toBe('missing')
    for (const [label, workflowRun, state] of [
      ['pending', { ...pluginRun, status: 'in_progress' }, 'pending'],
      ['failed', { ...pluginRun, conclusion: 'failure' }, 'failed'],
      ['foreign', { ...pluginRun, head_sha: 'b'.repeat(40) }, 'mismatch'],
      ['wrong-path', run, 'mismatch'],
      ['wrong-id', { ...pluginRun, id: 103 }, 'mismatch'],
    ] as const) {
      const directory = join(temporary, `plugins-${label}`)
      preparePluginFixture(directory, workflowRun)
      const report = auditPlugins(directory)
      expect(report.plugins.state).toBe(state)
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('accepts a nominated manual plugin run only with evidence from the selected checkout', () => {
    const manual = { ...pluginRun, head_sha: 'b'.repeat(40) }
    const directory = join(temporary, 'plugins-historical-candidate')
    preparePluginFixture(directory, manual)
    const inspect = (workflow: unknown = manual, runId = manual.id, artifact = directory) => inspectReadiness({
      candidate, repository, phase7, phase8, response: { workflow_runs: [run] },
      pluginEvidence: { directory: artifact, inventory: pluginInventory, manualRun: { runId, run: workflow } },
    }).plugins
    expect(inspect()).toMatchObject({ state: 'passed', id: manual.id, catalog: { count: 2 } })
    expect(inspect({ ...manual, head_branch: 'patch' }).state).toBe('mismatch')
    expect(inspect({ ...manual, path: run.path }).state).toBe('mismatch')
    expect(inspect({ ...manual, event: 'schedule' }).state).toBe('mismatch')
    expect(inspect({ ...manual, status: 'queued', conclusion: null }).state).toBe('pending')
    expect(inspect({ ...manual, conclusion: 'failure' }).state).toBe('failed')
    expect(inspect(manual, 890).state).toBe('mismatch')
    const wrongCheckout = join(temporary, 'plugins-different-checkout')
    preparePluginFixture(wrongCheckout, manual, pluginItems, { headSha: manual.head_sha })
    expect(inspect(manual, manual.id, wrongCheckout)).toMatchObject({ state: 'mismatch', catalog: { state: 'mismatch' } })
  })

  it('checks the catalog bytes, complete candidate inventory and every conformance result', () => {
    const first = pluginItems[0]!
    const second = pluginItems[1]!
    for (const [label, items, state] of [
      ['short', [first], 'mismatch'],
      ['duplicate', [first, first], 'mismatch'],
      ['wrong-version', [first, { ...second, version: '1.0.0' }], 'mismatch'],
      ['not-compatible', [first, { ...second, compatible: false }], 'failed'],
    ] as const) {
      const directory = join(temporary, `catalog-${label}`)
      preparePluginFixture(directory, pluginRun, [...items])
      expect(audit([run], phase7, phase8, reports, sdkDirectory, qualityDirectory, directory).plugins.state).toBe(state)
    }
    const directory = join(temporary, 'catalog-altered')
    preparePluginFixture(directory, pluginRun, pluginItems, { catalogSha256: '0'.repeat(64) })
    expect(audit([run], phase7, phase8, reports, sdkDirectory, qualityDirectory, directory).plugins.state).toBe('invalid')
  })

  it('fails candidate readiness for missing, malformed or misattributed quality reports', () => {
    const changed = join(temporary, 'invalid-quality')
    prepareQualityFixture(changed, {
      'wrongform-runtime-quality': { headSha: 'b'.repeat(40) },
      'wrongform-submission-latency': { ciRunId: 99 },
      'wrongform-engine-timing': { results: qualityFixtures['wrongform-engine-timing'].results.slice(0, 1) },
    })
    unlinkSync(join(changed, 'wrongform-automatic-pdf-latency.json'))
    writeFileSync(join(changed, 'wrongform-packaged-localization.json'), 'invalid JSON')
    const report = audit([run], phase7, phase8, reports, sdkDirectory, changed)
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.quality.checks).toMatchObject({ runtime: { state: 'mismatch' }, submission: { state: 'mismatch' },
      engine: { state: 'invalid' }, localization: { state: 'invalid' }, pdf: { state: 'missing' } })
  })

  it('recomputes percentiles and rejects measurements at the limit', () => {
    const changed = join(temporary, 'failed-quality')
    prepareQualityFixture(changed, {
      'wrongform-runtime-quality': { runtimeGzipBytes: 120_000 },
      'wrongform-submission-latency': { submissionP95Ms: 12 },
      'wrongform-automatic-pdf-latency': { samplesMs: Array<number>(20).fill(3000), p95Ms: 3000 },
      'wrongform-engine-timing': { results: qualityFixtures['wrongform-engine-timing'].results.map(result => ({
        ...result, reevaluation: { samplesMs: Array<number>(11).fill(5), medianMs: 5 },
      })) },
    })
    const report = audit([run], phase7, phase8, reports, sdkDirectory, changed)
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.quality.checks).toMatchObject({ runtime: { state: 'failed' }, engine: { state: 'failed' },
      submission: { state: 'invalid' }, pdf: { state: 'failed' } })
  })

  it('requires and recomputes the expanded submission evidence for new candidates', () => {
    const expandedPhase = phase8 + '\n### P8-T16ao — Expanded submission measurement\n- [x] Durum\n'
    function inspect(label: string, override: object = {}) {
      const directory = join(temporary, `submission-${label}`)
      prepareQualityFixture(directory, { 'wrongform-submission-latency': override })
      return audit([run], phase7, expandedPhase, reports, sdkDirectory, directory).quality.checks.submission
    }

    expect(inspect('old-format').state).toBe('invalid')
    const expanded = {
      samples: 60, respondents: 4, warmupSubmissions: 4, acceptedSubmissions: 64,
      samplesMs: [...Array<number>(57).fill(95), 305, 312, 350], submissionP95Ms: 95,
    }
    expect(inspect('complete', expanded)).toMatchObject({ state: 'passed', metrics: { p95Ms: 95, samples: 60 } })
    expect(inspect('incomplete', { ...expanded, samplesMs: expanded.samplesMs.slice(1) }).state).toBe('invalid')
    expect(inspect('wrong-count', { ...expanded, acceptedSubmissions: 63 }).state).toBe('invalid')
    expect(inspect('wrong-percentile', { ...expanded, submissionP95Ms: 305 }).state).toBe('invalid')
    expect(inspect('over-budget', { ...expanded, samplesMs: [...Array<number>(56).fill(95), 300, 305, 312, 350],
      submissionP95Ms: 300 }).state).toBe('failed')
  })

  it('requires complete browser coverage and consistent deployment images', () => {
    const accessibility = qualityFixtures['wrongform-packaged-accessibility']
    const localization = qualityFixtures['wrongform-packaged-localization']
    const changed = join(temporary, 'mismatched-images')
    prepareQualityFixture(changed, {
      'wrongform-packaged-accessibility': { imageId: 'sha256:' + 'c'.repeat(64) },
      'wrongform-packaged-localization': { images: { ...images, renderer: 'sha256:' + 'd'.repeat(64) } },
    })
    const mismatch = audit([run], phase7, phase8, reports, sdkDirectory, changed)
    expect(mismatch.sourceAndCiPassed).toBe(false)
    expect(mismatch.quality.checks).toMatchObject({ accessibility: { state: 'mismatch' }, localization: { state: 'mismatch' } })

    const partial = join(temporary, 'incomplete-browser-coverage')
    prepareQualityFixture(partial, {
      'wrongform-packaged-accessibility': { results: Array.from({ length: 24 }, () => accessibility.results[0]) },
      'wrongform-packaged-localization': { forms: localization.forms.map(form => ({ ...form, firstX: form.secondX })) },
    })
    const incomplete = audit([run], phase7, phase8, reports, sdkDirectory, partial)
    expect(incomplete.sourceAndCiPassed).toBe(false)
    expect(incomplete.quality.checks).toMatchObject({ accessibility: { state: 'invalid' }, localization: { state: 'failed' } })
  })

  it('binds accessibility and PDF across runners to the same verified CI archive', () => {
    const pdfArchive = {
      headSha: candidate, ciRunId: run.id, archiveSha256: 'a'.repeat(64),
      preparedImageId: images.application, loadedImageId: images.application,
    }
    const otherImage = 'sha256:' + 'c'.repeat(64)
    const accessibilityArchive = { ...pdfArchive, loadedImageId: otherImage }
    const currentFeatures = phase8 + '\n\n### P8-T16at — Accessibility archive\n- [x] Durum\n'
    function inspect(name: string, accessibility: object, pdf: object = { applicationArchive: pdfArchive }, features = currentFeatures) {
      const directory = join(temporary, name)
      prepareQualityFixture(directory, { 'wrongform-packaged-accessibility': accessibility, 'wrongform-automatic-pdf-latency': pdf })
      return audit([run], phase7, features, reports, sdkDirectory, directory).quality.checks.accessibility.state
    }
    expect(inspect('accessibility-archive-portable', { imageId: otherImage, applicationArchive: accessibilityArchive })).toBe('passed')
    expect(inspect('accessibility-archive-legacy', {}, { applicationArchive: pdfArchive }, phase8)).toBe('passed')
    expect(inspect('accessibility-archive-missing', {})).toBe('mismatch')
    expect(inspect('accessibility-archive-pdf-missing', { applicationArchive: pdfArchive }, {})).toBe('mismatch')
    expect(inspect('accessibility-archive-pdf-image', { applicationArchive: pdfArchive }, {
      applicationArchive: { ...pdfArchive, loadedImageId: otherImage },
    })).toBe('mismatch')
    for (const [name, changed] of Object.entries({
      digest: { archiveSha256: 'd'.repeat(64) },
      preparedImage: { preparedImageId: otherImage },
      localImage: { loadedImageId: images.application },
      candidate: { headSha: 'e'.repeat(40) },
      run: { ciRunId: run.id + 1 },
    })) {
      expect(inspect('accessibility-archive-' + name, {
        imageId: otherImage, applicationArchive: { ...accessibilityArchive, ...changed },
      })).toBe('mismatch')
    }
  })

  it('checks complete and consistent 320-pixel measurements in packaged accessibility reports', () => {
    const accessibility = qualityFixtures['wrongform-packaged-accessibility']
    const reflow = accessibility.results.filter(result => result.width === 390).map(({ placement, stage }) =>
      ({ placement, stage, viewportWidth: 320, clientWidth: 315, scrollWidth: 315 }))
    const [first, ...others] = reflow
    const inspect = (name: string, evidence?: unknown, features = phase8) => {
      const directory = join(temporary, name)
      prepareQualityFixture(directory, { 'wrongform-packaged-accessibility': evidence === undefined ? {} : { reflow: evidence } })
      return audit([run], phase7, features, reports, sdkDirectory, directory).quality.checks.accessibility
    }
    const legacy = inspect('reflow-legacy')
    expect(legacy).toMatchObject({ state: 'passed', metrics: { scenarios: 24 } })
    expect(legacy.metrics).not.toHaveProperty('reflowScenarios')
    const currentFeatures = phase8 + '\n\n### P8-T16ag — Reflow\n- [x] Durum\n'
    expect(inspect('reflow-required', undefined, currentFeatures).state).toBe('invalid')
    expect(inspect('reflow-complete', reflow, currentFeatures))
      .toMatchObject({ state: 'passed', metrics: { reflowScenarios: 12, reflowOverflows: 0 } })
    expect(inspect('reflow-overflow', [{ ...first, scrollWidth: 316 }, ...others]))
      .toMatchObject({ state: 'failed', metrics: { reflowScenarios: 12, reflowOverflows: 1 } })
    expect(inspect('reflow-invalid-width', [{ ...first, scrollWidth: 310 }, ...others]).state).toBe('invalid')
    expect(inspect('reflow-missing-scenario', others).state).toBe('invalid')
    expect(inspect('reflow-repeated-scenario', [...others, others[0]]).state).toBe('invalid')
  })

  it('requires a packaged certificate replacement and signed PDF proof for current candidates', () => {
    const signing = { validUploadStatus: 204, expiredReplacementStatus: 422, originalCertificateSigned: true,
      popplerSignatureValid: true, documentSha256: 'a'.repeat(64) }
    const currentFeatures = phase8 + '\n\n### P8-T07p — Packaged signing\n- [x] Durum\n'
    function inspect(name: string, evidence?: unknown, features = currentFeatures) {
      const directory = join(temporary, name)
      prepareQualityFixture(directory, { 'wrongform-automatic-pdf-latency': evidence === undefined ? {} : { signing: evidence } })
      return audit([run], phase7, features, reports, sdkDirectory, directory).quality.checks.pdf
    }
    expect(inspect('signing-legacy', undefined, phase8)).toMatchObject({ state: 'passed' })
    expect(inspect('signing-required')).toMatchObject({ state: 'invalid' })
    expect(inspect('signing-complete', signing)).toMatchObject({ state: 'passed', metrics: { signedDocuments: 1 } })
    expect(inspect('signing-overwritten', { ...signing, expiredReplacementStatus: 204 })).toMatchObject({ state: 'invalid' })
    expect(inspect('signing-wrong-identity', { ...signing, originalCertificateSigned: false })).toMatchObject({ state: 'invalid' })
    expect(inspect('signing-unverified', { ...signing, popplerSignatureValid: false })).toMatchObject({ state: 'invalid' })
    expect(inspect('signing-without-digest', { ...signing, documentSha256: '' })).toMatchObject({ state: 'invalid' })
  })

  it('requires all three SDK archives from the selected CI run and verifies their bytes', () => {
    const auditSdk = (directory: string) => audit([run], phase7, phase8, reports, directory)
    expect(auditSdk(join(temporary, 'absent')).sdk.state).toBe('missing')
    expect(auditSdk(join(temporary, 'absent')).sourceAndCiPassed).toBe(false)
    const otherCommit = join(temporary, 'other-commit')
    prepareArchiveFixture(otherCommit, 'b'.repeat(40))
    const otherRun = join(temporary, 'other-run')
    prepareArchiveFixture(otherRun, candidate, 102)
    const altered = join(temporary, 'altered')
    prepareArchiveFixture(altered)
    writeFileSync(join(altered, 'wrongform-schema-1.0.0.tgz'), 'different archive bytes')
    const incomplete = join(temporary, 'incomplete')
    prepareArchiveFixture(incomplete)
    unlinkSync(join(incomplete, 'wrongform-engine-1.0.0.tgz'))
    const corrupt = join(temporary, 'corrupt-manifest')
    prepareArchiveFixture(corrupt)
    writeFileSync(join(corrupt, 'sdk-release.json'), '{}')
    for (const directory of [otherCommit, otherRun, altered, incomplete, corrupt]) {
      const report = auditSdk(directory)
      expect(report.sdk.state).toBe('invalid')
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('reports the verified desktop Safari versions and accepts either architecture order', () => {
    const report = audit([run], phase7, phase8, {
      arm64: { ...reports.arm64, version: '26.6' }, x64: { ...reports.x64, version: '27.2' },
    })
    expect(report.sourceAndCiPassed).toBe(true)
    expect(report.desktopSafari.state).toBe('passed')
    expect(markdownReport(report)).toContain('arm64 Safari 26.6 (macOS 26.4)')
  })

  it('accepts one hosted major only with both inventory probes and reports the missing major', () => {
    const arm = { headSha: candidate, ciRunId: run.id, runner: 'macos-15', version: '27.1' }
    const intel = { ...arm, runner: 'macos-26-intel', version: '27.2' }
    const single = { ...reports, x64: { ...reports.x64, version: '27.2' }, 'macos-15': arm, 'macos-26-intel': intel }
    const check = (bundle: unknown) => audit([run], phase7, phase8, bundle)
    const accepted = check(single)
    expect(accepted.sourceAndCiPassed).toBe(true)
    expect(accepted.desktopSafari).toMatchObject({ state: 'passed', missingMajor: 26 })
    expect(markdownReport(accepted)).toContain('Safari 26 coverage gap')
    for (const version of ['26.6', '28.0', '25.3']) {
      expect(check({ ...single, 'macos-15': { ...arm, version } }).desktopSafari.state).toBe('gap')
    }
    expect(check({ ...single, 'macos-15': undefined }).desktopSafari.state).toBe('gap')
    for (const patch of [{ ciRunId: 99 }, { headSha: 'b'.repeat(40) }, { runner: 'macos-15' }, { version: 'bad' }]) {
      expect(check({ ...single, 'macos-26-intel': { ...intel, ...patch } }).desktopSafari.state).toBe('invalid')
    }
    expect(check({ ...single, x64: reports.x64 }).desktopSafari.state).toBe('passed')
    expect(check({ ...single, x64: undefined }).desktopSafari.state).toBe('missing')
  })

  it('reports a coverage gap even when both native Safari jobs passed', () => {
    for (const version of ['27.1', '25.3']) {
      const report = audit([run], phase7, phase8, { ...reports, x64: { ...reports.x64, version } })
      expect(report.ci.state).toBe('passed')
      expect(report.desktopSafari.state).toBe('gap')
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('requires both reports and rejects reports from other commits, attempts or browser environments', () => {
    const incomplete = audit([run], phase7, phase8, { arm64: reports.arm64 })
    expect(incomplete.desktopSafari.state).toBe('missing')
    expect(incomplete.sourceAndCiPassed).toBe(false)
    for (const patch of [
      { headSha: 'b'.repeat(40) }, { ciRunId: 99 }, { architecture: 'arm64' }, { browser: 'webkit' },
      { platform: 'ios' }, { platformVersion: '26.7' }, { attachmentSelection: 'native-file-input' }, { publishedResponses: 0 }, { version: 'not a version' },
    ]) {
      const report = audit([run], phase7, phase8, { ...reports, x64: { ...reports.x64, ...patch } })
      expect(report.desktopSafari.state).toBe('invalid')
      expect(report.sourceAndCiPassed).toBe(false)
    }
    expect(audit([run], phase7, phase8, { ...reports, x64: null }).desktopSafari.state).toBe('invalid')
    expect(audit([run], phase7, phase8, null).desktopSafari.state).toBe('invalid')
  })

  it('reports unfinished phase tasks and phase exit requirements', () => {
    const report = audit([run],
      phase7.replace('[x] Browser evidence', '[ ] Browser evidence'),
      phase8.replace('P8-T06 — Feature\n- [x]', 'P8-T06 — Feature\n- [ ]')
        .replace('P8-T10 — Feature\n- [x]', 'P8-T10 — Feature\n- [?]'))
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.phase7Exit.open).toEqual(['Browser evidence'])
    expect(report.features.filter(task => task.state !== 'passed')).toEqual([
      { id: 'P8-T06', state: 'open' }, { id: 'P8-T10', state: 'approval' },
    ])
    expect(markdownReport(report)).toContain('P8-T10')
  })

  it('requires a valid assessed ASVS inventory even when the phase exit checkbox passes', () => {
    for (const asvs of [
      { state: 'missing', awaiting: [], trackedOpen: [] },
      { state: 'invalid', awaiting: [], trackedOpen: [] },
      { state: 'open', awaiting: ['1.2.4', '15.3.5'], trackedOpen: [] },
    ] as const) {
      const report = audit([run], phase7, phase8, reports, sdkDirectory, qualityDirectory, pluginDirectory, padesDirectory,
        iosEvidence, prepareSecurityFixture(), undefined, undefined, offlineArchiveEvidence, undefined, asvs)
      expect(report.phase7Exit.passed).toBe(true)
      expect(report.sourceAndCiPassed).toBe(false)
      expect(report.asvs).toEqual(asvs)
      expect(markdownReport(report)).toContain(`ASVS Level 2 inventory · ${asvs.state}`)
      for (const id of asvs.awaiting) expect(markdownReport(report)).toContain(`ASVS ${id} · awaiting assessment`)
    }
  })

  it('lists known open ASVS requirements beside an assessed inventory', () => {
    const asvs = { state: 'passed', awaiting: [], trackedOpen: ['6.2.4', '6.4.4'] } as const
    const report = audit([run], phase7, phase8, reports, sdkDirectory, qualityDirectory, pluginDirectory, padesDirectory,
      iosEvidence, prepareSecurityFixture(), undefined, undefined, offlineArchiveEvidence, undefined, asvs)
    expect(report.sourceAndCiPassed).toBe(true)
    expect(markdownReport(report)).toContain('2 known open requirements · 6.2.4, 6.4.4')
  })

  it('fails closed for missing or duplicate task markers and a missing exit section', () => {
    const report = audit([run], '### P7-T16 — Security suite\n- [x] Durum\n', phase8 + '\n' + phase8)
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.features.every(task => task.state === 'invalid')).toBe(true)
    expect(report.phase7Exit.passed).toBe(false)
    const missing = audit([run], phase7, phase8.replace('P8-T11 —', 'P8-T11a —'))
    expect(missing.features.find(task => task.id === 'P8-T11')?.state).toBe('invalid')
  })

  it('does not drop malformed checkboxes or ambiguous sections', () => {
    const badCheck = audit([run], phase7 + '- [?x] Invalid marker\n')
    expect(badCheck.phase7Exit).toEqual({ passed: false, open: ['Invalid Phase 7 exit check'] })
    expect(audit([run], phase7 + '\n## 4. Çıkış kapısı\n- [x] Another section\n').phase7Exit.passed).toBe(false)
    const ambiguous = audit([run], phase7, phase8 + '\n### P8-T11 — Duplicate\nnot a checkbox\n')
    expect(ambiguous.features.find(task => task.id === 'P8-T11')?.state).toBe('invalid')
  })

  it('rejects a completed CI run from a different SHA, branch, event, or workflow', () => {
    for (const patch of [
      { head_sha: 'b'.repeat(40) }, { head_branch: 'other' }, { event: 'pull_request' }, { path: '.github/workflows/other.yml' },
    ]) {
      const report = audit([{ ...run, ...patch }])
      expect(report.ci.state).toBe('mismatch')
      expect(report.sourceAndCiPassed).toBe(false)
    }
  })

  it('fails when CI is missing, pending or failed even if an older run passed', () => {
    expect(audit([]).ci.state).toBe('missing')
    expect(audit([{ ...run, status: 'in_progress', conclusion: null }, run]).ci.state).toBe('pending')
    const report = audit([{ ...run, id: 102, conclusion: 'failure' }, run])
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.ci).toMatchObject({ state: 'failed', id: 102, conclusion: 'failure' })
  })

  it('reports the cancelled candidate run without falling back to an older passing run', () => {
    const report = audit([{ ...run, id: 102, conclusion: 'cancelled' }, run])
    expect(report.sourceAndCiPassed).toBe(false)
    expect(report.automatedAcceptancePassed).toBe(false)
    expect(report.ci).toMatchObject({ state: 'cancelled', id: 102, conclusion: 'cancelled' })
    expect(markdownReport(report)).toContain('[CI run 102](https://github.com/ersinkoc/WrongForm/actions/runs/102) · cancelled')
  })

  it('rejects malformed candidate metadata and CI evidence', () => {
    expect(() => audit([{ ...run, id: '101' }])).toThrow()
    expect(() => inspectReadiness({ candidate: 'main', repository, phase7, phase8, response: { workflow_runs: [] } })).toThrow()
  })
})
