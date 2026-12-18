import { v } from '@oxog/vld'
import { applicationArchiveProof } from './quality-evidence.ts'
import type { ApplicationArchiveProof } from './quality-evidence.ts'

const matrixBrowsers = ['chrome-current', 'chrome-previous', 'edge-current', 'edge-previous', 'firefox', 'webkit'] as const
const nativeFirefoxBrowsers = ['firefox-current', 'firefox-previous'] as const
const imageId = v.string().regex(/^sha256:[0-9a-f]{64}$/u)
const resultFields = {
  version: v.string().regex(/^[1-9]\d*(?:\.\d+){0,3}$/u),
  placement: v.enum(['shared', 'assigned']),
  publishedResponses: v.literal(2),
}
const matrixScenarios = matrixBrowsers.length * 2
const firefoxScenarios = nativeFirefoxBrowsers.length * 2
const matrixReport = v.object({
  imageId, applicationArchive: applicationArchiveProof.exactOptional(),
  requestedBrowsers: v.array(v.enum(matrixBrowsers)).min(matrixBrowsers.length).max(matrixBrowsers.length),
  results: v.array(v.object({ ...resultFields, browser: v.enum(matrixBrowsers) })).min(matrixScenarios).max(matrixScenarios),
})
const nativeFirefoxReport = v.object({
  imageId, applicationArchive: applicationArchiveProof.exactOptional(),
  results: v.array(v.object({ ...resultFields, browser: v.enum(nativeFirefoxBrowsers) })).min(firefoxScenarios).max(firefoxScenarios),
})

export function verifyLinuxBrowserEvidence(matrix: unknown, nativeFirefox: unknown, pdf: {
  readonly images?: { readonly application: string }
  readonly applicationArchive?: ApplicationArchiveProof
}, { candidate, runId, requireArchive }: { readonly candidate: string; readonly runId: number | undefined; readonly requireArchive: boolean }) {
  if (matrix === undefined || nativeFirefox === undefined) return { state: 'missing' as const }
  const parsedMatrix = matrixReport.safeParse(matrix)
  const parsedFirefox = nativeFirefoxReport.safeParse(nativeFirefox)
  if (!parsedMatrix.success || !parsedFirefox.success) return { state: 'invalid' as const }
  const { requestedBrowsers, results: matrixResults } = parsedMatrix.data
  const results = [...matrixResults, ...parsedFirefox.data.results]
  const scenarios = new Set(results.map(({ browser, placement }) => `${browser}/${placement}`)).size
  const versions = new Map(results.filter(result => result.placement === 'shared').map(({ browser, version }) => [browser, version]))
  if (new Set(requestedBrowsers).size !== matrixBrowsers.length || scenarios !== results.length ||
      results.some(({ browser, version }) => versions.get(browser) !== version)) return { state: 'invalid' as const }
  const applicationImage = pdf.images?.application
  if (!applicationImage) return { state: 'missing' as const }
  const reports = [parsedMatrix.data, parsedFirefox.data,
    { imageId: applicationImage, applicationArchive: pdf.applicationArchive }]
  if (requireArchive || reports.some(report => report.applicationArchive !== undefined)) {
    const expected = pdf.applicationArchive
    if (!expected || !reports.every(({ imageId, applicationArchive }) => applicationArchive &&
      applicationArchive.archiveSha256 === expected.archiveSha256 && applicationArchive.preparedImageId === expected.preparedImageId &&
      applicationArchive.loadedImageId === imageId && applicationArchive.headSha === candidate && applicationArchive.ciRunId === runId)) {
      return { state: 'mismatch' as const }
    }
  } else if (reports.some(report => report.imageId !== applicationImage)) {
    return { state: 'mismatch' as const }
  }
  const consecutive = (['chrome', 'edge', 'firefox'] as const).every(browser => {
    const current = Number(versions.get(`${browser}-current`)?.split('.')[0])
    const previous = Number(versions.get(`${browser}-previous`)?.split('.')[0])
    return Number.isSafeInteger(current) && current - previous === 1
  })
  return {
    state: consecutive ? 'passed' as const : 'gap' as const,
    scenarios, publishedResponses: results.reduce((total, result) => total + result.publishedResponses, 0),
    versions: Object.fromEntries(versions),
  }
}
