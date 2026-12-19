import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { v } from '@oxog/vld'

const provenance = v.object({ headSha: v.string(), ciRunId: v.number().int().positive() })
const digest = v.string().regex(/^sha256:[0-9a-f]{64}$/u)
export const applicationArchiveProof = v.strictObject({
  headSha: v.string().regex(/^[0-9a-f]{40}$/u),
  ciRunId: v.number().int().positive(),
  archiveSha256: v.string().regex(/^[0-9a-f]{64}$/u),
  preparedImageId: digest,
  loadedImageId: digest,
})
export type ApplicationArchiveProof = v.infer<typeof applicationArchiveProof>

export function matchesApplicationArchive(
  { imageId, applicationArchive }: { readonly imageId: string; readonly applicationArchive?: ApplicationArchiveProof | undefined },
  expected: ApplicationArchiveProof,
  candidate: string,
  runId: number | undefined,
): boolean {
  return applicationArchive !== undefined &&
    applicationArchive.archiveSha256 === expected.archiveSha256 && applicationArchive.preparedImageId === expected.preparedImageId &&
    applicationArchive.loadedImageId === imageId && applicationArchive.headSha === candidate && applicationArchive.ciRunId === runId
}

const imagePair = v.object({ application: digest, renderer: digest })
const duration = v.number().positive().max(Number.MAX_VALUE)
const samples = (count: number) => v.array(duration).min(count).max(count)
const runtimeReport = v.object({
  fieldCount: v.literal(50), profile: v.literal('mobile-slow-4g-simulated'), runtimeGzipBytes: v.number().int().positive(),
  lighthouseLcpMs: samples(3), median: duration,
})
const engineTime = v.number().nonnegative().max(Number.MAX_VALUE)
const engineMeasurement = v.object({ samplesMs: v.array(engineTime).min(11).max(11), medianMs: engineTime })
const engineReport = v.object({ results: v.array(v.object({
  runtime: v.enum(['chromium (chromium)', 'node']), fieldCount: v.literal(500), warmupRuns: v.literal(16),
  status: v.enum(['passed', 'failed']), creation: engineMeasurement, reevaluation: engineMeasurement,
})).min(2).max(2) })
const submissionMeasurement = { submissionFields: v.literal(100), submissionP95Ms: duration }
const submitReport = v.union([
  v.object({ ...submissionMeasurement, samples: v.literal(12), samplesMs: samples(12) }),
  v.object({
    ...submissionMeasurement, samples: v.literal(60), samplesMs: samples(60),
    respondents: v.literal(4), warmupSubmissions: v.literal(4), acceptedSubmissions: v.literal(64),
  }),
])
const packagedSigning = v.object({
  validUploadStatus: v.literal(204), expiredReplacementStatus: v.literal(422),
  originalCertificateSigned: v.literal(true), popplerSignatureValid: v.literal(true),
  documentSha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
const pdfReport = v.object({
  pages: v.literal(5), warmupMs: duration, samplesMs: samples(20), p95Ms: duration, images: imagePair,
  signing: packagedSigning.exactOptional(), applicationArchive: applicationArchiveProof.exactOptional(),
})
const placement = v.enum(['shared', 'assigned'])
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'] as const
const accessibilityStage = v.enum(['sign-in', 'organization-confirmation', 'forms', 'editor', 'respondent', 'verification-dialog'])
const accessibilityReport = v.object({
  imageId: digest, applicationArchive: applicationArchiveProof.exactOptional(),
  tags: v.array(v.enum(tags)).min(tags.length).max(tags.length),
  results: v.array(v.object({
    placement, stage: accessibilityStage,
    width: v.union([v.literal(390), v.literal(1440)]), violations: v.array(v.unknown()),
  })).min(24).max(24),
  keyboard: v.array(v.object({ placement, width: v.literal(390), returnedFocus: v.boolean() })).min(2).max(2),
  reflow: v.array(v.object({
    placement, stage: accessibilityStage, viewportWidth: v.literal(320),
    clientWidth: v.number().int().positive().max(320), scrollWidth: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })).length(12).exactOptional(),
})
const localizationReport = v.object({
  images: imagePair,
  admin: v.object({ locales: v.array(v.enum(['en', 'tr'])).min(2).max(2), persistsAfterReload: v.boolean() }),
  viewport: v.object({ width: v.literal(390), height: v.literal(844) }),
  forms: v.array(v.object({ locale: v.enum(['ar', 'he']), direction: v.literal('rtl'), pdfPages: v.literal(1),
    firstX: v.number().nonnegative().max(600), secondX: v.number().nonnegative().max(600),
  })).min(2).max(2),
})

interface QualityCheck {
  readonly state: 'passed' | 'failed' | 'missing' | 'invalid' | 'mismatch'
  readonly metrics?: Readonly<Record<string, number>>
  readonly images?: { readonly application: string; readonly renderer?: string }
  readonly applicationArchive?: ApplicationArchiveProof
}

function percentile(values: readonly number[], proportion: number) {
  return values.toSorted((a, b) => a - b)[Math.ceil(values.length * proportion) - 1]
}

function measurement(passed: boolean, metrics: Readonly<Record<string, number>>, images?: QualityCheck['images'],
  applicationArchive?: ApplicationArchiveProof): QualityCheck {
  return { state: passed ? 'passed' : 'failed', metrics, ...(images && { images }), ...(applicationArchive && { applicationArchive }) }
}

export function verifyQualityEvidence(directory: string | undefined, candidate: string, runId: number | undefined,
  { requireReflow = false, requirePackagedSigning = false, requireSubmissionCohort = false, requireAccessibilityArchive = false }: {
    readonly requireReflow?: boolean
    readonly requirePackagedSigning?: boolean
    readonly requireSubmissionCohort?: boolean
    readonly requireAccessibilityArchive?: boolean
  } = {}) {
  function check<T>(file: string, schema: { parse(input: unknown): T }, verify: (report: T) => QualityCheck): QualityCheck {
    if (!directory) return { state: 'missing' }
    let contents: string
    try { contents = readFileSync(join(directory, `${file}.json`), 'utf8') } catch (error) {
      const missing = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
      return { state: missing ? 'missing' : 'invalid' }
    }
    try {
      const raw: unknown = JSON.parse(contents)
      const identity = provenance.parse(raw)
      return identity.headSha === candidate && identity.ciRunId === runId ? verify(schema.parse(raw)) : { state: 'mismatch' }
    } catch { return { state: 'invalid' } }
  }

  const checks = {
    runtime: check('wrongform-runtime-quality', runtimeReport, report => {
      if (percentile(report.lighthouseLcpMs, 0.5) !== report.median) return { state: 'invalid' }
      return measurement(report.median < 2000 && report.runtimeGzipBytes < 120_000,
        { medianLcpMs: report.median, gzipBytes: report.runtimeGzipBytes })
    }),
    engine: check('wrongform-engine-timing', engineReport, ({ results }) => {
      const [chromium, node] = results.toSorted((a, b) => a.runtime.localeCompare(b.runtime))
      if (chromium?.runtime !== 'chromium (chromium)' || node?.runtime !== 'node' || results.some(({ creation, reevaluation }) =>
        percentile(creation.samplesMs, 0.5) !== creation.medianMs || percentile(reevaluation.samplesMs, 0.5) !== reevaluation.medianMs)) {
        return { state: 'invalid' }
      }
      return measurement(results.every(result => result.status === 'passed' && result.creation.medianMs < 50 && result.reevaluation.medianMs < 5),
        { nodeReevaluationMs: node.reevaluation.medianMs, chromiumReevaluationMs: chromium.reevaluation.medianMs })
    }),
    submission: check('wrongform-submission-latency', submitReport, report => {
      if (requireSubmissionCohort && report.samples !== 60) return { state: 'invalid' }
      if (percentile(report.samplesMs, 0.95) !== report.submissionP95Ms) return { state: 'invalid' }
      return measurement(report.submissionP95Ms < 300, { p95Ms: report.submissionP95Ms, samples: report.samples })
    }),
    pdf: check('wrongform-automatic-pdf-latency', pdfReport, report => {
      if (percentile(report.samplesMs, 0.95) !== report.p95Ms) return { state: 'invalid' }
      if (requirePackagedSigning && !report.signing) return { state: 'invalid' }
      return measurement(report.p95Ms < 3000, { p95Ms: report.p95Ms, ...(report.signing && { signedDocuments: 1 }) },
        report.images, report.applicationArchive)
    }),
    accessibility: check('wrongform-packaged-accessibility', accessibilityReport, report => {
      const scenarios = new Set(report.results.map(({ placement, stage, width }) => `${placement}/${stage}/${width}`))
      if (scenarios.size !== 24 || new Set(report.tags).size !== tags.length || new Set(report.keyboard.map(entry => entry.placement)).size !== 2) {
        return { state: 'invalid' }
      }
      const violations = report.results.reduce((count, result) => count + result.violations.length, 0)
      const metrics = { scenarios: scenarios.size, violations }
      const keyboardPassed = report.keyboard.every(entry => entry.returnedFocus)
      const image = { application: report.imageId }
      if (!report.reflow) return requireReflow ? { state: 'invalid' }
        : measurement(violations === 0 && keyboardPassed, metrics, image, report.applicationArchive)
      const reflowScenarios = new Set(report.reflow.map(({ placement, stage }) => `${placement}/${stage}`)).size
      if (reflowScenarios !== 12 || report.reflow.some(result => result.scrollWidth < result.clientWidth)) return { state: 'invalid' }
      const reflowOverflows = report.reflow.filter(result => result.scrollWidth > result.clientWidth).length
      return measurement(violations === 0 && keyboardPassed && reflowOverflows === 0,
        { ...metrics, reflowScenarios, reflowOverflows }, image, report.applicationArchive)
    }),
    localization: check('wrongform-packaged-localization', localizationReport, report => {
      if (new Set(report.admin.locales).size !== 2 || new Set(report.forms.map(form => form.locale)).size !== 2) return { state: 'invalid' }
      return measurement(report.admin.persistsAfterReload && report.forms.every(form => form.firstX > form.secondX),
        { adminLocales: report.admin.locales.length, rtlLocales: report.forms.length }, report.images)
    }),
  }
  const { images, applicationArchive: pdfArchive } = checks.pdf
  const { images: accessibilityImages, applicationArchive: accessibilityArchive } = checks.accessibility
  if (images && accessibilityImages) {
    const sameApplication = requireAccessibilityArchive || accessibilityArchive !== undefined
      ? pdfArchive !== undefined &&
        matchesApplicationArchive({ imageId: images.application, applicationArchive: pdfArchive }, pdfArchive, candidate, runId) &&
        matchesApplicationArchive({ imageId: accessibilityImages.application, applicationArchive: accessibilityArchive }, pdfArchive, candidate, runId)
      : images.application === accessibilityImages.application
    if (!sameApplication) checks.accessibility = { ...checks.accessibility, state: 'mismatch' }
  }
  if (images && checks.localization.images &&
    (images.application !== checks.localization.images.application || images.renderer !== checks.localization.images.renderer)) {
    checks.localization = { ...checks.localization, state: 'mismatch' }
  }
  return { passed: Object.values(checks).every(check => check.state === 'passed'), checks }
}
