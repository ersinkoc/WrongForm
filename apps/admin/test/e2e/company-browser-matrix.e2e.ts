import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { chromium, expect, firefox, webkit } from '@playwright/test'
import { ciApplicationArchive } from './ci-application-archive.ts'
import { editorTimeoutMs, withCompanyEditor } from './company-editor.e2e.ts'
import { fillCompanyApplication } from './company-form.e2e.ts'
import { companyApplication, companyApplicationTitle } from './company-form.fixture.ts'
import { withCompanyInstallation } from './company-installation.e2e.ts'

function launchChromeFromPair(channel: 'chrome-current' | 'chrome-previous') {
  const directory = process.env.WRONGFORM_CHROME_PAIR_DIR
  if (!directory) throw new Error('Provide WRONGFORM_CHROME_PAIR_DIR for the Chrome pair.')
  return chromium.launch({ executablePath: join(directory, channel, 'chrome-linux64', 'chrome') })
}

function launchEdgeFromPair(channel: 'edge-current' | 'edge-previous') {
  const directory = process.env.WRONGFORM_EDGE_PAIR_DIR
  if (!directory) throw new Error('Provide WRONGFORM_EDGE_PAIR_DIR for the Edge pair.')
  return chromium.launch({ executablePath: join(directory, channel, 'opt', 'microsoft', 'msedge', 'msedge') })
}

const browsers = {
  chromium: () => chromium.launch(),
  chrome: () => chromium.launch({ channel: 'chrome' }),
  'chrome-current': () => launchChromeFromPair('chrome-current'),
  'chrome-previous': () => launchChromeFromPair('chrome-previous'),
  msedge: () => chromium.launch({ channel: 'msedge' }),
  'edge-current': () => launchEdgeFromPair('edge-current'),
  'edge-previous': () => launchEdgeFromPair('edge-previous'),
  firefox: () => firefox.launch(),
  webkit: () => webkit.launch(),
}
const browserName = v.enum(['chromium', 'chrome', 'chrome-current', 'chrome-previous',
  'msedge', 'edge-current', 'edge-previous', 'firefox', 'webkit'])
const [report, ...requestedBrowsers] = process.argv.slice(2)
const image = process.env.WRONGFORM_IMAGE
if (!report || !image || !requestedBrowsers.length) throw new Error('Provide a report path, browser names and a local WRONGFORM_IMAGE.')
const selected = [...new Set(requestedBrowsers.map(name => browserName.parse(name)))]
const imageId = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', '--', image], { encoding: 'utf8' }).trim()
const applicationArchive = ciApplicationArchive(imageId)
const results: { browser: string; version: string; placement: string; publishedResponses: number }[] = []
const draft = v.object({
  rev: v.number().int().nonnegative(),
  schema: v.object({ nodes: v.record(v.object({ label: v.record(v.string()).optional() })) }),
})
const writeReport = () => writeFile(report, JSON.stringify({ imageId, applicationArchive, requestedBrowsers: selected, results }, null, 2) + '\n')

