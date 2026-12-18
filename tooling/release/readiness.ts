import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { verifyQualityEvidence } from './quality-evidence.ts'
import { verifySdkEvidence } from './sdk-evidence.ts'

const commit = v.string().regex(/^[0-9a-f]{40}$/u)
const repositoryName = v.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/u)
const runs = v.object({
  workflow_runs: v.array(v.object({
    id: v.number().int().positive(),
    head_sha: commit,
    head_branch: v.string(),
    event: v.string(),
    path: v.string(),
    status: v.string(),
    conclusion: v.string().nullable(),
  })),
})

const architectures = ['arm64', 'x64'] as const
const desktopSafariInput = v.strictObject({ arm64: v.unknown().optional(), x64: v.unknown().optional() })
const safariJourney = v.object({
  headSha: commit,
  ciRunId: v.number().int().positive(),
  browser: v.literal('safari'),
  platform: v.literal('darwin'),
  architecture: v.enum(architectures),
  platformVersion: v.string().regex(/^\d+(?:\.\d+){1,2}$/u),
  version: v.string().regex(/^[1-9]\d*(?:\.\d+){0,3}$/u),
  attachmentSelection: v.enum(['native-file-input', 'browser-drop']),
  publishedResponses: v.literal(1),
})

type TaskState = 'passed' | 'open' | 'approval' | 'invalid'

