import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import axe from 'axe-core'
import { ciApplicationArchive } from './ci-application-archive.ts'
import { withCompanyEditor } from './company-editor.e2e.ts'
import { companyApplication, companyApplicationTitle } from './company-form.fixture.ts'
import { withCompanyInstallation } from './company-installation.e2e.ts'

const [report] = process.argv.slice(2)
const image = process.env.WRONGFORM_IMAGE
if (!report || !image) throw new Error('Provide a report path and set WRONGFORM_IMAGE to a local production image.')
const imageId = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', '--', image], { encoding: 'utf8' }).trim()
const applicationArchive = ciApplicationArchive(imageId)
const browser = await chromium.launch()
const widths = [1440, 390] as const
const reflowWidth = 320
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
type Stage = 'sign-in' | 'organization-confirmation' | 'forms' | 'editor' | 'respondent' | 'verification-dialog'
const results: { placement: string; stage: Stage; width: number; violations: { rule: string; targets: unknown[] }[] }[] = []
const keyboard: { placement: string; width: number; returnedFocus: boolean }[] = []
const reflow: { placement: string; stage: Stage; viewportWidth: number; clientWidth: number; scrollWidth: number }[] = []
const source = { headSha: process.env.GITHUB_SHA, ciRunId: process.env.GITHUB_RUN_ID && Number(process.env.GITHUB_RUN_ID) }
const writeReport = () => writeFile(report, JSON.stringify({ ...source, imageId, applicationArchive, browser: browser.version(), axe: axe.version, tags,
  results, keyboard, reflow }, null, 2) + '\n')

async function audit(placement: string, stage: Stage, page: Page) {
  const size = page.viewportSize()
  if (!size) throw new Error('Expected a browser viewport')
  await page.evaluate(axe.source)
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const violations = await page.evaluate(async rules => {
        const { axe: runner } = globalThis as typeof globalThis & { axe?: { run: typeof axe.run } }
        if (!runner) throw new Error('The accessibility auditor did not load')
        const { violations } = await runner.run({ runOnly: { type: 'tag', values: rules } })
        return violations.map(violation => ({ rule: violation.id, targets: violation.nodes.map(node => node.target) }))
      }, tags)
      results.push({ placement, stage, width, violations })
      await writeReport()
    }
    await page.setViewportSize({ width: reflowWidth, height: 844 })
    const dimensions = await page.evaluate(() => ({
      viewportWidth: window.innerWidth, clientWidth: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth,
    }))
    reflow.push({ placement, stage, ...dimensions })
    await writeReport()
  } finally { await page.setViewportSize(size) }
}

try {
  await writeReport()
  await withCompanyInstallation(async fixture => {
    const { client, request, origin, placement } = fixture
    await withCompanyEditor(fixture, browser, undefined, (stage, page) => audit(placement, stage, page))
    const form = await client.createImportedForm({ title: companyApplicationTitle, workspaceId: fixture.workspaceId, schema: companyApplication },
      randomUUID())
    await request(`/forms/${form.id}/publish`, 'POST', { expectedDraftRev: form.draftRev }, undefined, {
      headers: { 'Idempotency-Key': randomUUID() },
    })
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'tr-TR', ignoreHTTPSErrors: true })
    try {
      const page = await context.newPage()
      expect((await page.goto(new URL(`/f/${fixture.tenant}/${form.slug}?lang=tr`, origin).href))?.status()).toBe(200)
      const input = page.getByRole('textbox', { name: 'E-posta adresi', exact: true })
      await input.fill('accessibility-fixture@example.test')
      await audit(placement, 'respondent', page)
      const verify = page.getByRole('button', { name: 'E-postayı doğrula', exact: true })
      const dialog = page.getByRole('dialog', { name: 'E-postayı doğrula', exact: true })
      await verify.press('Enter')
      await expect(dialog).toBeVisible()
      await audit(placement, 'verification-dialog', page)
      for (const key of ['Tab', 'Shift+Tab']) {
        // Go past the ends of the dialog in both directions.
        for (let step = 0; step < 6; step++) {
          await page.keyboard.press(key)
          expect(await dialog.evaluate(element => element.contains(element.ownerDocument.activeElement))).toBe(true)
        }
      }
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(verify).toBeFocused()
      keyboard.push({ placement, width: 390, returnedFocus: true })
      await writeReport()
    } finally { await context.close() }
  }, { bothPlacements: true, https: true })
  expect(results).toHaveLength(24)
  expect(results.filter(result => result.violations.length)).toEqual([])
  expect(reflow).toHaveLength(12)
  expect(reflow.filter(result => result.viewportWidth !== reflowWidth || result.scrollWidth > result.clientWidth)).toEqual([])
} finally { await browser.close() }
