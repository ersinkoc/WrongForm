import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { expect } from '@playwright/test'
import { createRespondentClient } from '@wrongform/sdk'
import type { FormSchema } from '@wrongform/sdk'
import { ciApplicationArchive } from './ci-application-archive.ts'
import { companyApplication } from './company-form.fixture.ts'
import { withCompanyInstallation } from './company-installation.e2e.ts'
import { checkPackagedLocalization } from './packaged-localization.e2e.ts'
import { checkPackagedSigning } from './packaged-signing.e2e.ts'

const [reportPath, localizationReportPath] = process.argv.slice(2)
const { WRONGFORM_IMAGE: applicationImage, WRONGFORM_RENDERER_IMAGE: rendererImage } = process.env
if (!reportPath || !applicationImage || !rendererImage) {
  throw new Error('Provide a report path and set WRONGFORM_IMAGE and WRONGFORM_RENDERER_IMAGE to local production images.')
}
const imageId = (image: string) => execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', image], { encoding: 'utf8' }).trim()
const images = { application: imageId(applicationImage), renderer: imageId(rendererImage) }
const applicationArchive = ciApplicationArchive(images.application)
const source = { headSha: process.env.GITHUB_SHA, ciRunId: process.env.GITHUB_RUN_ID && Number(process.env.GITHUB_RUN_ID) }
const pages = 5
const sampleCount = 20
const limitMs = 3000

const fields = Array.from({ length: 30 }, (_, index) => {
  const name = String(index + 1)
  return {
    id: `nd_${name}` as const, key: 'field_' + name, type: 'core-fields/text', typeVersion: 1,
    kind: 'field', label: { tr: 'Belge alanı ' + name }, props: {}, layout: { span: 12 },
    ...(index > 0 && index % 6 === 0 && { print: { pageBreakBefore: true } }),
  } as const
})

const { verification: _verification, notifications: _notifications, ...settings } = companyApplication.settings
const page = { id: 'pg_01' as const, children: fields.map(field => field.id) }
const schema = {
  ...companyApplication,
  settings: { ...settings, mode: 'single' },
  pages: [page],
  nodes: Object.fromEntries(fields.map(field => [field.id, field])),
} satisfies FormSchema

await withCompanyInstallation(async fixture => {
  const { client, request, origin, workspaceId, inspectPdf } = fixture
  const form = await client.createImportedForm({ title: 'Otomatik PDF süre provası', workspaceId, schema }, randomUUID())
  await request(`/forms/${form.id}/publish`, 'POST', { expectedDraftRev: form.draftRev }, undefined, {
    headers: { 'Idempotency-Key': randomUUID() },
  })
  const link = await client.createFormLink(form.id, { kind: 'single_use' }, randomUUID())
  const token = link.url && new URL(link.url).pathname.split('/').at(-1)
  if (!token) throw new Error('The fixture did not receive a respondent link')
  const respondent = createRespondentClient({ baseUrl: origin.origin })
  const { bootstrap, sessionToken } = await respondent.start({ link: { token } })
  const { submissionId } = await respondent.submit(bootstrap.session.id, sessionToken, {
    values: Object.fromEntries(fields.map(field => [field.key, 'Örnek kayıt değeri'])),
    visitedPages: [page.id], clientDurationMs: 2000,
  }, randomUUID())

  async function produce() {
    const signal = AbortSignal.timeout(12_000)
    const start = performance.now()
    const { id } = await client.generateResponseDocument(submissionId, randomUUID(), signal)
    for (;;) {
      const job = await client.responseDocumentJob(id, signal)
      if (job.status === 'ready') break
      if (job.status === 'failed') throw new Error('The automatic PDF job failed')
      await pause(100, undefined, { signal })
    }
    const response = await client.downloadResponseDocument(id, signal)
    const bytes = Buffer.from(await response.arrayBuffer())
    const elapsed = performance.now() - start
    expect(response.headers.get('content-type')).toBe('application/pdf')
    const info = inspectPdf(bytes)
    expect(info).toMatch(/^Pages:\s+5$/mu)
    const sizes = [...info.matchAll(/^Page\s+\d+\s+size:\s+(\d+(?:\.\d+)?)\s+x\s+(\d+(?:\.\d+)?)\s+pts/mgu)]
    expect(sizes).toHaveLength(pages)
    for (const [, width, height] of sizes) {
      expect(Math.abs(Number(width) - 595.28)).toBeLessThan(1)
      expect(Math.abs(Number(height) - 841.89)).toBeLessThan(2)
    }
    return elapsed
  }

  const warmupMs = await produce()
  const samplesMs: number[] = []
  for (let count = 0; count < sampleCount; count++) samplesMs.push(await produce())
  const p95Ms = samplesMs.toSorted((a, b) => a - b)[Math.ceil(samplesMs.length * 0.95) - 1]
  if (p95Ms === undefined) throw new Error('No automatic PDF latency samples were collected')
  const measurement = { ...source, images, applicationArchive, pages, limitMs, warmupMs, samplesMs, p95Ms }
  await writeFile(reportPath, JSON.stringify(measurement, null, 2) + '\n')
  process.stdout.write(`Automatic A4 PDF P95 ${p95Ms.toFixed(2)} ms across ${sampleCount} samples.\n`)
  expect(p95Ms).toBeLessThan(limitMs)
  if (localizationReportPath) {
    const localization = await checkPackagedLocalization(fixture)
    await writeFile(localizationReportPath, JSON.stringify({ ...source, images, ...localization }, null, 2) + '\n')
  }
  const signing = await checkPackagedSigning(fixture, form.id, submissionId)
  await writeFile(reportPath, JSON.stringify({ ...measurement, signing }, null, 2) + '\n')
  process.stdout.write('Packaged PDF signing preserved the original certificate after refusing an expired replacement.\n')
}, { rendererImage })
