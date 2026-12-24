import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { inspectAsvsChecklist } from '#security/asvs-checklist'
import type { AsvsAssessment } from '#security/asvs-checklist'
import { inspectCapacityEvidence, recordedFullCapacity } from './capacity-evidence.ts'
import { inspectHelmBaseline, recheckHelmUpgradeEvidence } from './helm-upgrade-evidence.ts'
import type { HelmBaselineEvidence } from './helm-upgrade-evidence.ts'
import { verifyLinuxBrowserEvidence } from './linux-browser-evidence.ts'
import { verifyOfflineArchiveEvidence } from './offline-archive-evidence.ts'
import type { OfflineArchiveEvidence } from './offline-archive-evidence.ts'
import { verifyPadesEvidence } from './pades-evidence.ts'
import { inspectPaymentSandboxEvidence } from './payment-sandbox-evidence.ts'
import { readPluginInventory, verifyPluginCatalog } from './plugin-evidence.ts'
import type { PluginInventory } from './plugin-evidence.ts'
import { verifyQualityEvidence } from './quality-evidence.ts'
import { verifySecurityEvidence } from './security-evidence.ts'
import type { CandidateSecurityReports } from './security-evidence.ts'
import { verifySdkEvidence } from './sdk-evidence.ts'

const commit = v.string().regex(/^[0-9a-f]{40}$/u)
const repositoryName = v.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/u)
const workflowRun = v.object({
  id: v.number().int().positive(),
  head_sha: commit,
  head_branch: v.string(),
  event: v.string(),
  path: v.string(),
  status: v.string(),
  conclusion: v.string().nullable(),
})
const runs = v.object({ workflow_runs: v.array(workflowRun) })
const manualSelection = v.strictObject({ runId: v.number().int().positive().max(Number.MAX_SAFE_INTEGER), run: v.unknown() })
const manualEvidence = v.strictObject({ stripe: v.unknown().exactOptional(), iyzico: v.unknown().exactOptional(), reader: v.unknown().exactOptional() })

const architectures = ['arm64', 'x64'] as const
const inventoryRunners = ['macos-15', 'macos-26-intel'] as const
const desktopSafariInput = v.strictObject({
  arm64: v.unknown().optional(), x64: v.unknown().optional(),
  'macos-15': v.unknown().optional(), 'macos-26-intel': v.unknown().optional(),
})
const safariJourneyFields = {
  headSha: commit,
  ciRunId: v.number().int().positive(),
  browser: v.literal('safari'),
  architecture: v.enum(architectures),
  version: v.string().regex(/^[1-9]\d*(?:\.\d+){0,3}$/u),
  publishedResponses: v.literal(1),
}
const safariJourney = v.object({
  ...safariJourneyFields,
  platform: v.literal('darwin'),
  platformVersion: v.string().regex(/^\d+(?:\.\d+){1,2}$/u),
  attachmentSelection: v.literal('browser-drop'),
})
const safariInventory = v.strictObject({
  headSha: commit, ciRunId: safariJourneyFields.ciRunId, runner: v.enum(inventoryRunners), version: safariJourneyFields.version,
})
const iosJourney = v.object({
  ...safariJourneyFields,
  platform: v.literal('ios'),
  platformVersion: v.string().regex(/^16\.0(?:\.\d+)?$/u),
  viewportWidth: v.number().int().min(320).max(430),
  attachmentSelection: v.literal('browser-drop'),
})

type TaskState = 'passed' | 'open' | 'approval' | 'invalid'