function tasks(text: string, ids: readonly string[]) {
  const matches = Array.from(text.matchAll(/^### (P[78]-T\d{2}) — [^\r\n]+(?=\r?\n(?:[\t ]*\r?\n)*([^\r\n]*))/gmu))
  return ids.map(id => {
    const found = matches.filter(match => match[1] === id)
    const line = found.length === 1 ? found[0]?.[2] : undefined
    const marker = line?.match(/^- \[([ x?])\] Durum[\t ]*$/u)?.[1]
    const state: TaskState = marker === 'x' ? 'passed' : marker === ' ' ? 'open' : marker === '?' ? 'approval' : 'invalid'
    return { id, state }
  })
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

interface ReadinessInput {
  readonly candidate: string
  readonly repository: string
  readonly phase7: string
  readonly phase8: string
  readonly response: unknown
  readonly desktopSafariReports?: unknown
  readonly sdkDirectory?: string
  readonly qualityDirectory?: string
}

function ciCheck(candidate: string, repository: string, response: unknown) {
  const [run] = runs.parse(response).workflow_runs
  if (!run) return { state: 'missing' as const }
  if (run.head_sha !== candidate || run.head_branch !== 'main' ||
      run.event !== 'push' || run.path !== '.github/workflows/ci.yml') return { state: 'mismatch' as const }
  const state = run.status !== 'completed' ? 'pending' : run.conclusion === 'success' ? 'passed' : 'failed'
  return { state, id: run.id, url: `https://github.com/${repository}/actions/runs/${run.id}`, conclusion: run.conclusion }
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
    if (!report.success || report.data.headSha !== candidate || report.data.ciRunId !== runId || report.data.architecture !== architecture) {
      invalid = true
      continue
    }
    const { version, platformVersion } = report.data
    reports.push({ architecture, version, platformVersion })
  }
  if (invalid) return { state: 'invalid' as const, reports }
  if (reports.length !== architectures.length) return { state: 'missing' as const, reports }
  const [first, second] = reports.map(({ version }) => Number(version.split('.')[0])).sort((left, right) => left - right)
  const consecutive = first !== undefined && second !== undefined && Number.isSafeInteger(second) && second - first === 1
  return { state: consecutive ? 'passed' as const : 'gap' as const, reports }
}

export function inspectReadiness(input: ReadinessInput) {
  const candidate = commit.parse(input.candidate)
  const ci = ciCheck(candidate, repositoryName.parse(input.repository), input.response)
  const runId = 'id' in ci ? ci.id : undefined
  const desktopSafari = checkDesktopSafari(candidate, runId, input.desktopSafariReports)
  const sdk = verifySdkEvidence(input.sdkDirectory, candidate, runId)
  const quality = verifyQualityEvidence(input.qualityDirectory, candidate, runId)
  const [security] = tasks(input.phase7, ['P7-T16'])
  const phase7Exit = securityExit(input.phase7)
  const features = tasks(input.phase8, Array.from({ length: 15 }, (_, index) => 'P8-T' + String(index + 1).padStart(2, '0')))
  const sourceAndCiPassed = ci.state === 'passed' && desktopSafari.state === 'passed' && sdk.state === 'passed' && quality.passed &&
    security?.state === 'passed' && phase7Exit.passed && features.every(task => task.state === 'passed')
  return { candidate, sourceAndCiPassed, ci, desktopSafari, sdk, quality, security, phase7Exit, features }
}

type ReadinessReport = ReturnType<typeof inspectReadiness>

export function markdownReport(report: ReadinessReport): string {
  const ci = 'id' in report.ci ? `[CI run ${report.ci.id}](${report.ci.url})` : 'Main CI'
  const { sdk } = report
  const openFeatures = report.features.filter(task => task.state !== 'passed')
  return [
    '# WrongForm 1.0 candidate checks', '',
    `Candidate \`${report.candidate}\``, '',
    `- ${ci} · ${report.ci.state}`,
    `- Native desktop Safari version coverage · ${report.desktopSafari.state}`,
    ...report.desktopSafari.reports.map(({ architecture, version, platformVersion }) => `  - ${architecture} Safari ${version} (macOS ${platformVersion})`),
    `- SDK release archive verification · ${sdk.state}`,
    ...(sdk.state === 'passed' ? Object.entries(sdk.archives).map(([name, digest]) =>
      `  - \`wrongform-${name}-${sdk.version}.tgz\` · \`${digest}\``) : []),
    `- Candidate quality reports · ${report.quality.passed ? 'passed' : 'open'}`,
    ...Object.entries(report.quality.checks).map(([name, result]) => `  - ${name} · ${result.state}`),
    `- Phase 7 security suite · ${report.security?.state ?? 'invalid'}`,
    `- Phase 7 exit checklist · ${report.phase7Exit.passed ? 'passed' : 'open'}`,
    ...report.phase7Exit.open.map(label => `  - ${label}`),
    `- Phase 8 feature tasks · ${report.features.length - openFeatures.length}/${report.features.length} passed`,
    ...openFeatures.map(task => `  - ${task.id} · ${task.state}`),
    '',
    report.sourceAndCiPassed ? 'Source and CI gates passed.' : 'Source or CI gates are open.',
    'See the release checklist for the other acceptance and publication evidence.', '',
  ].join('\n')
}

function loadDesktopSafari(directory: string) {
  return Object.fromEntries(architectures.map(architecture => {
    const path = join(directory, architecture, 'wrongform-native-safari.json')
    try {
      return [architecture, JSON.parse(readFileSync(path, 'utf8')) as unknown]
    } catch (error) {
      return [architecture, typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT' ? undefined : null]
    }
  }))
}

function main(args: readonly string[]) {
  const [sha, repository, runsPath, reportPath, safariDirectory, sdkDirectory, qualityDirectory, extra] = args
  if (!sha || !repository || !runsPath || extra !== undefined) {
    throw new Error('Usage: node tooling/release/readiness.ts COMMIT OWNER/REPO CI_RUNS_JSON [REPORT_JSON] [SAFARI_ARTIFACTS_DIR] [SDK_ARTIFACTS_DIR] [QUALITY_ARTIFACTS_DIR]')
  }
  const candidate = commit.parse(sha)
  const spec = (file: string) => execFileSync('git', ['show', `${candidate}:docs/specs/phases/${file}`], { encoding: 'utf8' })
  const report = inspectReadiness({
    candidate, repository, response: JSON.parse(readFileSync(runsPath, 'utf8')),
    phase7: spec('phase-7-enterprise.md'), phase8: spec('phase-8-ecosystem.md'),
    ...(safariDirectory && { desktopSafariReports: loadDesktopSafari(safariDirectory) }),
    ...(sdkDirectory && { sdkDirectory }),
    ...(qualityDirectory && { qualityDirectory }),
  })
  if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')
  process.stdout.write(markdownReport(report))
  if (!report.sourceAndCiPassed) process.exitCode = 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