const verifyGroup = (group: readonly (keyof typeof browsers)[]) => withCompanyInstallation(async fixture => {
  const { client, request, origin, placement, sampleFormId } = fixture
  const form = await client.createImportedForm({ title: companyApplicationTitle, workspaceId: fixture.workspaceId, schema: companyApplication },
    randomUUID())
  await request(`/forms/${form.id}/publish`, 'POST', { expectedDraftRev: form.draftRev }, undefined, {
    headers: { 'Idempotency-Key': randomUUID() },
  })
  const publicForm = new URL(`/f/${fixture.tenant}/${form.slug}?lang=tr`, origin)
  for (const name of group) {
    const browser = await browsers[name]()
    try {
      process.stdout.write(`Checking ${name} ${browser.version()} on ${placement} storage.\n`)
      await withCompanyEditor(fixture, browser, async page => {
        const label = 'Browser check ' + name
        const savedDraft = async () => draft.parse(await (await request(`/forms/${sampleFormId}/draft`, 'GET')).json())
        let persisted = await savedDraft()
        const original = new Set(Object.keys(persisted.schema.nodes))
        await page.getByRole('tab', { name: 'Fields', exact: true }).click()
        await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
        await expect.poll(async () => Object.keys((await savedDraft()).schema.nodes).length, { timeout: 12_000 }).toBe(original.size + 1)
        const input = page.getByRole('textbox', { name: 'Field label', exact: true })
        await input.fill(label)
        await page.getByRole('button', { name: 'Apply changes', exact: true }).click()
        await expect.poll(async () => {
          persisted = await savedDraft()
          return Object.entries(persisted.schema.nodes).filter(([id]) => !original.has(id))
            .flatMap(([, node]) => Object.values(node.label ?? {}))
        }, { timeout: 12_000 }).toContain(label)
        const scope = `${name} on ${placement} storage, saved revision ${persisted.rev}`
        const editedField = Object.entries(persisted.schema.nodes).find(([id, node]) =>
          !original.has(id) && Object.values(node.label ?? {}).includes(label))
        if (!editedField) throw new Error(`${scope}: saved draft is missing the edited field`)
        const [fieldId] = editedField
        const draftPath = `/api/v1/forms/${sampleFormId}/draft`
        const draftOnReload = page.waitForResponse(response => {
          const url = new URL(response.url())
          return url.origin === origin.origin && url.pathname === draftPath && response.request().method() === 'GET'
        }, { timeout: editorTimeoutMs }).catch((failure: unknown) => {
          throw new Error(`${scope}: reload did not receive a draft response`, { cause: failure })
        })
        const [document, response] = await Promise.all([page.reload(), draftOnReload])
        expect(document?.status(), `${scope}: editor document status on reload`).toBe(200)
        expect(response.status(), `${scope}: draft response status on reload`).toBe(200)
        const restored = draft.parse(await response.json())
        expect(restored.rev, `${scope}: revision served to the browser on reload`).toBeGreaterThanOrEqual(persisted.rev)
        expect(Object.values(restored.schema.nodes[fieldId]?.label ?? {}),
          `${scope}: field ${fieldId} in browser revision ${restored.rev}`).toContain(label)
        const field = page.getByRole('region', { name: 'Form canvas', exact: true })
          .getByRole('button', { name: 'Select ' + label, exact: true })
        await expect(field, `${scope}: field ${fieldId} in the canvas after reload`).toBeVisible({ timeout: editorTimeoutMs })
      })
      const { desktop, mobile } = await fillCompanyApplication(publicForm, fixture.mailpit, browser, true).catch((failure: unknown) => {
        throw new Error(`${name} ${browser.version()} on ${placement} storage: published form journey failed`, { cause: failure })
      })
      const ids = [desktop.submissionId, mobile.submissionId]
      fixture.verifyStoredResponses(form.id, ids)
      results.push({ browser: name, version: browser.version(), placement, publishedResponses: ids.length })
      await writeReport()
    } finally { await browser.close() }
  }
}, { bothPlacements: true, https: true })

await writeReport()
// Four browsers use eight logins and sixteen submissions across both placements.
const browsersPerInstallation = 4
for (let offset = 0; offset < selected.length; offset += browsersPerInstallation) {
  await verifyGroup(selected.slice(offset, offset + browsersPerInstallation))
}

for (const placement of ['shared', 'assigned']) {
  const milestone = (name: string) => Number(results.find(result => result.placement === placement && result.browser === name)
    ?.version.split('.')[0])
  for (const [currentName, previousName] of [['chrome-current', 'chrome-previous'], ['edge-current', 'edge-previous']] as const) {
    if (selected.includes(currentName) && selected.includes(previousName)) {
      const previous = milestone(previousName)
      expect(previous).toBeGreaterThan(0)
      expect(milestone(currentName)).toBe(previous + 1)
    }
  }
}

expect(results).toHaveLength(selected.length * 2)