function readTasks(text: string) {
  const states = new Map<string, TaskState>()
  for (const [, id, title, line] of text.matchAll(/^### (P[78]-T\d{2}[a-z0-9]*)\b([^\r\n]*)(?=\r?\n(?:[\t ]*\r?\n)*([^\r\n]*)|$)/gmu)) {
    if (!id) continue
    const marker = title?.startsWith(' — ') && title.slice(3).trim() && !states.has(id)
      ? line?.match(/^- \[([ x?])\] Durum[\t ]*$/u)?.[1] : undefined
    states.set(id, marker === 'x' ? 'passed' : marker === ' ' ? 'open' : marker === '?' ? 'approval' : 'invalid')
  }
  return states
}

function tasks(states: ReadonlyMap<string, TaskState>, ids: readonly string[]) {
  return ids.map(id => ({ id, state: states.get(id) ?? 'invalid' }))
}

function securityExit(text: string) {
  const [, body, duplicate] = text.split(/^## 4\. Çıkış kapısı[\t ]*\r?$/mu)
  if (body === undefined || duplicate !== undefined) return { passed: false, open: ['Missing or duplicate Phase 7 exit checklist'] }
  const section = body.split(/^## /mu)[0] ?? ''
  const checks = section.split(/\r?\n/u).filter(line => line.startsWith('- ['))
  const open = checks.flatMap(line => {
    const check = line.match(/^- \[([ x?])\] (.+)$/u)
    if (!check?.[2]) return ['Invalid Phase 7 exit check']
    return check[1] === 'x' ? [] : [check[2]]
  })
  if (checks.length === 0) open.push('Missing Phase 7 exit checks')
  return { passed: open.length === 0, open }
}

interface ManualEvidence {
  readonly runId: number
  readonly run: unknown
  readonly report?: unknown
}

interface ReadinessInput {
  readonly candidate: string
  /** Kernel version at the candidate commit. */
  readonly version?: string
  readonly repository: string
  readonly phase7: string
  readonly phase8: string
  readonly asvs?: AsvsAssessment
  readonly response: unknown
  readonly desktopSafariReports?: unknown
  readonly nativeIos?: { readonly response?: unknown; readonly report?: unknown; readonly manualRun?: ManualEvidence }
  readonly sdkDirectory?: string
  readonly qualityDirectory?: string
  readonly padesDirectory?: string
  readonly candidateSecurityReports?: CandidateSecurityReports
  readonly pluginEvidence?: { readonly directory: string; readonly inventory: PluginInventory; readonly manualRun?: ManualEvidence }
  readonly capacityEvidence?: ManualEvidence
  readonly helmUpgradeEvidence?: ManualEvidence & { readonly verification?: unknown; readonly baseline?: HelmBaselineEvidence }
  readonly offlineArchiveEvidence?: OfflineArchiveEvidence
  readonly manualEvidence?: unknown
}

function workflowCheck(candidate: string, repository: string, run: v.infer<typeof workflowRun> | undefined,
  path: string, events: readonly string[]) {
  if (!run) return { state: 'missing' as const }
  if (run.head_sha !== candidate || run.head_branch !== 'main' ||
      !events.includes(run.event) || run.path !== path) return { state: 'mismatch' as const }
  const identity = { id: run.id, url: `https://github.com/${repository}/actions/runs/${run.id}`, conclusion: run.conclusion }
  if (run.status !== 'completed') return { ...identity, state: 'pending' as const }
  if (run.conclusion === 'cancelled') return { ...identity, state: 'cancelled' as const }
  return { ...identity, state: run.conclusion === 'success' ? 'passed' as const : 'failed' as const }
}

function checkPlugins(candidate: string, repository: string, input: ReadinessInput['pluginEvidence']) {
  if (!input) return { state: 'missing' as const }
  const { directory, manualRun, inventory } = input
  const path = '.github/workflows/plugin-compat.yml'
  const run = manualRun ? checkManualRun(repository, path, manualRun)
    : checkOptionalWorkflow(candidate, repository, loadEvidence(join(directory, 'runs.json')), path, ['schedule', 'workflow_dispatch'])
  if (run.state !== 'passed') return run
  const catalog = verifyPluginCatalog(directory, candidate, run.id, inventory)
  return { ...run, state: catalog.state, catalog }
}

function checkOptionalWorkflow(candidate: string, repository: string, response: unknown, path: string, events: readonly string[],
  { skipCancelled = false }: { readonly skipCancelled?: boolean } = {}) {
  if (response === undefined) return { state: 'missing' as const }
  const parsed = runs.safeParse(response)
  if (!parsed.success) return { state: 'invalid' as const }
  const available = parsed.data.workflow_runs
  const run = skipCancelled ? available.find(item => item.status !== 'completed' || item.conclusion !== 'cancelled') ?? available[0] : available[0]
  return workflowCheck(candidate, repository, run, path, events)
}

function checkDesktopSafari(candidate: string, runId: number | undefined, input: unknown) {
  const bundle = desktopSafariInput.safeParse(input === undefined ? {} : input)
  const reports: Pick<v.infer<typeof safariJourney>, 'architecture' | 'version' | 'platformVersion'>[] = []
  if (!bundle.success) return { state: 'invalid' as const, reports }
  let invalid = false
  for (const architecture of architectures) {
    const raw = bundle.data[architecture]
    if (raw === undefined) continue
    const report = safariJourney.safeParse(raw)
    if (!report.success || report.data.headSha !== candidate || report.data.ciRunId !== runId || report.data.architecture !== architecture ||
        !report.data.platformVersion.startsWith(architecture === 'arm64' ? '26.' : '15.')) {
      invalid = true
      continue
    }
    const { version, platformVersion } = report.data
    reports.push({ architecture, version, platformVersion })
  }
  if (invalid) return { state: 'invalid' as const, reports }
  if (reports.length !== architectures.length) return { state: 'missing' as const, reports }
  const majors = reports.map(({ version }) => Number(version.split('.')[0]))
  const inventory: Record<string, string> = {}
  for (const runner of inventoryRunners) {
    const raw = bundle.data[runner]
    if (raw === undefined) continue
    const probe = safariInventory.safeParse(raw)
    if (!probe.success || probe.data.runner !== runner || probe.data.headSha !== candidate || probe.data.ciRunId !== runId) {
      return { state: 'invalid' as const, reports }
    }
    inventory[runner] = probe.data.version
  }
  const available = [...majors, ...Object.values(inventory).map(version => Number(version.split('.')[0]))]
  if (!available.every(Number.isSafeInteger)) return { state: 'invalid' as const, reports }
  const newest = Math.max(...available)
  if (majors.includes(newest) && majors.includes(newest - 1)) return { state: 'passed' as const, reports, inventory }
  // ADR 1661: identical journey versions alone cannot prove a single-major inventory.
  if (newest > 1 && new Set(available).size === 1 && Object.keys(inventory).length === inventoryRunners.length) {
    return { state: 'passed' as const, reports, inventory, missingMajor: newest - 1 }
  }
  return { state: 'gap' as const, reports, inventory }
}

function checkNativeIos(candidate: string, repository: string, input: ReadinessInput['nativeIos']) {
  if (!input) return { state: 'missing' as const }
  const path = '.github/workflows/native-ios-safari.yml'
  const run = input.manualRun ? checkManualRun(repository, path, input.manualRun)
    : checkOptionalWorkflow(candidate, repository, input.response, path, ['push', 'workflow_dispatch'], { skipCancelled: true })
  if (run.state !== 'passed') return run
  if (input.report === undefined) return { ...run, state: 'missing' as const }
  const report = iosJourney.safeParse(input.report)
  if (!report.success || report.data.headSha !== candidate || report.data.ciRunId !== run.id) {
    return { ...run, state: 'invalid' as const }
  }
  const { architecture, version, platformVersion, viewportWidth } = report.data
  return { ...run, architecture, version, platformVersion, viewportWidth }
}

function checkManualRun(repository: string, expectedPath: string, input: ManualEvidence | undefined) {
  if (!input) return { state: 'missing' as const }
  const parsed = workflowRun.safeParse(input.run)
  if (!parsed.success) return { state: 'invalid' as const }
  const { id, head_branch, path, event, status, conclusion } = parsed.data
  if (id !== input.runId || head_branch !== 'main' || path !== expectedPath ||
      event !== 'workflow_dispatch') return { state: 'mismatch' as const }
  const identity = { id, url: `https://github.com/${repository}/actions/runs/${id}` }
  if (status !== 'completed') return { ...identity, state: 'pending' as const }
  if (conclusion !== 'success') return { ...identity, state: 'failed' as const }
  return { ...identity, state: 'passed' as const }
}

function checkCapacity(candidate: string, repository: string, input: ReadinessInput['capacityEvidence']) {
  const run = checkManualRun(repository, '.github/workflows/installation-capacity.yml', input)
  if (run.state !== 'passed') return run
  if (input?.report === undefined) return { ...run, state: 'missing' as const }
  return { ...run, ...inspectCapacityEvidence(input.report, candidate, recordedFullCapacity()) }
}

function checkHelmUpgrade(candidate: string, repository: string, input: ReadinessInput['helmUpgradeEvidence'],
  expectedDigests: { application: string; renderer: string } | undefined,
  required: { session: boolean; documents: boolean; secretProjections: boolean; optionalSecretProjections: boolean }) {
  const run = checkManualRun(repository, '.github/workflows/helm-upgrade.yml', input)
  if (run.state !== 'passed') return run
  if (input?.report === undefined || input.verification === undefined) return { ...run, state: 'missing' as const }
  const report = recheckHelmUpgradeEvidence(input.report, input.verification, candidate)
  if (report.state !== 'passed') return { ...run, ...report }
  if (required.session && (!report.data.managementSessionRetained || !report.data.passwordLoginAfterUpgrade)) {
    return { ...run, ...report, state: 'missing' as const }
  }
  if (required.documents && !report.documents) return { ...run, ...report, state: 'missing' as const, missingDocuments: true }
  if (required.secretProjections && !report.secretProjections) return { ...run, ...report, state: 'missing' as const, missingSecretProjections: true }
  if (required.optionalSecretProjections && !report.optionalSecretProjections) {
    return { ...run, ...report, state: 'missing' as const, missingOptionalSecretProjections: true }
  }
  if (!expectedDigests || !report.configurationDigest) return { ...run, ...report, state: 'unbound' as const }
  if (report.configurationDigest !== expectedDigests.application) {
    return { ...run, ...report, state: 'mismatch' as const, expectedConfigurationDigest: expectedDigests.application }
  }
  if (report.documents && report.documents.configurationDigest !== expectedDigests.renderer) {
    return { ...run, ...report, state: 'mismatch' as const, expectedRendererDigest: expectedDigests.renderer }
  }
  const baseline = inspectHelmBaseline(input.baseline, report.previous)
  return { ...run, ...report, baseline, state: baseline.state === 'passed' ? 'passed' as const : 'unbound' as const }
}

function checkOperatorEvidence(input: unknown, candidate: string, runId: number | undefined, padesDirectory: string | undefined,
  version: string | undefined) {
  const parsed = manualEvidence.safeParse(input === undefined ? {} : input)
  const reader = parsed.success ? parsed.data.reader : undefined
  const { reader: reviewed, ...pades } = {
    reader: undefined,
    ...verifyPadesEvidence(runId === undefined ? undefined : padesDirectory, candidate, runId, reader === undefined ? undefined : { input: reader }),
  }
  function paymentState(provider: 'stripe' | 'iyzico') {
    if (!parsed.success) return 'invalid'
    const report = parsed.data[provider]
    return report === undefined ? 'missing' : inspectPaymentSandboxEvidence(report, provider, candidate).state
  }
  function readerState() {
    if (!parsed.success) return 'invalid'
    if (reader === undefined) return 'missing'
    return reviewed?.state ?? 'unverified'
  }
  const checks = { stripe: paymentState('stripe'), iyzico: paymentState('iyzico'), reader: readerState() }
  // ADR 1679 defers reviews that were not supplied for this release only.
  const deferred = version === '1.0.0' ? Object.entries(checks).filter(([, state]) => state === 'missing').map(([name]) => name) : []
  return { pades, manualAcceptance: { checks, deferred, passed: Object.values(checks).every(state => state === 'passed') } }
}

export function inspectReadiness(input: ReadinessInput) {
  const candidate = commit.parse(input.candidate)
  const repository = repositoryName.parse(input.repository)
  const ci = workflowCheck(candidate, repository, runs.parse(input.response).workflow_runs[0], '.github/workflows/ci.yml', ['push'])
  const runId = 'id' in ci ? ci.id : undefined
  const desktopSafari = checkDesktopSafari(candidate, runId, input.desktopSafariReports)
  const nativeIos = checkNativeIos(candidate, repository, input.nativeIos)
  const sdk = verifySdkEvidence(input.sdkDirectory, candidate, runId)
  const phase7Tasks = readTasks(input.phase7)
  const phase8Tasks = readTasks(input.phase8)
  const [reflowTask, signingTask, portableImageTask, submissionCohort, accessibilityArchive, identicalSbom] =
    tasks(phase8Tasks, ['P8-T16ag', 'P8-T07p', 'P8-T16aj', 'P8-T16ao', 'P8-T16at', 'P8-T16r1'])
  const quality = verifyQualityEvidence(input.qualityDirectory, candidate, runId, {
    requireReflow: reflowTask?.state === 'passed', requirePackagedSigning: signingTask?.state === 'passed',
    requireSubmissionCohort: submissionCohort?.state === 'passed',
    requireAccessibilityArchive: accessibilityArchive?.state === 'passed',
  })
  const linuxBrowsers = verifyLinuxBrowserEvidence(
    input.qualityDirectory && loadEvidence(join(input.qualityDirectory, 'wrongform-company-browsers.json')),
    input.qualityDirectory && loadEvidence(join(input.qualityDirectory, 'wrongform-native-firefox.json')),
    quality.checks.pdf, { candidate, runId, requireArchive: portableImageTask?.state === 'passed' },
  )
  const offlineArchive = verifyOfflineArchiveEvidence(input.offlineArchiveEvidence, candidate, runId, quality.checks.pdf.images,
    identicalSbom?.state === 'passed')
  const securityReports = verifySecurityEvidence(input.candidateSecurityReports, candidate, runId)
  const { pades, manualAcceptance } = checkOperatorEvidence(input.manualEvidence, candidate, runId, input.padesDirectory, input.version)
  const plugins = checkPlugins(candidate, repository, input.pluginEvidence)
  const capacity = checkCapacity(candidate, repository, input.capacityEvidence)
  const [security, sessionUpgrade, documentUpgrade] = tasks(phase7Tasks, ['P7-T16', 'P7-T14g', 'P7-T14ha'])
  const [secretProjectionEvidence, optionalSecretEvidence] = tasks(phase8Tasks, ['P8-T16aq', 'P8-T16au'])
  const helmUpgrade = checkHelmUpgrade(candidate, repository, input.helmUpgradeEvidence,
    offlineArchive.state === 'passed' ? offlineArchive.configurationDigests : undefined,
    { session: sessionUpgrade?.state === 'passed', documents: documentUpgrade?.state === 'passed',
      secretProjections: secretProjectionEvidence?.state === 'passed', optionalSecretProjections: optionalSecretEvidence?.state === 'passed' })
  const phase7Exit = securityExit(input.phase7)
  const asvs = input.asvs ?? { state: 'missing', awaiting: [], trackedOpen: [] } as const
  const featureParents = Array.from({ length: 15 }, (_, index) => 'P8-T' + String(index + 1).padStart(2, '0'))
  const featureSubtasks = [...phase8Tasks.keys()].filter(id => /^P8-T(?:0[1-9]|1[0-5])[a-z][a-z0-9]*$/u.test(id))
  const features = tasks(phase8Tasks, [...featureParents, ...featureSubtasks])
  const sourceAndCiPassed = ci.state === 'passed' && desktopSafari.state === 'passed' && linuxBrowsers.state === 'passed' &&
    sdk.state === 'passed' && quality.passed &&
    nativeIos.state === 'passed' && pades.state === 'passed' && offlineArchive.state === 'passed' && plugins.state === 'passed' && securityReports.passed &&
    security?.state === 'passed' && phase7Exit.passed && asvs.state === 'passed' && features.every(task => task.state === 'passed')
  const automatedAcceptancePassed = sourceAndCiPassed && capacity.state === 'passed' && helmUpgrade.state === 'passed'
  const candidateAcceptancePassed = automatedAcceptancePassed && Object.entries(manualAcceptance.checks)
    .every(([name, state]) => state === 'passed' || manualAcceptance.deferred.includes(name))
  return { candidate, sourceAndCiPassed, automatedAcceptancePassed, manualAcceptance, candidateAcceptancePassed,
    ci, desktopSafari, linuxBrowsers, nativeIos, sdk, quality, capacity, helmUpgrade,
    pades, offlineArchive, plugins, security, securityReports, phase7Exit, asvs, features }
}

type ReadinessReport = ReturnType<typeof inspectReadiness>

export function markdownReport(report: ReadinessReport): string {
  const ci = 'id' in report.ci ? `[CI run ${report.ci.id}](${report.ci.url})` : 'Main CI'
  const { nativeIos } = report
  const iosRun = 'id' in nativeIos ? `[Native iOS Safari run ${nativeIos.id}](${nativeIos.url})` : 'Native iOS Safari'
  const { sdk } = report
  const { plugins } = report
  const pluginRun = 'id' in plugins ? `[Plugin compatibility run ${plugins.id}](${plugins.url})` : 'Plugin compatibility'
  const catalog = 'catalog' in plugins ? plugins.catalog : undefined
  const { capacity } = report
  const capacityRun = 'id' in capacity ? `[Installation capacity run ${capacity.id}](${capacity.url})` : 'Installation capacity'
  const { helmUpgrade } = report
  const helmRun = 'id' in helmUpgrade ? `[Helm upgrade run ${helmUpgrade.id}](${helmUpgrade.url})` : 'Helm upgrade'
  const openFeatures = report.features.filter(task => task.state !== 'passed')
  return [
    '# WrongForm 1.0 candidate checks', '',
    `Candidate \`${report.candidate}\``, '',
    `- ${ci} · ${report.ci.state}`,
    `- Linux packaged browser coverage · ${report.linuxBrowsers.state}`,
    ...('versions' in report.linuxBrowsers ? [
      `  - ${report.linuxBrowsers.scenarios} scenarios · ${report.linuxBrowsers.publishedResponses} stored responses`,
      ...Object.entries(report.linuxBrowsers.versions).map(([browser, version]) => `  - ${browser} ${version}`),
    ] : []),
    `- Native desktop Safari version coverage · ${report.desktopSafari.state}`,
    ...('missingMajor' in report.desktopSafari
      ? [`  - Safari ${report.desktopSafari.missingMajor} coverage gap · single hosted major (ADR 1661)`] : []),
    ...report.desktopSafari.reports.map(({ architecture, version, platformVersion }) => `  - ${architecture} Safari ${version} (macOS ${platformVersion})`),
    `- ${iosRun} · ${nativeIos.state}`,
    ...('viewportWidth' in nativeIos ? [`  - Safari ${nativeIos.version} (iOS ${nativeIos.platformVersion}, ${nativeIos.viewportWidth} px)`] : []),
    `- SDK release archive verification · ${sdk.state}`,
    ...(sdk.state === 'passed' ? Object.entries(sdk.archives).map(([name, digest]) =>
      `  - \`wrongform-${name}-${sdk.version}.tgz\` · \`${digest}\``) : []),
    `- Candidate quality reports · ${report.quality.passed ? 'passed' : 'open'}`,
    ...Object.entries(report.quality.checks).map(([name, result]) => `  - ${name} · ${result.state}`),
    `- ${capacityRun} · ${capacity.state}`,
    ...('responses' in capacity ? [
      `  - ${capacity.responses.toLocaleString('en-US')} responses · first page P95 ${capacity.p95Ms.first.toFixed(2)} ms · continuation P95 ${capacity.p95Ms.continuation.toFixed(2)} ms`,
      ...(capacity.mode === 'regression' && capacity.state === 'passed' ? ['  - Full scale · recorded 50,000,000 response rehearsal'] : []),
    ] : []),
    `- ${helmRun} · ${helmUpgrade.state}`,
    ...(helmUpgrade.state === 'passed' ? [`  - \`${helmUpgrade.previous}\` → \`${helmUpgrade.candidate}\``] : []),
    ...('baseline' in helmUpgrade ? [`  - Published 0.x baseline · ${helmUpgrade.baseline.state}${
      'tag' in helmUpgrade.baseline ? ' · ' + helmUpgrade.baseline.tag : ''}`] : []),
    ...('expectedConfigurationDigest' in helmUpgrade
      ? [`  - Upgrade image \`${helmUpgrade.configurationDigest}\` · tested CI image \`${helmUpgrade.expectedConfigurationDigest}\``] : []),
    ...('missingDocuments' in helmUpgrade ? ['  - Split Helm document rehearsal · missing'] : []),
    ...(helmUpgrade.state === 'passed' && helmUpgrade.documents
      ? [`  - Split Helm document rehearsal · passed · \`${helmUpgrade.documents.renderer}\`${
        helmUpgrade.documents.rendererTls ? ' · verified HTTPS' : ''}`] : []),
    ...('missingSecretProjections' in helmUpgrade ? ['  - Helm Secret projections · missing'] : []),
    ...('secretProjections' in helmUpgrade && helmUpgrade.secretProjections ? ['  - Helm Secret projections · passed'] : []),
    ...('missingOptionalSecretProjections' in helmUpgrade ? ['  - Optional Helm Secret projections · missing'] : []),
    ...('optionalSecretProjections' in helmUpgrade && helmUpgrade.optionalSecretProjections && helmUpgrade.state !== 'mismatch'
      ? ['  - Optional Helm Secret projections · passed'] : []),
    ...('expectedRendererDigest' in helmUpgrade
      ? [`  - Upgrade renderer \`${helmUpgrade.documents?.configurationDigest}\` · tested CI renderer \`${helmUpgrade.expectedRendererDigest}\``] : []),
    `- Candidate security reports · ${report.securityReports.passed ? 'passed' : 'open'}`,
    ...Object.entries(report.securityReports.checks).map(([name, result]) => `  - ${name} · ${result.state}`),
    `- PAdES evidence package · ${report.pades.state}`,
    ...(report.pades.state === 'passed' ? [`  - ${report.pades.profiles.join(', ')} · ${report.pades.fileCount} files`] : []),
    `- Stripe sandbox · ${report.manualAcceptance.checks.stripe}`,
    `- iyzico sandbox · ${report.manualAcceptance.checks.iyzico}`,
    `- Adobe Acrobat Reader review · ${report.manualAcceptance.checks.reader}`,
    ...(report.manualAcceptance.deferred.length ? [`  - Deferred for this release · ${report.manualAcceptance.deferred.join(', ')}`] : []),
    `- Offline image archive rehearsal · ${report.offlineArchive.state}`,
    `- ${pluginRun} · ${plugins.state}`,
    ...(catalog?.failed ? [`  - ${catalog.count} packages · kernel ${catalog.kernel}`, ...catalog.failed.map(name => `  - ${name} · failed`)] : []),
    `- Phase 7 security suite · ${report.security?.state ?? 'invalid'}`,
    `- ASVS Level 2 inventory · ${report.asvs.state}`,
    ...(report.asvs.trackedOpen.length
      ? [`  - ${report.asvs.trackedOpen.length} known open requirements · ${report.asvs.trackedOpen.join(', ')}`] : []),
    ...report.asvs.awaiting.map(id => `  - ASVS ${id} · awaiting assessment`),
    `- Phase 7 exit checklist · ${report.phase7Exit.passed ? 'passed' : 'open'}`,
    ...report.phase7Exit.open.map(label => `  - ${label}`),
    `- Phase 8 feature tasks · ${report.features.length - openFeatures.length}/${report.features.length} passed`,
    ...openFeatures.map(task => `  - ${task.id} · ${task.state}`),
    '',
    report.sourceAndCiPassed ? 'Source and CI gates passed.' : 'Source or CI gates are open.',
    report.automatedAcceptancePassed ? 'Automated acceptance passed.' : 'Automated acceptance is open.',
    report.candidateAcceptancePassed ? 'Candidate acceptance passed.' : 'Candidate acceptance is open.',
    'See the release checklist for publication evidence.', '',
  ].join('\n')
}

function loadEvidenceBytes(path: string): Buffer | undefined | null {
  try { return readFileSync(path) } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT' ? undefined : null
  }
}

function loadEvidence(path: string): unknown {
  const bytes = loadEvidenceBytes(path)
  if (!bytes) return bytes
  try { return JSON.parse(bytes.toString('utf8')) as unknown } catch { return null }
}

function loadDesktopSafari(directory: string) {
  return Object.fromEntries([...architectures, ...inventoryRunners].map(image =>
    [image, loadEvidence(join(directory, image, 'wrongform-native-safari.json'))]))
}

function loadManualSelection(path: string): ManualEvidence | undefined {
  const input = loadEvidence(path)
  if (input === undefined) return undefined
  const selected = manualSelection.safeParse(input)
  if (!selected.success) return { runId: 0, run: null }
  const { runId, run } = selected.data
  return { runId, run }
}

function loadManualEvidence(directory: string, selectionFile: string, reportFile: string): ManualEvidence | undefined {
  const selection = loadManualSelection(join(directory, selectionFile))
  return selection && { ...selection, report: loadEvidence(join(directory, reportFile)) }
}

async function checkCandidateAsvs(candidate: string) {
  const root = new URL('../../', import.meta.url)
  const path = 'docs/security/asvs.md'
  const document = new URL(path, root)
  let contents: string
  try {
    contents = execFileSync('git', ['show', `${candidate}:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return { state: 'missing', awaiting: [], trackedOpen: [] } as const
  }
  const confirmed = new Set<string>()
  return inspectAsvsChecklist(contents, document, async target => {
    const relativePath = relative(fileURLToPath(root), fileURLToPath(target))
    if (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
      throw new Error('Evidence outside the candidate tree')
    }
    const localPath = relativePath.split(sep).join('/')
    if (confirmed.has(localPath)) return
    execFileSync('git', ['cat-file', '-e', `${candidate}:${localPath}`], { stdio: 'ignore' })
    confirmed.add(localPath)
  })
}

async function main(args: readonly string[]) {
  const [sha, repository, runsPath, reportPath, safariDirectory, sdkDirectory, qualityDirectory, pluginDirectory, padesDirectory,
    iosDirectory, securityDirectory, capacityDirectory, helmDirectory, archiveDirectory, pluginRunPath, iosRunPath, manualEvidencePath, extra] = args
  if (!sha || !repository || !runsPath || extra !== undefined) {
    throw new Error('Usage: node tooling/release/readiness.ts COMMIT OWNER/REPO CI_RUNS_JSON [REPORT_JSON] [SAFARI_ARTIFACTS_DIR] [SDK_ARTIFACTS_DIR] [QUALITY_ARTIFACTS_DIR] [PLUGIN_ARTIFACTS_DIR] [PADES_ARTIFACTS_DIR] [IOS_ARTIFACTS_DIR] [SECURITY_ARTIFACTS_DIR] [CAPACITY_ARTIFACTS_DIR] [HELM_ARTIFACTS_DIR] [OFFLINE_ARCHIVE_ARTIFACTS_DIR] [PLUGIN_RUN_JSON] [IOS_RUN_JSON] [MANUAL_EVIDENCE_JSON]')
  }
  const candidate = commit.parse(sha)
  const spec = (file: string) => execFileSync('git', ['show', `${candidate}:docs/specs/phases/${file}`], { encoding: 'utf8' })
  const capacityEvidence = capacityDirectory ? loadManualEvidence(capacityDirectory, 'capacity-run.json', 'wrongform-capacity.json') : undefined
  const helmEvidence = helmDirectory ? loadManualEvidence(helmDirectory, 'helm-run.json', 'helm-upgrade.json') : undefined
  const requestedRun = (path: string | undefined) => path ? loadManualSelection(path) ?? { runId: 0, run: null } : undefined
  const pluginRun = requestedRun(pluginRunPath)
  const iosRun = requestedRun(iosRunPath)
  const archiveSbom = archiveDirectory ? loadEvidenceBytes(join(archiveDirectory, 'wrongform-runtime.cdx.json')) : undefined
  const runtimeSbom = archiveDirectory ? loadEvidenceBytes(join(archiveDirectory, 'runtime-sbom', 'wrongform-runtime.cdx.json')) : undefined
  const metadata = v.object({ version: v.string() })
    .parse(JSON.parse(execFileSync('git', ['show', `${candidate}:packages/kernel/package.json`], { encoding: 'utf8' })))
  const report = inspectReadiness({
    candidate, version: metadata.version, repository, response: JSON.parse(readFileSync(runsPath, 'utf8')),
    phase7: spec('phase-7-enterprise.md'), phase8: spec('phase-8-ecosystem.md'),
    asvs: await checkCandidateAsvs(candidate),
    ...(safariDirectory && { desktopSafariReports: loadDesktopSafari(safariDirectory) }),
    ...(iosDirectory && { nativeIos: {
      response: loadEvidence(join(iosDirectory, 'runs.json')),
      report: loadEvidence(join(iosDirectory, 'wrongform-native-ios-safari.json')),
      ...(iosRun && { manualRun: iosRun }),
    } }),
    ...(sdkDirectory && { sdkDirectory }),
    ...(qualityDirectory && { qualityDirectory }),
    ...(padesDirectory && { padesDirectory }),
    ...(manualEvidencePath && { manualEvidence: loadEvidence(manualEvidencePath) }),
    ...(securityDirectory && { candidateSecurityReports: {
      advisories: loadEvidence(join(securityDirectory, 'wrongform-production-advisories.json')),
      passiveHttp: loadEvidence(join(securityDirectory, 'wrongform-zap.json')),
      authorization: loadEvidence(join(securityDirectory, 'wrongform-authorization-evidence.json')),
      packagedOpenApi: loadEvidence(join(securityDirectory, 'wrongform-openapi.json')),
    } }),
    ...(pluginDirectory && { pluginEvidence: { directory: pluginDirectory, inventory: readPluginInventory(candidate),
      ...(pluginRun && { manualRun: pluginRun }) } }),
    ...(capacityEvidence && { capacityEvidence }),
    ...(helmDirectory && helmEvidence && { helmUpgradeEvidence: { ...helmEvidence,
      verification: loadEvidence(join(helmDirectory, 'verification.json')),
      baseline: { release: loadEvidence(join(helmDirectory, 'baseline-release.json')),
        image: loadEvidenceBytes(join(helmDirectory, 'wrongform-application-digest.txt')) },
    } }),
    ...(archiveDirectory && { offlineArchiveEvidence: { report: loadEvidence(join(archiveDirectory, 'wrongform-archive-rehearsal.json')),
      ...(archiveSbom !== undefined && { sbom: archiveSbom }), ...(runtimeSbom !== undefined && { runtimeSbom }) } }),
  })
  if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')
  process.stdout.write(markdownReport(report))
  if (!report.candidateAcceptancePassed) process.exitCode = 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))
