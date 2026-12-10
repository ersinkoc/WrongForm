import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { chromium, expect, firefox, webkit } from '@playwright/test'
import { withCompanyEditor } from './company-editor.e2e.ts'
import { fillCompanyApplication } from './company-form.e2e.ts'
import { companyApplication, companyApplicationTitle } from './company-form.fixture.ts'
import { withCompanyInstallation } from './company-installation.e2e.ts'

const browsers = {
  chromium: () => chromium.launch(),
  chrome: () => chromium.launch({ channel: 'chrome' }),
  msedge: () => chromium.launch({ channel: 'msedge' }),
  firefox: () => firefox.launch(),
  webkit: () => webkit.launch(),
}
const browserName = v.enum(['chromium', 'chrome', 'msedge', 'firefox', 'webkit'])
const [report, ...requestedBrowsers] = process.argv.slice(2)
const image = process.env.WRONGFORM_IMAGE
if (!report || !image || !requestedBrowsers.length) throw new Error('Provide a report path, browser names and a local WRONGFORM_IMAGE.')
const selected = [...new Set(requestedBrowsers.map(name => browserName.parse(name)))]
const imageId = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', '--', image], { encoding: 'utf8' }).trim()
const results: { browser: string; version: string; placement: string; publishedResponses: number }[] = []
const draft = v.object({ schema: v.object({ nodes: v.record(v.object({ label: v.record(v.string()).optional() })) }) })
const writeReport = () => writeFile(report, JSON.stringify({ imageId, requestedBrowsers: selected, results }, null, 2) + '\n')

await writeReport()
await withCompanyInstallation(async fixture => {
  const { client, request, origin, placement, sampleFormId } = fixture
  const form = await client.createImportedForm({ title: companyApplicationTitle, workspaceId: fixture.workspaceId, schema: companyApplication },
    randomUUID())
  await request(`/forms/${form.id}/publish`, 'POST', { expectedDraftRev: form.draftRev }, undefined, {
    headers: { 'Idempotency-Key': randomUUID() },
  })
  const publicForm = new URL(`/f/${fixture.tenant}/${form.slug}?lang=tr`, origin)
  for (const name of selected) {
    const browser = await browsers[name]()
    try {
      process.stdout.write(`Checking ${name} ${browser.version()} on ${placement} storage.\n`)
      await withCompanyEditor(fixture, browser, async page => {
        const label = 'Browser check ' + name
        const savedDraft = async () => draft.parse(await (await request(`/forms/${sampleFormId}/draft`, 'GET')).json())
        const original = Object.keys((await savedDraft()).schema.nodes)
        await page.getByRole('tab', { name: 'Fields', exact: true }).click()
        await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
        await expect.poll(async () => Object.keys((await savedDraft()).schema.nodes).length, { timeout: 12_000 }).toBe(original.length + 1)
        const input = page.getByRole('textbox', { name: 'Field label', exact: true })
        await input.fill(label)
        await page.getByRole('button', { name: 'Apply changes', exact: true }).click()
        await expect.poll(async () => {
          const saved = await savedDraft()
          return Object.entries(saved.schema.nodes).filter(([id]) => !original.includes(id))
            .flatMap(([, node]) => Object.values(node.label ?? {}))
        }, { timeout: 12_000 }).toContain(label)
        await page.reload()
        await expect(page.getByRole('region', { name: 'Form canvas', exact: true })
          .getByRole('button', { name: 'Select ' + label, exact: true })).toBeVisible()
      })
      const { desktop, mobile } = await fillCompanyApplication(publicForm, fixture.mailpit, browser, true)
      const ids = [desktop.submissionId, mobile.submissionId]
      fixture.verifyStoredResponses(form.id, ids)
      results.push({ browser: name, version: browser.version(), placement, publishedResponses: ids.length })
      await writeReport()
    } finally { await browser.close() }
  }
}, { bothPlacements: true, https: true })

expect(results).toHaveLength(selected.length * 2)
