import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Locator, Page, Response as BrowserResponse, Route } from '@playwright/test'
import { browserSessionCookies } from './identity-test-fixture.js'
import { digitizeDocxFixture, digitizeDocxMime } from './digitize-test-fixtures.js'
import { builderClipboardType, createHttpBuilderTransport, parseBuilderField, parseRealtimeServerFrame, previewScenarioScope, textSchema } from '@wrongform/builder-core'
import type { FieldNode } from '@wrongform/builder-core'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { formVersionDetailSchema } from '@wrongform/sdk'
import { startConfiguredServer } from '@wrongform/server'
import { createServer as createViteServer } from 'vite'
import type { ViteDevServer } from 'vite'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const display = { id: 'core-display', package: '@wrongform/plugin-core-display', version: '0.3.0', trust: 'core' } as const
const adminPageExample = { id: 'example-admin-page', package: '@wrongform/plugin-example-admin-page', version: '0.1.0', trust: 'platform' } as const
const analytics = { id: 'analytics', package: '@wrongform/plugin-analytics', version: '0.1.0', trust: 'core' } as const
const widgetExample = { id: 'example-dashboard-widget', package: '@wrongform/plugin-example-dashboard-widget', version: '0.1.0', trust: 'platform' } as const
const panelExample = { id: 'example-builder-panel', package: '@wrongform/plugin-example-builder-panel', version: '0.1.0', trust: 'platform' } as const
const coreLints = { id: 'core-lints', package: '@wrongform/plugin-core-lints', version: '0.1.0', trust: 'core' } as const
const validators = { id: 'core-validators', package: '@wrongform/plugin-core-validators', version: '0.5.0', trust: 'core' } as const
const functions = { id: 'core-functions', package: '@wrongform/plugin-core-functions', version: '0.1.0', trust: 'core' } as const
const storageLocal = { id: 'storage-local', package: '@wrongform/plugin-storage-local', version: '0.1.0', trust: 'core' } as const
const pdfDesigner = { id: 'pdf-designer', package: '@wrongform/plugin-pdf-designer', version: '0.1.0', trust: 'core' } as const
const pdfOverlay = { id: 'pdf-overlay', package: '@wrongform/plugin-pdf-overlay', version: '0.1.0', trust: 'core' } as const
const localeDefaults = { id: 'locale-en', package: '@wrongform/plugin-locale-en', version: '0.2.0', trust: 'core' } as const

interface ClipboardTransfer {
  readonly items: { add(file: File): unknown }
  getData(type: string): string
  setData(type: string, value: string): void
}
interface BrowserClipboard {
  readonly DataTransfer: new () => ClipboardTransfer
  readonly ClipboardEvent: new (type: 'copy' | 'paste', options: {
    bubbles: boolean; cancelable: boolean; clipboardData: ClipboardTransfer
  }) => { readonly defaultPrevented: boolean }
}

async function pressHistoryButton(page: Page, name: 'Undo' | 'Redo') {
  const button = page.getByRole('button', { name, exact: true })
  await browserExpect(button).toBeEnabled()
  await button.press('Enter')
}

async function center(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Expected a visible drag target')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function viteServer(backend: number, cacheDir: string) {
  const previous = process.env.WRONGFORM_DEV_API_PORT
  process.env.WRONGFORM_DEV_API_PORT = String(backend)
  try {
    return await createViteServer({ root: fileURLToPath(new URL('../../../apps/admin/', import.meta.url)), cacheDir, server: { port: 0 } })
  } finally {
    if (previous === undefined) delete process.env.WRONGFORM_DEV_API_PORT
    else process.env.WRONGFORM_DEV_API_PORT = previous
  }
}

async function savedEditorDraft(remote: ReturnType<typeof createHttpBuilderTransport>) {
  const result = await remote.getDraft(AbortSignal.timeout(10_000))
  if (!result.success) throw new Error('Expected the saved editor draft')
  return { schema: result.data.schema, rev: BigInt(result.data.rev) }
}

async function checkSectionWorkspace(page: Page, canvas: Locator, draft: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('tab', { name: 'Fields', exact: true }).click()
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  const fieldLabel = page.getByRole('textbox', { name: 'Field label', exact: true })
  await fieldLabel.fill('Contact name')
  await fieldLabel.press('Tab')
  await page.getByRole('button', { name: 'Add Section', exact: true }).press('Enter')
  await browserExpect(canvas.getByText('Add a field from the palette to this section.', { exact: true })).toBeVisible()
  await fieldLabel.fill('Delivery details')
  await fieldLabel.press('Tab')
  await page.getByRole('tab', { name: 'Field options', exact: true }).press('Enter')
  const collapsibleSection = page.getByRole('switch', { name: 'Collapsible section', exact: true })
  await browserExpect(collapsibleSection).toHaveAttribute('aria-checked', 'false')
  await collapsibleSection.press('Space')
  await browserExpect(collapsibleSection).toHaveAttribute('aria-checked', 'true')
  const sectionBorder = page.getByRole('switch', { name: 'Show border', exact: true })
  await browserExpect(sectionBorder).toHaveAttribute('aria-checked', 'true')
  await sectionBorder.press('Space')
  await browserExpect(sectionBorder).toHaveAttribute('aria-checked', 'false')
  await page.getByRole('button', { name: 'Apply options', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Add Long text', exact: true }).press('Enter')
  await browserExpect(draft).toBeVisible()
  const sectionDraft = () => savedEditorDraft(remote)
  const savedSectionDraft = (await sectionDraft()).schema
  const originalSection = Object.values(savedSectionDraft.nodes).find(node => node.kind === 'section')
    ?? expect.unreachable('Expected the original section')
  expect(originalSection).toMatchObject({ label: { en: 'Delivery details' }, props: { collapsible: true, border: false } })
  expect(originalSection.children.map(id => savedSectionDraft.nodes[id]?.type)).toEqual(['core-fields/text', 'core-fields/textarea'])
  const sectionCard = canvas.getByRole('button', { name: 'Select Delivery details', exact: true })
  await sectionCard.click()
  await sectionCard.press('Control+d')
  await browserExpect(sectionCard).toHaveCount(2)
  await browserExpect(draft).toBeVisible()
  const duplicatedDraft = (await sectionDraft()).schema
  const copiedSection = Object.values(duplicatedDraft.nodes).find(node => node.kind === 'section' && node.id !== originalSection.id)
  expect(copiedSection).toMatchObject({ kind: 'section', children: [expect.any(String), expect.any(String)] })
  expect(copiedSection && 'children' in copiedSection ? copiedSection.children : []).not.toEqual(originalSection.children)
  await pressHistoryButton(page, 'Undo')
  await browserExpect(sectionCard).toHaveCount(1)
  await browserExpect(draft).toBeVisible()
  await page.reload()
  await browserExpect(sectionCard).toHaveCount(1)
  const originalId = originalSection.id
  const contactId = Object.values(savedSectionDraft.nodes).find(node => node.label?.en === 'Contact name')?.id ?? expect.unreachable()
  const longTextId = originalSection.children[1] ?? expect.unreachable('Expected a second section field')
  const sectionDrop = canvas.locator(`[data-container-drop="section:${originalId}"]`)
  const pageDrop = canvas.locator('[data-container-drop^="canvas-end:"]')
  const contactHandle = canvas.getByRole('button', { name: 'Move Contact name', exact: true })
  const contactCard = canvas.getByRole('button', { name: 'Select Contact name', exact: true })
  const beforeDrag = (await sectionDraft()).rev
  const beginPointerMove = async (handle: Locator, target: Locator) => {
    await target.scrollIntoViewIfNeeded()
    await handle.scrollIntoViewIfNeeded()
    const grab = await center(handle)
    const destination = await center(target)
    await page.mouse.move(grab.x, grab.y)
    await page.mouse.down()
    await page.mouse.move(destination.x, destination.y, { steps: 12 })
  }
  await beginPointerMove(contactHandle, sectionDrop)
  await browserExpect(sectionDrop).toHaveAttribute('data-drop-over', 'true')
  expect((await sectionDraft()).rev).toBe(beforeDrag)
  await page.mouse.up()
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 1n)
  expect((await sectionDraft()).schema.nodes[originalId]).toMatchObject({
    children: [...originalSection.children, contactId],
  })
  await browserExpect(contactCard).toBeFocused()

  const longTextDrop = canvas.locator(`[data-node-id="${longTextId}"]`).locator('..')
  const startKeyboardMove = async () => {
    await contactHandle.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowUp')
    await browserExpect(longTextDrop).toHaveAttribute('data-drop-target', 'true')
  }
  await startKeyboardMove()
  await contactHandle.press('Escape')
  expect((await sectionDraft()).rev).toBe(beforeDrag + 1n)
  await startKeyboardMove()
  await contactHandle.press('Space')
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 2n)
  expect((await sectionDraft()).schema.nodes[originalId]).toMatchObject({
    children: [originalSection.children[0], contactId, longTextId],
  })

  await beginPointerMove(contactHandle, pageDrop)
  await browserExpect(pageDrop).toHaveText('Drop at the end of the page')
  await browserExpect(pageDrop).toHaveAttribute('data-drop-over', 'true')
  await page.mouse.up()
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 3n)
  expect((await sectionDraft()).schema.pages[0]?.children).toEqual([originalId, contactId])
  await browserExpect(contactCard).toBeFocused()

  const undoDesign = page.getByRole('button', { name: 'Undo', exact: true })
  for (const rev of [4n, 5n, 6n]) {
    await undoDesign.click()
    await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + rev)
  }
  expect((await sectionDraft()).schema.pages[0]?.children).toEqual([contactId, originalId])
  expect((await sectionDraft()).schema.nodes[originalId]).toMatchObject({ children: originalSection.children })
  await beginPointerMove(page.getByRole('button', { name: 'Drag Number to the form', exact: true }), sectionDrop)
  await browserExpect(sectionDrop).toHaveAttribute('data-drop-over', 'true')
  await page.mouse.up()
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 7n)
  expect((await sectionDraft()).schema.nodes[originalId]).toMatchObject({
    children: [...originalSection.children, expect.any(String)],
  })
  await browserExpect(canvas.getByRole('button', { name: 'Select Number', exact: true })).toBeVisible()
  await undoDesign.press('Enter')
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 8n)

  const tools = page.getByRole('complementary', { name: 'Editor tools', exact: true })
  await tools.getByRole('tab', { name: 'Outline', exact: true }).click()
  const outline = tools.getByRole('tabpanel', { name: 'Outline', exact: true })
  const outlineHandle = outline.getByRole('button', { name: 'Move Contact name', exact: true })
  const outlineBranch = outline.locator(`[data-outline-node="${originalId}"]`).locator('..').locator('..')
  const outlineChildren = outlineBranch.getByRole('list')
  await browserExpect(outlineChildren.getByRole('button', { name: 'Long text', exact: true })).toBeVisible()
  const outlineSection = outlineBranch.locator(`[data-container-drop="outline-section:${originalId}"]`)
  const outlinePage = outline.locator('[data-container-drop^="outline:pg_"]')
  const outlineGrab = await center(outlineHandle)
  await page.mouse.move(outlineGrab.x, outlineGrab.y)
  await page.mouse.down()
  await page.mouse.move(outlineGrab.x, outlineGrab.y + 12, { steps: 4 })
  await browserExpect(outlineSection).toHaveText('Drop into Delivery details')
  const outlineDestination = await center(outlineSection)
  await page.mouse.move(outlineDestination.x, outlineDestination.y, { steps: 8 })
  await browserExpect(outlineSection).toHaveAttribute('data-drop-over', 'true')
  await page.mouse.up()
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 9n)
  await browserExpect(outlineChildren.getByRole('button', { name: 'Contact name', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await browserExpect(outlineHandle).toBeFocused()
  await outlineHandle.press('Alt+ArrowUp')
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 10n)
  expect((await sectionDraft()).schema.nodes[originalId]).toMatchObject({
    children: [originalSection.children[0], contactId, longTextId],
  })
  await outlineHandle.press('Alt+ArrowUp')
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 11n)
  await outlineHandle.press('Alt+ArrowUp')
  expect((await sectionDraft()).rev).toBe(beforeDrag + 11n)
  for (const rev of [12n, 13n]) {
    await undoDesign.click()
    await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + rev)
  }
  const liftFromOutline = async () => {
    await outlineHandle.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await browserExpect(outlinePage).toHaveAttribute('data-drop-over', 'true')
  }
  await liftFromOutline()
  await page.keyboard.press('Escape')
  expect((await sectionDraft()).rev).toBe(beforeDrag + 13n)
  await liftFromOutline()
  await page.keyboard.press('Space')
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 14n)
  await browserExpect(outlineHandle).toBeFocused()
  expect((await sectionDraft()).schema.pages[0]?.children).toEqual([originalId, contactId])
  for (const rev of [15n, 16n]) {
    await undoDesign.click()
    await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + rev)
  }
  await browserExpect(outlineChildren.getByRole('button', { name: 'Contact name', exact: true })).toHaveCount(0)
  await browserExpect(contactCard).toBeVisible()
  expect((await sectionDraft()).schema.pages[0]?.children).toEqual([contactId, originalId])
  await contactCard.click()
  await canvas.getByRole('slider', { name: 'Resize Contact name', exact: true }).press('Alt+ArrowDown')
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 17n)
  expect((await sectionDraft()).schema.pages[0]?.children).toEqual([originalId, contactId])
  expect((await sectionDraft()).schema.nodes[contactId]?.layout.span).toBe(12)
  await undoDesign.press('Enter')
  await expect.poll(async () => (await sectionDraft()).rev).toBe(beforeDrag + 18n)

  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const sectionGroup = page.getByRole('tabpanel', { name: 'Preview', exact: true }).getByRole('group', { name: 'Delivery details', exact: true })
  const sectionToggle = sectionGroup.getByRole('button', { name: 'Delivery details', exact: true })
  const sectionAnswer = sectionGroup.getByRole('textbox', { name: 'Short text', exact: true })
  await browserExpect(sectionGroup).toHaveAttribute('data-borderless', 'true')
  await sectionAnswer.fill('Keep this answer')
  await sectionToggle.press('Enter')
  await browserExpect(sectionToggle).toHaveAttribute('aria-expanded', 'false')
  await browserExpect(sectionAnswer).not.toBeVisible()
  await sectionToggle.press('Enter')
  await browserExpect(sectionAnswer).toHaveValue('Keep this answer')
  await page.setViewportSize({ width: 390, height: 844 })
  await browserExpect(sectionGroup).toBeVisible()
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
}

async function checkLayoutHistory(page: Page, canvas: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  const tools = page.getByRole('complementary', { name: 'Editor tools', exact: true })
  const current = () => savedEditorDraft(remote)
  const track = async (rev: bigint) => {
    await expect.poll(async () => (await current()).rev, { timeout: 7_500 }).toBe(rev)
    return (await current()).schema
  }
  let firstRev = (await current()).rev
  const titles = ['Short text', 'Long text', 'Number', 'Amount of money', 'Rating', 'Website URL', 'Email address', 'Phone number', 'Switch', 'Consent checkbox']
  for (const title of titles) {
    const add = tools.getByRole('button', { name: `Add ${title}`, exact: true })
    await browserExpect(add).toBeEnabled()
    await add.press('Enter')
    firstRev++
    await expect.poll(async () => (await current()).rev, { timeout: 7_500 }).toBe(firstRev)
  }
  const initial = (await current()).schema
  const roots = initial.pages[0]?.children ?? []
  expect(roots).toHaveLength(10)
  const textId = roots[0] ?? expect.unreachable()
  const numberId = roots[2] ?? expect.unreachable()

  await tools.getByRole('tab', { name: 'Outline', exact: true }).click()
  const number = tools.getByRole('button', { name: 'Number', exact: true })
  const text = tools.getByRole('button', { name: 'Short text', exact: true })
  await number.click()
  await text.click({ modifiers: ['Control'] })
  await browserExpect(number).toHaveAttribute('aria-pressed', 'true')
  await browserExpect(text).toHaveAttribute('aria-pressed', 'true')
  const groupAction = canvas.getByRole('button', { name: 'Group in a section', exact: true })
  await browserExpect(groupAction).toBeVisible()
  await text.press('Control+g')
  const groupRev = firstRev + 3n
  const grouped = await track(groupRev)
  const groupId = grouped.pages[0]?.children[0] ?? expect.unreachable()
  expect(grouped.pages[0]?.children).toEqual([groupId, ...roots.filter(id => id !== textId && id !== numberId)])
  expect(grouped.nodes[groupId]).toMatchObject({ kind: 'section', children: [textId, numberId] })
  expect(grouped.nodes[textId]).toEqual(initial.nodes[textId])
  expect(grouped.nodes[numberId]).toEqual(initial.nodes[numberId])

  const group = canvas.getByRole('button', { name: 'Select Section', exact: true })
  const resize = canvas.getByRole('slider', { name: 'Resize Section', exact: true })
  await browserExpect(group).toBeFocused()
  await number.click()
  await tools.getByRole('button', { name: 'Long text', exact: true }).click({ modifiers: ['Shift'] })
  await browserExpect(groupAction).toHaveCount(0)
  expect((await current()).rev).toBe(groupRev)
  await group.click()
  await resize.press('ArrowLeft')
  const resized = await track(groupRev + 1n)
  expect(resized.nodes[groupId]?.layout.span).toBe(11)

  await page.getByRole('button', { name: 'Add page', exact: true }).click()
  await track(groupRev + 3n)
  const pages = canvas.getByRole('navigation', { name: 'Form pages', exact: true })
  const second = pages.getByRole('button', { name: 'Page 2', exact: true })
  await browserExpect(second).toHaveAttribute('aria-current', 'page')
  await pages.getByRole('button', { name: 'Page 1', exact: true }).click()
  const handle = canvas.getByRole('button', { name: 'Move Section', exact: true })
  await handle.scrollIntoViewIfNeeded()
  const from = await center(handle)
  const to = await center(second)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await browserExpect(second.locator('..')).toHaveAttribute('data-page-drop-target', 'true')
  await page.mouse.up()
  const moved = await track(groupRev + 4n)
  expect(moved.pages[1]?.children).toEqual([groupId])
  await browserExpect(second).toHaveAttribute('aria-current', 'page')
  await browserExpect(group).toBeFocused()
  await resize.press('ArrowLeft')
  let rev = groupRev + 5n
  expect((await track(rev)).nodes[groupId]?.layout.span).toBe(10)

  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  const redo = page.getByRole('button', { name: 'Redo', exact: true })
  for (const count of [1n, 1n, 2n, 1n, 3n]) {
    await undo.click()
    rev += count
    await track(rev)
  }
  expect((await current()).schema).toEqual(initial)
  await browserExpect(group).toHaveCount(0)
  await redo.click()
  expect(await track(rev + 3n)).toEqual(grouped)
  await redo.click()
  expect(await track(rev + 4n)).toEqual(resized)
  await browserExpect(group).toBeVisible()
  await page.addInitScript(() => {
    // The width can change before the browser delivers the media query event.
    interface MediaQuery {
      addEventListener(type: string, ...args: unknown[]): void
    }
    const browser = globalThis as unknown as { matchMedia(query: string): MediaQuery }
    const match = browser.matchMedia.bind(browser)
    browser.matchMedia = query => {
      const media = match(query)
      if (query === '(max-width: 62rem)') {
        const listen = media.addEventListener.bind(media)
        media.addEventListener = (type, ...args) => {
          if (type !== 'change') listen(type, ...args)
        }
      }
      return media
    }
  })
  await page.reload()
  await browserExpect(group).toBeVisible()
  expect((await current()).schema).toEqual(resized)
  await page.setViewportSize({ width: 390, height: 844 })
  await canvas.getByRole('button', { name: 'Select Long text', exact: true }).press('Enter')
  const phoneSettings = page.getByRole('dialog', { name: 'Field settings', exact: true })
  await phoneSettings.getByRole('button', { name: 'Close panel', exact: true }).click()
  await groupAction.click()
  const mobile = await track(rev + 6n)
  const mobileGroup = mobile.pages[0]?.children[1] ?? expect.unreachable()
  expect(mobile.nodes[mobileGroup]).toMatchObject({ kind: 'section', children: [roots[1]] })
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
}

async function checkRepeatingGroup(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  const fieldLabel = page.getByRole('textbox', { name: 'Field label', exact: true })
  await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
  await fieldLabel.fill('Participant count')
  await fieldLabel.press('Tab')
  await page.getByRole('button', { name: 'Add Repeating group', exact: true }).press('Enter')
  await browserExpect(canvas.getByText('Add the fields to show in each row.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await fieldLabel.fill('Participant name')
  const groupCard = canvas.getByRole('button', { name: 'Select Repeating group', exact: true })
  await groupCard.click()
  await browserExpect(saved).toBeVisible()
  const withName = await savedEditorDraft(remote)
  const repeat = Object.values(withName.schema.nodes).find(node => node.kind === 'repeat')
    ?? expect.unreachable('Expected the repeat')
  const [nameId] = repeat.children
  expect(nameId && withName.schema.nodes[nameId]).toMatchObject({
    kind: 'field', label: { en: 'Participant name' },
  })
  expect(repeat).toMatchObject({ type: 'core-fields/repeat', key: expect.stringMatching(/^f_repeat_/u), props: { min: 0, max: 50, display: 'cards' } })
  const countField = Object.values(withName.schema.nodes).find(node => node.label?.en === 'Participant count')
  if (countField?.kind !== 'field') expect.unreachable('Expected the root count field')

  const drop = canvas.locator(`[data-container-drop="section:${repeat.id}"]`)
  await drop.scrollIntoViewIfNeeded()
  const longText = page.getByRole('button', { name: 'Drag Long text to the form', exact: true })
  await longText.scrollIntoViewIfNeeded()
  const from = await center(longText)
  const destination = await center(drop)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(destination.x, destination.y, { steps: 12 })
  await browserExpect(drop).toHaveAttribute('data-drop-over', 'true')
  await page.mouse.up()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(withName.rev + 1n)
  const original = await savedEditorDraft(remote)
  expect(original.schema.nodes[repeat.id]).toMatchObject({ children: [nameId, expect.any(String)] })
  await groupCard.click()
  const designOptions = page.getByRole('tab', { name: 'Field options', exact: true })
  await designOptions.press('Enter')
  const minimum = page.getByRole('spinbutton', { name: 'Minimum', exact: true })
  const maximum = page.getByRole('spinbutton', { name: 'Maximum', exact: true })
  const apply = page.getByRole('button', { name: 'Apply options', exact: true })
  await minimum.fill('3')
  await maximum.fill('2')
  await apply.press('Enter')
  await browserExpect(page.getByRole('alert').filter({ hasText: 'Repeat minimum exceeds its maximum.' })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(original.rev)
  await minimum.fill('1')
  await page.getByRole('combobox', { name: 'Row layout', exact: true }).press('Enter')
  await page.getByRole('option', { name: 'Table', exact: true }).press('Enter')
  await page.getByRole('textbox', { name: 'Row label', exact: true }).fill('Participant {{ $index + 1 }}')
  await page.getByRole('textbox', { name: 'Add button label', exact: true }).fill('Add participant')
  await apply.press('Enter')
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(original.rev + 1n)
  expect((await savedEditorDraft(remote)).schema.nodes[repeat.id]?.props).toMatchObject({
    min: 1, max: 2, display: 'table', itemLabel: { en: 'Participant {{ $index + 1 }}' }, addLabel: { en: 'Add participant' },
  })

  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const table = preview.getByRole('table', { name: 'Repeating group', exact: true })
  const first = table.getByRole('row', { name: /^Participant 1/u })
  const second = table.getByRole('row', { name: /^Participant 2/u })
  const add = preview.getByRole('button', { name: 'Add participant', exact: true })
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  await browserExpect(first).toBeVisible()
  await browserExpect(second).toHaveCount(0)
  await first.getByRole('textbox', { name: 'Participant name', exact: true }).fill('Ada')
  await add.click()
  await browserExpect(add).toHaveCount(0)
  await second.getByRole('textbox', { name: 'Participant name', exact: true }).fill('Bea')
  await first.getByRole('button', { name: 'Move Participant 1 down', exact: true }).click()
  await browserExpect(first.getByRole('textbox', { name: 'Participant name', exact: true })).toHaveValue('Bea')
  await browserExpect(second.getByRole('textbox', { name: 'Participant name', exact: true })).toHaveValue('Ada')
  const restoreOrder = second.getByRole('button', { name: 'Move Participant 2 up', exact: true })
  await browserExpect(restoreOrder).toBeFocused()
  await page.keyboard.press('Enter')
  await browserExpect(first.getByRole('textbox', { name: 'Participant name', exact: true })).toHaveValue('Ada')
  await second.getByRole('button', { name: 'Remove Participant 2', exact: true }).press('Enter')
  await browserExpect(add).toBeVisible()
  await browserExpect(first.getByRole('textbox', { name: 'Participant name', exact: true })).toHaveValue('Ada')
  await browserExpect(first.getByRole('button', { name: 'Remove Participant 1', exact: true })).toHaveCount(0)

  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await groupCard.click()
  await designOptions.press('Enter')
  const count = page.getByRole('textbox', { name: 'Number of rows', exact: true })
  await count.fill("'wrong type'")
  await apply.press('Enter')
  await browserExpect(page.getByRole('alert').filter({ hasText: 'Number of rows' })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(original.rev + 1n)
  await count.clear()
  await count.press('Control+Space')
  await page.getByRole('menuitem', { name: /Participant count/u }).press('Enter')
  await browserExpect(count).toHaveValue(countField.key)
  await apply.press('Enter')
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(original.rev + 2n)
  const check = await remote.checkDraft(AbortSignal.timeout(10_000))
  expect(check).toMatchObject({ success: true, data: { valid: true } })

  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const participants = preview.getByRole('spinbutton', { name: 'Participant count', exact: true })
  await participants.fill('2')
  const name = second.getByRole('textbox', { name: 'Participant name', exact: true })
  await name.fill('Restore this answer')
  await participants.fill('1')
  await browserExpect(second).toHaveCount(0)
  await participants.fill('2')
  await browserExpect(name).toHaveValue('Restore this answer')
  await browserExpect(add).toHaveCount(0)
  await browserExpect(preview.getByRole('button', { name: /^Remove Participant/u })).toHaveCount(0)
  await browserExpect(preview.getByRole('button', { name: /^Move Participant/u })).toHaveCount(0)
  expect((await savedEditorDraft(remote)).rev).toBe(original.rev + 2n)
}

async function checkSuggestions(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>, disable: () => Promise<unknown>) {
  const suggestions = page.getByRole('button', { name: 'Suggestions', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Suggestions', exact: true })
  const add = page.getByRole('button', { name: 'Add Short text', exact: true })
  const editorLabel = page.getByRole('textbox', { name: 'Field label', exact: true })
  const assets = /\/_plugins\/core-lints\/[^/]+\/builder\.js(?:\?|$)/u
  let loads = 0
  const modelRequests: string[] = []
  page.on('request', request => {
    if (assets.test(request.url())) loads++
    const path = new URL(request.url()).pathname
    if (/^\/api\/v1\/(?:ai|forms\/[^/]+\/ai)\//u.test(path)) modelRequests.push(path)
  })
  const blocked = (route: Route) => route.fulfill({ status: 503 })
  await page.route(assets, blocked)
  await page.reload()
  await browserExpect(canvas).toBeVisible()
  expect(loads).toBe(0)
  for (let index = 0; index < 2; index++) {
    await add.press('Enter')
    await editorLabel.fill('Contact')
    await editorLabel.press('Enter')
    await browserExpect(saved).toBeVisible()
  }
  await suggestions.click()
  await browserExpect(dialog.getByRole('button', { name: 'Review with AI', exact: true })).toHaveCount(0)
  await browserExpect(dialog.getByRole('alert')).toHaveText('Some suggestions could not be loaded.')
  await page.unroute(assets, blocked)
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click()
  const duplicate = dialog.getByText('Use a distinct label for each field on this page.', { exact: true })
  await browserExpect(duplicate).toBeVisible()
  const latest = await savedEditorDraft(remote)
  const field = Object.values(latest.schema.nodes).find(node => node.label?.en === 'Contact')
  if (!field) expect.unreachable('Expected the duplicate field')
  const rename = async (label: string) => {
    const { rev } = await savedEditorDraft(remote)
    expect(await remote.submit({ txId: newId('tx'), baseRev: Number(rev), source: 'user', ops: [
      { opId: newId('op'), op: { kind: 'node.set', nodeId: field.id, path: ['label', 'en'], value: label } },
    ] }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  }
  await rename('Main contact')
  await browserExpect(dialog.getByRole('status')).toHaveText('No suggestions for this draft.')
  await rename('Contact')
  await browserExpect(duplicate).toBeVisible()
  await dialog.getByRole('button', { name: 'Contact', exact: true }).click()
  await browserExpect(dialog).toHaveCount(0)
  await browserExpect(editorLabel).toHaveValue('Contact')
  await editorLabel.fill('Alternate contact')
  await editorLabel.press('Enter')
  await browserExpect(saved).toBeVisible()
  await suggestions.click()
  await browserExpect(dialog.getByRole('status')).toHaveText('No suggestions for this draft.')
  await page.keyboard.press('Escape')
  await browserExpect(dialog).toHaveCount(0)
  await browserExpect(suggestions).toBeFocused()
  await page.getByRole('button', { name: 'Add Email address', exact: true }).press('Enter')
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).some(node => node.type === 'core-fields/email')).toBe(true)
  const withEmail = await savedEditorDraft(remote)
  const email = Object.values(withEmail.schema.nodes).find(node => node.type === 'core-fields/email') ?? expect.unreachable('Expected an email field')
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(withEmail.rev), source: 'user', ops: [
    { opId: newId('op'), op: { kind: 'node.unset', nodeId: email.id, path: ['sensitive'] } },
  ] }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  await suggestions.click()
  await browserExpect(dialog.getByText('Review how this form explains and asks for consent to collect personal data.', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await browserExpect(dialog).toHaveCount(0)
  await browserExpect(suggestions).toBeFocused()
  await page.getByRole('button', { name: 'Add Consent checkbox', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await suggestions.click()
  await browserExpect(dialog.getByRole('status')).toHaveText('No suggestions for this draft.')

  const publicationCheck = await remote.checkDraft(AbortSignal.timeout(10_000))
  if (!publicationCheck.success) expect.unreachable('Expected the publication checks to run')
  expect(publicationCheck.data.issues.some(issue => issue.code.startsWith('core-lints.'))).toBe(false)
  await disable()
  await page.reload()
  await browserExpect(canvas).toBeVisible()
  await browserExpect(suggestions).toHaveCount(0)
  expect(loads).toBeGreaterThan(0)
  expect(modelRequests).toEqual([])
}

async function checkRuleAssistant(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await canvas.getByRole('button', { name: 'Select Short text', exact: true }).click()
  await page.getByRole('tab', { name: 'Logic', exact: true }).click()
  const original = await savedEditorDraft(remote)
  const field = Object.values(original.schema.nodes).find(node => node.kind === 'field')
  if (!field) expect.unreachable('Expected the field used by the rule assistant')
  const calls: unknown[] = []
  await page.route(/\/api\/v1\/forms\/[^/]+\/ai\/rule$/u, async route => {
    const request: unknown = route.request().postDataJSON()
    calls.push(request)
    const rev = v.object({ rev: v.number() }).parse(request).rev
    await route.fulfill({ json: { rev, expression: 'false', explanation: 'Always false.' } })
  })
  await page.getByRole('button', { name: 'Describe with AI', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Describe a rule', exact: true })
  const instruction = dialog.getByRole('textbox', { name: 'Describe the condition', exact: true })
  const generate = dialog.getByRole('button', { name: 'Propose rule', exact: true })
  const apply = dialog.getByRole('button', { name: 'Apply rule', exact: true })
  const request = { rev: Number(original.rev), nodeId: field.id, setting: 'visible', instruction: 'Hide the field.' }
  await instruction.fill(request.instruction)
  await generate.click()
  await browserExpect(dialog.getByText('Always false.', { exact: true })).toBeVisible()
  expect(calls).toEqual([request])
  expect((await savedEditorDraft(remote)).rev).toBe(original.rev)
  const renamed = await remote.submit({ txId: newId('tx'), baseRev: Number(original.rev), source: 'user', ops: [
    { opId: newId('op'), op: { kind: 'node.set', nodeId: field.id, path: ['label', 'en'], value: 'Notes' } },
  ] }, AbortSignal.timeout(10_000))
  expect(renamed).toMatchObject({ success: true, data: { rejected: [] } })
  await browserExpect(apply).toBeDisabled()
  await browserExpect(dialog.getByRole('alert')).toHaveText('The draft changed. Request a new rule to continue.')
  await dialog.getByRole('button', { name: 'Edit description', exact: true }).click()
  await browserExpect(instruction).toHaveValue(request.instruction)
  await generate.click()
  await browserExpect(apply).toBeEnabled()
  expect(calls).toEqual([request, { ...request, rev: Number(original.rev + 1n) }])
  await apply.click()
  await browserExpect(dialog).toHaveCount(0)
  await browserExpect(saved).toBeVisible()
  const applied = await savedEditorDraft(remote)
  expect(applied.rev).toBe(original.rev + 2n)
  expect(applied.schema.nodes[field.id]?.logic?.visible).toBe('false')
  await pressHistoryButton(page, 'Undo')
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.logic?.visible).toBeUndefined()
  return Number(applied.rev)
}

async function checkAiFormReview(page: Page, remote: ReturnType<typeof createHttpBuilderTransport>) {
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  const label = page.getByRole('textbox', { name: 'Field label', exact: true })
  await label.fill('Contact')
  await label.press('Enter')
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).map(node => node.label?.en)).toContain('Contact')
  const original = await savedEditorDraft(remote)
  const field = Object.values(original.schema.nodes).find(node => node.label?.en === 'Contact') ?? expect.unreachable('Expected the review field')
  const requested: number[] = []
  const firstText = 'Contact person'
  const nextText = 'Primary contact person'
  await page.route(/\/api\/v1\/forms\/[^/]+\/ai\/lint$/u, async route => {
    const input = v.strictObject({ rev: v.number(), locale: v.string() }).parse(route.request().postDataJSON())
    expect(input.locale).toBe('en')
    requested.push(input.rev)
    await route.fulfill({ json: { rev: input.rev, suggestions: [
      { id: 'review-1', nodeId: field.id, category: 'clarity', severity: 'info', message: 'Clarify whose contact details are needed.',
        ops: [{ kind: 'node.set', nodeId: field.id, path: ['label', 'en'], value: requested.length === 1 ? firstText : nextText }] },
      { id: 'review-2', category: 'privacy', severity: 'warning', message: 'Review the personal data notice.' },
    ] } })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  const trigger = page.getByRole('button', { name: 'Suggestions', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Suggestions', exact: true })
  await browserExpect(dialog.getByRole('button', { name: 'Review with AI', exact: true })).toBeEnabled()
  expect(requested).toEqual([])
  await dialog.getByRole('button', { name: 'Review with AI', exact: true }).click()
  const review = dialog.getByRole('list', { name: 'AI suggestions' })
  await browserExpect(review.getByText('Review the personal data notice.', { exact: true })).toBeVisible()
  expect(await dialog.getByRole('button', { name: 'Compare text', exact: true }).count()).toBe(1)
  await dialog.getByRole('button', { name: 'Compare text', exact: true }).press('Enter')
  await browserExpect(review.getByText(firstText, { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(original.rev)
  expect(await page.locator('html').evaluate(node => node.scrollWidth)).toBe(390)

  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(original.rev), source: 'user', ops: [
    { opId: newId('op'), op: { kind: 'node.set', nodeId: field.id, path: ['label', 'en'], value: 'Contact details' } },
  ] }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  const apply = dialog.getByRole('button', { name: 'Apply suggestion', exact: true })
  await browserExpect(dialog.getByRole('alert')).toHaveText('The draft has changed. Review it again to apply a suggestion.')
  await browserExpect(apply).toBeDisabled()
  await dialog.getByRole('button', { name: 'Review current draft', exact: true }).click()
  await dialog.getByRole('button', { name: 'Compare text', exact: true }).press('Enter')
  await browserExpect(review.getByText(nextText, { exact: true })).toBeVisible()
  await apply.press('Enter')
  await browserExpect(dialog.getByText('Suggestion applied.', { exact: true })).toBeVisible()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.label?.en).toBe(nextText)
  expect(requested).toEqual([Number(original.rev), Number(original.rev + 1n)])
  await page.keyboard.press('Escape')
  await browserExpect(trigger).toBeFocused()
  await pressHistoryButton(page, 'Undo')
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.label?.en).toBe('Contact details')
}

async function checkAiTranslation(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  for (const [index, title] of ['Short text', 'Long text'].entries()) {
    await page.getByRole('button', { name: `Add ${title}`, exact: true }).press('Enter')
    await expect.poll(async () => Object.keys((await savedEditorDraft(remote)).schema.nodes).length).toBe(index + 1)
  }
  await page.getByRole('button', { name: 'Form settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Form settings', exact: true })
  await settings.getByRole('tab', { name: 'Form languages', exact: true }).click()
  await settings.getByRole('combobox', { name: 'Language to add' }).press('Enter')
  await page.getByRole('option', { name: 'Türkçe', exact: true }).press('Enter')
  await settings.getByRole('button', { name: 'Add language', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.settings.locales).toContain('tr')
  await settings.getByRole('tab', { name: 'Translations', exact: true }).click()
  await settings.getByRole('button', { name: 'Translate with AI', exact: true }).click()
  const original = await savedEditorDraft(remote)
  const fields = Object.values(original.schema.nodes).sort((left, right) => left.id.localeCompare(right.id))
  const first = fields[0] ?? expect.unreachable('Expected the first translation field')
  const second = fields[1] ?? expect.unreachable('Expected the second translation field')
  const ids = fields.map(field => JSON.stringify(['nodes', field.id, 'label']))
  const requests: number[] = []
  await page.route(/\/api\/v1\/forms\/[^/]+\/ai\/translate$/u, async route => {
    const input = v.strictObject({ rev: v.number(), sourceIds: v.array(v.string()), targetLocales: v.array(v.string()) })
      .parse(route.request().postDataJSON())
    expect(input.sourceIds).toEqual(ids)
    expect(input.targetLocales).toEqual(['tr'])
    requests.push(input.rev)
    await route.fulfill({ json: { rev: input.rev, rows: input.sourceIds.map((id, index) => ({
      id, locale: 'tr', text: index === 0 ? 'İlk alan' : 'İkinci alan',
    })) } })
  })

  const propose = settings.getByRole('button', { name: 'Translate 2 texts', exact: true })
  await propose.click()
  const review = settings.getByRole('region', { name: 'Review translations', exact: true })
  const firstText = review.getByRole('textbox', { name: 'Translation 1 in Türkçe', exact: true })
  const apply = settings.getByRole('button', { name: 'Apply selected translations', exact: true })
  await browserExpect(firstText).toHaveValue('İlk alan')
  expect((await savedEditorDraft(remote)).rev).toBe(original.rev)
  await firstText.fill('İlk alan {{ unknown }}')
  await browserExpect(apply).toBeDisabled()
  await firstText.fill('İlk alan')
  await browserExpect(apply).toBeEnabled()
  const firstSource = review.getByText(first.label?.en ?? expect.unreachable('Expected a source label'), { exact: true })
  const desktop = await firstText.boundingBox() ?? expect.unreachable('Expected a desktop translation control')
  const sourceDesktop = await firstSource.boundingBox() ?? expect.unreachable('Expected a desktop source')
  expect(desktop.x).toBeGreaterThan(sourceDesktop.x + sourceDesktop.width)
  await page.setViewportSize({ width: 390, height: 844 })
  const mobile = await firstText.boundingBox() ?? expect.unreachable('Expected a phone translation control')
  const sourceMobile = await firstSource.boundingBox() ?? expect.unreachable('Expected a phone source')
  expect(mobile.width).toBeLessThan(390)
  expect(mobile.y).toBeGreaterThan(sourceMobile.y + sourceMobile.height)
  expect(await page.locator('html').evaluate(node => node.scrollWidth)).toBe(390)
  await page.setViewportSize({ width: 1440, height: 900 })

  const changed = await remote.submit({ txId: newId('tx'), baseRev: Number(original.rev), source: 'user', ops: [
    { opId: newId('op'), op: { kind: 'node.set', nodeId: first.id, path: ['label', 'en'], value: 'New label' } },
  ] }, AbortSignal.timeout(10_000))
  expect(changed).toMatchObject({ success: true, data: { rejected: [] } })
  await browserExpect(settings.getByRole('alert')).toHaveText('The draft changed. Request new translations.')
  await browserExpect(apply).toBeDisabled()
  await settings.getByRole('button', { name: 'Change translation options', exact: true }).click()
  await propose.click()
  await browserExpect(apply).toBeEnabled()
  await review.getByRole('checkbox', { name: 'Keep translation 2 in Türkçe', exact: true }).uncheck()
  await firstText.fill('Onaylanan çeviri')
  await apply.click()
  await browserExpect(review).toHaveCount(0)
  expect(requests).toEqual([Number(original.rev), Number(original.rev + 1n)])
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(original.rev + 2n)
  const applied = await savedEditorDraft(remote)
  expect(applied.rev).toBe(original.rev + 2n)
  expect(applied.schema.nodes[first.id]?.label).toEqual({ en: 'New label', tr: 'Onaylanan çeviri' })
  expect(applied.schema.nodes[second.id]?.label?.tr).toBeUndefined()
  await page.keyboard.press('Escape')
  await browserExpect(saved).toBeVisible()
  await pressHistoryButton(page, 'Undo')
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[first.id]?.label?.tr).toBeUndefined()
  return Number(applied.rev)
}

async function checkLogicGraph(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  const fieldLabel = page.getByRole('textbox', { name: 'Field label', exact: true })
  await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
  await fieldLabel.fill('Order amount')
  await fieldLabel.press('Enter')
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).map(node => node.label?.en)).toContain('Order amount')
  await page.getByRole('button', { name: 'Add page', exact: true }).press('Enter')
  await browserExpect(canvas.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
  await browserExpect(fieldLabel).toHaveValue('Number')
  await fieldLabel.fill('Discount amount')
  await fieldLabel.press('Enter')
  await browserExpect(saved).toBeVisible()
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).map(node => node.label?.en)).toContain('Discount amount')
  const initial = await savedEditorDraft(remote)
  const [first, second] = initial.schema.pages
  if (!first || !second) expect.unreachable('Expected the graph fixture pages')
  const amount = Object.values(initial.schema.nodes).find(node => node.label?.en === 'Order amount')
  const discount = Object.values(initial.schema.nodes).find(node => node.label?.en === 'Discount amount')
  if (amount?.kind !== 'field' || discount?.kind !== 'field') expect.unreachable('Expected the graph fixture fields')
  const visibility = `${amount.key} > 10`
  const branch = `${amount.key} > 20`
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(initial.rev), source: 'user', ops: [
    { opId: newId('op'), op: { kind: 'node.set', nodeId: discount.id, path: ['logic', 'visible'], value: visibility } },
    { opId: newId('op'), op: { kind: 'page.set', pageId: first.id, path: ['next'], value: [{ when: branch, goto: second.id }] } },
  ] }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rev: Number(initial.rev + 2n), rejected: [] } })
  await page.reload()
  const graphTab = page.getByRole('tab', { name: 'Logic graph', exact: true })
  const graph = page.getByRole('tabpanel', { name: 'Logic graph', exact: true })
  const board = graph.getByRole('region', { name: 'Graph canvas', exact: true })
  await graphTab.press('Enter')
  await browserExpect(board.locator('[data-transition]')).toHaveCount(1)
  await browserExpect(board.locator('[data-transition] text')).toContainText('> 20')
  const output = graph.locator('output')
  await browserExpect(output).toHaveText('100%')
  await graph.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await browserExpect(output).toHaveText('115%')
  await board.getByRole('button', { name: 'Page 2', exact: true }).click()
  await browserExpect(page.getByRole('tab', { name: 'Design', exact: true })).toHaveAttribute('aria-selected', 'true')
  await browserExpect(canvas.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page')
  await graphTab.click()
  await page.setViewportSize({ width: 390, height: 844 })
  const bounds = await board.boundingBox() ?? expect.unreachable('Expected the graph viewport')
  const point = { x: bounds.x + bounds.width - 22, y: bounds.y + bounds.height - 30 }
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  await page.mouse.move(point.x - 110, point.y, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => board.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  await graph.getByRole('button', { name: 'Fit to view', exact: true }).click()
  await browserExpect(output).not.toHaveText('100%')
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  const discountNode = board.getByRole('button', { name: 'Discount amount', exact: true })
  await discountNode.focus()
  await browserExpect(graph.getByRole('region', { name: 'Connections for Discount amount', exact: true })).toContainText(visibility)
  await discountNode.press('Enter')
  const card = canvas.getByRole('button', { name: 'Select Discount amount', exact: true })
  await browserExpect(card).toHaveAttribute('aria-pressed', 'true')
  await browserExpect(card).toBeFocused()
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev + 2n)

  await page.setViewportSize({ width: 1440, height: 900 })
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(initial.rev + 2n), source: 'user', ops: [
    { opId: newId('op'), op: { kind: 'node.set', nodeId: discount.id, path: ['logic', 'value'], value: amount.key } },
    { opId: newId('op'), op: { kind: 'node.set', nodeId: amount.id, path: ['logic', 'value'], value: discount.key } },
  ] }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rev: Number(initial.rev + 4n), rejected: [] } })
  await graphTab.click()
  await browserExpect(graph.getByRole('status').filter({ hasText: 'Circular dependency' })).toBeVisible()
  expect(await board.locator('[data-cycle]').count()).toBeGreaterThanOrEqual(2)
  await board.getByRole('button', { name: 'Order amount', exact: true }).focus()
  await browserExpect(graph.getByRole('region', { name: 'Connections for Order amount', exact: true })
    .getByText('Circular dependency', { exact: true }).first()).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev + 4n)
}

async function checkInspectorCoverage(page: Page, canvas: Locator, saved: Locator, formId: string,
  remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  const metadata = await page.request.get(new URL(`/api/v1/forms/${formId}`, page.url()).href)
  expect(metadata.status()).toBe(200)
  const { workspaceId } = v.object({ workspaceId: v.string() }).parse(await metadata.json())
  const response = await page.request.get(new URL(`/api/v1/registry?workspaceId=${encodeURIComponent(workspaceId)}`, page.url()).href)
  expect(response.status()).toBe(200)
  const { fields } = v.object({ fields: v.array(v.object({
    id: v.string(), version: v.number(), kind: v.string(), label: textSchema,
    defaultProps: v.record(v.unknown()), propsSchema: v.record(v.unknown()),
  })) }).parse(await response.json())
  const core = fields.filter(field => field.id.startsWith('core-fields/') || field.id.startsWith('core-display/'))
  expect(core.length).toBeGreaterThanOrEqual(33)
  for (const field of core) {
    const parsed = parseBuilderField(field)
    expect(parsed, field.id).toBeTruthy()
    const keys = Object.keys(v.record(v.unknown()).safeParse(field.propsSchema.properties).data ?? {}).toSorted()
    const properties = parsed?.properties ?? []
    const sourcePicker = keys.includes('optionsSource') && properties.some(property => property.kind === 'choices')
    const covered = [...properties.map(property => property.name), ...(sourcePicker ? ['optionsSource'] : [])]
    expect(covered.toSorted(), field.id).toEqual(keys)
  }

  await page.getByRole('button', { name: 'Add Scale', exact: true }).press('Enter')
  const options = page.getByRole('tab', { name: 'Field options', exact: true })
  const apply = page.getByRole('button', { name: 'Apply options', exact: true })
  await options.click()
  const low = page.getByRole('textbox', { name: 'Low end label', exact: true })
  const high = page.getByRole('textbox', { name: 'High end label', exact: true })
  await low.fill('Unlikely')
  await high.fill('Very likely')
  await apply.click()
  await browserExpect(saved).toBeVisible()
  const scale = Object.values((await savedEditorDraft(remote)).schema.nodes).find(node => node.type === 'core-fields/scale')
    ?? expect.unreachable('Expected the Scale field')
  expect(scale.props).toMatchObject({ minLabel: { en: 'Unlikely' }, maxLabel: { en: 'Very likely' } })
  await page.getByRole('button', { name: 'Form settings', exact: true }).click()
  const languages = page.getByRole('dialog', { name: 'Form settings', exact: true })
  await languages.getByRole('tab', { name: 'Form languages', exact: true }).click()
  await languages.getByRole('combobox', { name: 'Language to add' }).press('Enter')
  await page.getByRole('option', { name: 'Türkçe', exact: true }).press('Enter')
  await languages.getByRole('button', { name: 'Add language', exact: true }).click()
  await languages.getByRole('tab', { name: 'Translations', exact: true }).press('Enter')
  await languages.getByRole('button', { name: /Scale Low end label/u }).press('Enter')
  await browserExpect(languages.getByRole('textbox', { name: 'English', exact: true })).toHaveValue('Unlikely')
  const translated = languages.getByRole('textbox', { name: 'Türkçe', exact: true })
  await translated.fill('Düşük olasılık')
  await languages.getByRole('button', { name: 'Save translation', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[scale.id]?.props.minLabel)
    .toEqual({ en: 'Unlikely', tr: 'Düşük olasılık' })
  await page.keyboard.press('Escape')
  await browserExpect(languages).toHaveCount(0)
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  await browserExpect(preview.getByText('Unlikely', { exact: true })).toBeVisible()
  await browserExpect(preview.getByText('Very likely', { exact: true })).toBeVisible()
  await preview.getByRole('combobox', { name: 'Form language', exact: true }).press('Enter')
  await page.getByRole('option', { name: 'Türkçe', exact: true }).press('Enter')
  await browserExpect(preview.getByText('Düşük olasılık', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await canvas.getByRole('button', { name: 'Select Scale', exact: true }).click()
  await options.click()
  await low.clear()
  await browserExpect(low).toHaveValue('')
  await apply.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[scale.id]?.props.minLabel).toEqual({ tr: 'Düşük olasılık' })

  await page.getByRole('button', { name: 'Add Drawing', exact: true }).press('Enter')
  await options.click()
  await browserExpect(saved).toBeVisible()
  const before = await savedEditorDraft(remote)
  const drawing = Object.values(before.schema.nodes).find(node => node.type === 'core-fields/drawing') ?? expect.unreachable()
  const background = page.getByRole('group', { name: 'Background image', exact: true })
  await browserExpect(background.getByRole('textbox')).toHaveCount(0)
  await background.getByRole('button', { name: 'Choose image', exact: true }).press('Enter')
  const file = await uploadEditorImage(page, 'floor-plan.png')
  await apply.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[drawing.id]?.props.background).toEqual(file)
  await browserExpect(background.getByRole('img', { name: 'floor-plan.png' })).toHaveAttribute('data-preview-width', '3')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Field settings', exact: true }).tap()
  const sidebar = page.getByRole('dialog', { name: 'Field settings', exact: true })
  await sidebar.getByRole('tab', { name: 'Field options', exact: true }).tap()
  await sidebar.getByRole('button', { name: 'Change image', exact: true }).tap()
  const mediaDialog = page.getByRole('dialog', { name: 'Image library', exact: true })
  await browserExpect(mediaDialog.getByRole('button', { name: 'floor-plan.png', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const bounds = await mediaDialog.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  await mediaDialog.getByRole('button', { name: 'Use image', exact: true }).tap()
  await browserExpect(mediaDialog).toHaveCount(0)
  await sidebar.getByRole('button', { name: 'Remove image', exact: true }).tap()
  await sidebar.getByRole('button', { name: 'Apply options', exact: true }).tap()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[drawing.id]?.props.background).toBeUndefined()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[drawing.id]?.props.background).toEqual(file)
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { valid: true } })
}

async function uploadEditorImage(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: 'Image library', exact: true })
  await browserExpect(dialog).toBeVisible()
  const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
  const posted = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/media'))
  await dialog.locator('input[type="file"]').setInputFiles({ name, mimeType: 'image/png', buffer: fixture })
  const answer = await posted
  expect(answer.status()).toBe(201)
  const { file } = v.object({ file: v.strictObject({ fileId: v.string(), name: v.string(), mime: v.string(), size: v.number() }) }).parse(await answer.json())
  expect(file).toMatchObject({ name, mime: 'image/png', size: fixture.length })
  await browserExpect(dialog.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true')
  await browserExpect(dialog.getByRole('img', { name: 'Selected image preview' })).toHaveAttribute('data-preview-width', '3')
  await dialog.getByRole('button', { name: 'Use image', exact: true }).press('Enter')
  await browserExpect(dialog).toHaveCount(0)
  return file
}

async function checkDigitization(page: Page, database: DatabasePool, tenantId: string, source: 'pdf' | 'images' | 'docx') {
  const scan = source === 'images'
  const word = source === 'docx'
  const total = word ? 1 : 2
  const seen = word ? 0 : 1
  const size = () => database.query('SELECT id FROM core.forms WHERE tenant_id = $1 ORDER BY id', [tenantId])
  const originals = await size()
  const id = newId('aij')
  const pageId = newId('pg')
  const nodeId = newId('nd')
  const blank = emptySchema('en')
  const node = { id: nodeId, kind: 'field', type: 'core-fields/text', typeVersion: 1, key: 'name',
    label: { en: 'Applicant name' }, props: {}, layout: { span: 12 } }
  const preview = { ...blank, pages: [{ id: pageId, children: [nodeId] }], nodes: { [nodeId]: node } }
  const proposal = { type: 'proposal', base: { pageId, locale: 'en', mode: 'single' }, preview,
    transaction: { txId: newId('tx'), source: 'ai', baseRev: 0, label: 'Scanned application',
      ops: [{ opId: newId('op'), op: { kind: 'node.insert', node, index: 0, parent: { page: pageId }, descendants: [] } }] } }
  const running = { id, status: 'running', revision: 3, processedPages: seen, totalPages: total, failureCode: null }
  const ready = { ...running, status: 'ready', revision: 5, processedPages: total }
  let resumed = false
  let watchCalls = 0
  let jobCalls = 0
  const jobBody = v.strictObject({ fileId: v.string().exactOptional(), imageIds: v.array(v.string()).exactOptional(), docxId: v.string().exactOptional(), workspaceId: v.string(), locale: v.string() })
  const createdJobs: v.infer<typeof jobBody>[] = []
  await page.route('**/api/v1/ai/digitize', async route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().headers()['x-wf-tenant']).toBe(tenantId)
    expect(route.request().headers()['idempotency-key']).toBeTruthy()
    createdJobs.push(jobBody.parse(route.request().postDataJSON()))
    jobCalls++
    await route.fulfill({ status: 202, json: { id, status: 'queued' } })
  })
  await page.route(`**/api/v1/ai/digitize/${id}/events`, async route => {
    expect(route.request().headers().accept).toBe('text/event-stream')
    watchCalls++
    const update = resumed ? ready : running
    await route.fulfill({ contentType: 'text/event-stream; charset=utf-8', body: 'event: progress\ndata: ' + JSON.stringify(update) + '\n\n' })
  })
  await page.route(`**/api/v1/ai/digitize/${id}`, async route => {
    await route.fulfill({ json: { ...ready, result: { extraction: {}, proposal } } })
  })
  await page.setViewportSize({ width: 390, height: 900 })
  const trigger = page.getByRole('button', { name: 'New form', exact: true })
  const dialog = page.getByRole('dialog', { name: 'New form', exact: true })
  const openDigitization = async () => {
    await trigger.click()
    await dialog.getByRole('radio', { name: 'From a document', exact: true }).press('Space')
    await browserExpect(dialog.getByText('One PDF (20 MB), one Word document (8 MB), or up to 10 PNG, JPEG or WebP pages (8 MB each).')).toBeVisible()
  }
  await openDigitization()
  const create = dialog.getByRole('button', { name: 'Create draft', exact: true })
  const file = dialog.getByLabel('Choose or drop files', { exact: true })
  await browserExpect(create).toBeDisabled()
  await browserExpect(dialog.getByRole('textbox', { name: /Form name/u })).not.toBeVisible()
  await file.setInputFiles({ name: 'not-a-pdf.txt', mimeType: 'text/plain', buffer: Buffer.from('not a PDF') })
  await browserExpect(dialog.getByRole('alert')).toContainText('Choose a PDF')
  const privateFile = v.object({ fileId: v.string(), name: v.string() })
  const files: v.infer<typeof privateFile>[] = []
  if (scan) {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
    const makeFile = (name: string) => ({ name, mimeType: 'image/png', buffer: png })
    await file.setInputFiles(Array.from({ length: 11 }, (_, i) => makeFile(`page-${i}.png`)))
    await browserExpect(dialog.getByRole('alert')).toContainText('up to 10 images')
    await file.setInputFiles([makeFile('Cover.png'), makeFile('Details.png'), makeFile('Unused.png')])
    const order = dialog.getByRole('list', { name: 'Page order' })
    await order.getByRole('button', { name: 'Remove Unused.png' }).tap()
    await order.getByRole('button', { name: 'Move Details.png up' }).press('Enter')
    await browserExpect(order.getByRole('listitem').nth(0)).toContainText('Details.png')
    await browserExpect(order.getByRole('listitem').nth(1)).toContainText('Cover.png')
    await browserExpect(order.getByRole('listitem')).toHaveCount(2)
    expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
    const uploaded = (response: BrowserResponse, name: string) => {
      if (response.request().method() !== 'POST' || !response.url().endsWith('/ai/digitize/images')) return false
      return response.request().headers()['x-wf-filename'] === name
    }
    const detail = page.waitForResponse(response => uploaded(response, 'Details.png'))
    const cover = page.waitForResponse(response => uploaded(response, 'Cover.png'))
    await dialog.getByRole('button', { name: 'Read document', exact: true }).press('Enter')
    for (const response of await Promise.all([detail, cover])) {
      expect(response.status()).toBe(201)
      files.push(privateFile.parse(await response.json()))
    }
  } else {
    const endpoint = word ? '/ai/digitize/docx' : '/ai/digitize/sources'
    const uploaded = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(endpoint))
    const document = word ? { name: 'Blank application.docx', mimeType: digitizeDocxMime, buffer: digitizeDocxFixture }
      : { name: 'Blank application.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nBlank application\n%%EOF\n') }
    await file.setInputFiles(document)
    await dialog.getByRole('button', { name: 'Read document', exact: true }).press('Enter')
    const response = await uploaded
    expect(response.status()).toBe(201)
    files.push(privateFile.parse(await response.json()))
  }
  const [firstFile] = files
  if (!firstFile) return expect.unreachable('Expected an uploaded digitization source')
  await browserExpect(dialog.getByRole('progressbar', { name: 'Analysis progress' })).toHaveAttribute('value', String(seen))
  expect(createdJobs).toMatchObject([scan ? { imageIds: files.map(({ fileId }) => fileId), locale: 'en' } : { ...(word ? { docxId: firstFile.fileId } : { fileId: firstFile.fileId }), locale: 'en' }])
  await browserExpect(create).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await browserExpect(dialog).not.toBeVisible()
  await openDigitization()
  resumed = true
  await dialog.getByRole('button', { name: 'Resume review', exact: true }).click()
  await browserExpect(dialog.getByRole('article', { name: 'Form preview', exact: true }).getByText('Applicant name', { exact: true })).toBeVisible()
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  const workspaceId = createdJobs[0]?.workspaceId ?? expect.unreachable()
  await database.query(`
    INSERT INTO core.ai_digitize_jobs
      (id, tenant_id, workspace_id, file_id, requested_by, requested_by_kind, locale, mode, status,
       processed_pages, total_pages, result, created_at, completed_at, source_kind)
    SELECT $1,$2,$3,$4,m.user_id,'user','en','single','ready',$7,$7,$5::jsonb,clock_timestamp(),clock_timestamp(),$6
    FROM core.memberships m WHERE m.tenant_id = $2 AND m.status = 'active'
  `, [id, tenantId, workspaceId, firstFile.fileId, { extraction: {}, proposal }, source, total])
  if (scan) await database.query(`INSERT INTO core.ai_digitize_image_pages (tenant_id, job_id, file_id, position)
    SELECT $1, $2, file_id, position FROM unnest($3::text[]) WITH ORDINALITY AS pages(file_id, position)`, [tenantId, id, files.map(({ fileId }) => fileId)])
  await browserExpect(dialog.getByRole('textbox', { name: /Form name/u })).toHaveValue('Scanned application')
  await browserExpect(create).toBeEnabled()
  expect(await size()).toEqual(originals)
  expect(jobCalls).toBe(1)
  expect(watchCalls).toBeGreaterThanOrEqual(2)
  await create.click()
  await browserExpect(page).toHaveURL(/\/admin\/forms\/frm_[^/]+\/builder$/u)
  await browserExpect(page.getByRole('region', { name: 'Form canvas', exact: true })
    .getByRole('button', { name: 'Select Applicant name', exact: true })).toBeVisible()
  expect(await size()).toHaveLength(originals.length + 1)
}

async function checkAiGeneration(page: Page, database: DatabasePool, tenantId: string) {
  const size = () => database.query('SELECT id FROM core.forms WHERE tenant_id = $1 ORDER BY id', [tenantId])
  const originals = await size()
  const request = v.object({ prompt: v.string(), workspaceId: v.string(), locale: v.string(), mode: v.string() })
  const providerCalls: v.infer<typeof request>[] = []
  let releaseFirst = () => {}
  const first = new Promise<void>(resolve => { releaseFirst = resolve })
  await page.route('**/api/v1/ai/builder/generate', async route => {
    const input = request.parse(route.request().postDataJSON())
    expect(route.request().headers()['x-wf-tenant']).toBe(tenantId)
    providerCalls.push(input)
    if (providerCalls.length === 1) {
      await first
      await route.abort().catch(() => {})
      return
    }
    const pageId = newId('pg')
    const nodeId = newId('nd')
    const blank = emptySchema('tr')
    const node = { id: nodeId, kind: 'field', type: 'core-fields/text', typeVersion: 1, key: 'name',
      label: { tr: 'Ad soyad' }, props: {}, layout: { span: 12 } }
    const preview = { ...blank, settings: { ...blank.settings, mode: 'wizard' },
      pages: [{ id: pageId, children: [nodeId] }], nodes: { [nodeId]: node } }
    const proposal = { type: 'proposal', base: { pageId, locale: 'tr', mode: 'wizard' }, preview,
      transaction: { txId: newId('tx'), source: 'ai', baseRev: 0, label: 'İletişim formu',
        ops: [{ opId: newId('op'), op: { kind: 'node.insert', node, index: 0, parent: { page: pageId }, descendants: [] } }] } }
    const events = [{ type: 'attempt', number: 1 }, ...(providerCalls.length === 2
      ? [{ type: 'error', code: 'ai.provider_unavailable' }]
      : [proposal, { type: 'done' }])]
    await route.fulfill({ contentType: 'text/event-stream; charset=utf-8',
      body: events.map(event => ['event: ' + event.type, 'data: ' + JSON.stringify(event), '', ''].join('\n')).join('') })
  })

  await page.setViewportSize({ width: 390, height: 900 })
  await page.getByRole('button', { name: 'New form', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New form', exact: true })
  await dialog.getByRole('radio', { name: 'With AI', exact: true }).click()
  const prompt = dialog.getByRole('textbox', { name: 'What should this form collect?', exact: true })
  const generate = dialog.getByRole('button', { name: 'Prepare proposal', exact: true })
  const create = dialog.getByRole('button', { name: 'Create draft', exact: true })
  await browserExpect(create).toBeDisabled()
  await prompt.fill('Collect contact details')
  const language = dialog.getByRole('combobox', { name: 'Form language', exact: true })
  const layouts = dialog.getByRole('radiogroup', { name: 'Form layout', exact: true })
  const singlePage = layouts.getByRole('radio', { name: 'Single page', exact: true })
  const stepByStep = layouts.getByRole('radio', { name: 'Step by step', exact: true })
  await browserExpect(singlePage).toBeVisible({ timeout: 5_000 })
  await browserExpect(singlePage).toBeChecked()
  await browserExpect(stepByStep).toBeVisible()
  await language.press('Enter')
  await page.getByRole('option', { name: 'Türkçe', exact: true }).click()
  await browserExpect(language).toBeFocused()
  await page.keyboard.press('Tab')
  await browserExpect(singlePage).toBeFocused()
  await page.keyboard.down('ArrowRight')
  try {
    await browserExpect(stepByStep).toBeFocused()
    await browserExpect(stepByStep).toBeChecked()
  } finally { await page.keyboard.up('ArrowRight') }
  try {
    await generate.click()
    await expect.poll(() => providerCalls.length).toBe(1)
    await dialog.getByRole('button', { name: 'Stop generation', exact: true }).click()
  } finally { releaseFirst() }
  await browserExpect(generate).toBeEnabled()
  await browserExpect(create).toBeDisabled()
  await generate.click()
  await browserExpect(dialog.getByRole('alert')).toContainText('Choose an AI provider')
  await browserExpect(create).toBeDisabled()
  await generate.click()
  const preview = dialog.getByRole('article', { name: 'Form preview', exact: true })
  await browserExpect(preview.getByText('Ad soyad', { exact: true })).toBeVisible()
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  await browserExpect(create).toBeEnabled()
  expect(await size()).toEqual(originals)

  await prompt.fill('Collect the contact name')
  await browserExpect(create).toBeDisabled()
  await browserExpect(preview).toHaveCount(0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await generate.click()
  await browserExpect(preview.getByText('Ad soyad', { exact: true })).toBeVisible()
  expect(providerCalls.map(({ locale, mode }) => ({ locale, mode }))).toEqual(Array(4).fill({ locale: 'tr', mode: 'wizard' }))
  expect(providerCalls.at(-1)?.prompt).toBe('Collect the contact name')
  expect(await size()).toEqual(originals)
  await dialog.getByLabel('Form name').fill('Contact intake')
  await create.click()
  await browserExpect(page).toHaveURL(/\/admin\/forms\/frm_[^/]+\/builder$/u)
  const canvas = page.getByRole('region', { name: 'Form canvas', exact: true })
  await browserExpect(canvas.getByRole('button', { name: 'Select Ad soyad', exact: true })).toBeVisible()
  await browserExpect(page.getByText('Draft saved', { exact: true })).toBeVisible()
  expect(await size()).toHaveLength(originals.length + 1)
  expect(await database.query(`
    SELECT f.title, f.draft_rev::text AS rev, o.source
    FROM core.forms f JOIN core.form_ops o ON o.tenant_id = f.tenant_id AND o.form_id = f.id
    WHERE f.tenant_id = $1 AND f.title = 'Contact intake'
  `, [tenantId])).toEqual([{ title: 'Contact intake', rev: '1', source: 'ai' }])
}

async function checkAiCommand(page: Page, canvas: Locator, remote: ReturnType<typeof createHttpBuilderTransport>,
  formId: string, tenantId: string, revokeAi: () => Promise<unknown>) {
  await browserExpect(canvas).toBeVisible()
  const blank = await savedEditorDraft(remote)
  const formPage = blank.schema.pages[0] ?? expect.unreachable('Expected the editor page')
  const field = (key: string, label: string): FieldNode => ({
    id: newId('nd'), kind: 'field', type: 'core-fields/text', typeVersion: 1, key, label: { en: label },
    props: {}, layout: { span: 12 },
  })
  const contact = field('contact', 'Contact')
  const temporary = field('temporary', 'Temporary contact')
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(blank.rev), source: 'user',
    ops: [contact, temporary].map((node, index) => ({ opId: newId('op'),
      op: { kind: 'node.insert', node, index, parent: { page: formPage.id }, descendants: [] } })),
  }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  const original = await savedEditorDraft(remote)
  const requests: unknown[] = []
  let releaseFirst = () => {}
  const first = new Promise<void>(resolve => { releaseFirst = resolve })
  await page.route('**/api/v1/forms/*/ai/edit', async route => {
    const request = route.request()
    expect(new URL(request.url()).pathname).toBe(`/api/v1/forms/${formId}/ai/edit`)
    expect(request.headers()).toMatchObject({ 'x-wf-tenant': tenantId, accept: 'text/event-stream' })
    requests.push(request.postDataJSON())
    if (requests.length === 1) {
      await first
      await route.abort().catch(() => {})
      return
    }
    const replacements = [{ ...contact, label: { en: 'Contact details' } },
      { ...temporary, label: { en: 'Backup contact' } }]
    const preview = { ...original.schema, nodes: { ...original.schema.nodes,
      ...Object.fromEntries(replacements.map(node => [node.id, node])) } }
    const proposal = { type: 'proposal', original: original.schema, preview,
      transaction: { txId: newId('tx'), source: 'ai', baseRev: Number(original.rev), label: 'Clarify the contact labels',
        ops: replacements.map(node => ({ opId: newId('op'),
          op: { kind: 'node.set', nodeId: node.id, path: ['label', 'en'], value: node.label.en } })) } }
    const events = [{ type: 'attempt', number: 1 }, ...(requests.length === 2
      ? [{ type: 'error', code: 'ai.provider_unavailable' }]
      : [proposal, { type: 'done' }])]
    await route.fulfill({ contentType: 'text/event-stream; charset=utf-8',
      body: events.map(event => ['event: ' + event.type, 'data: ' + JSON.stringify(event), '', ''].join('\n')).join('') })
  })

  const select = canvas.getByRole('button', { name: 'Select Contact', exact: true })
  await select.click()
  await select.press('Control+k')
  const trigger = page.getByRole('button', { name: 'Edit with AI', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Edit with AI', exact: true })
  const prompt = dialog.getByRole('textbox', { name: 'What would you like to change?' })
  const prepare = dialog.getByRole('button', { name: 'Prepare proposal', exact: true })
  await browserExpect(dialog.getByText('Selected fields (1)', { exact: true })).toBeVisible()
  await browserExpect(prompt).toBeFocused()
  await prompt.fill('Clarify the contact details')
  try {
    await prepare.click()
    await expect.poll(() => requests.length).toBe(1)
    await dialog.getByRole('button', { name: 'Stop generation', exact: true }).click()
  } finally { releaseFirst() }
  await browserExpect(prepare).toBeEnabled()
  expect((await savedEditorDraft(remote)).rev).toBe(original.rev)
  expect(requests[0]).toEqual({ instruction: 'Clarify the contact details', selection: [contact.id] })
  await prompt.press('Escape')
  await browserExpect(dialog).not.toBeVisible()
  await browserExpect(trigger).toBeFocused()

  await page.setViewportSize({ width: 390, height: 900 })
  await trigger.click()
  await prompt.fill('Clarify the contact labels')
  await prepare.click()
  await browserExpect(dialog.getByRole('alert')).toContainText('Choose an AI provider')
  await prepare.click()
  const review = dialog.getByRole('region', { name: 'Review suggestion' })
  await browserExpect(review.getByText('Contact details', { exact: true })).toBeVisible()
  await browserExpect(review.locator('[data-ghost="changed"]')).toHaveCount(2)
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  expect((await savedEditorDraft(remote)).rev).toBe(original.rev)

  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(original.rev), source: 'user',
    ops: [{ opId: newId('op'), op: { kind: 'node.delete', nodeId: temporary.id } }],
  }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  await review.getByRole('button', { name: 'Apply all changes', exact: true }).click()
  await browserExpect(review.getByRole('alert')).toContainText('The draft could not accept this suggestion')
  const rejected = review.getByRole('checkbox', { name: /Temporary contact/u })
  await browserExpect(rejected).toHaveAccessibleDescription(/field or page for this change is missing/u)
  const conflicted = await savedEditorDraft(remote)
  expect(conflicted.rev).toBe(original.rev + 1n)
  expect(conflicted.schema.nodes[contact.id]?.label).toEqual({ en: 'Contact' })
  expect(conflicted.schema.nodes[temporary.id]).toBeUndefined()
  await rejected.press('Space')
  await review.getByRole('button', { name: 'Apply selected changes', exact: true }).click()
  await browserExpect(dialog).not.toBeVisible()
  await browserExpect(canvas.getByRole('button', { name: 'Select Contact details', exact: true })).toBeVisible()
  const saved = await savedEditorDraft(remote)
  expect(saved.rev).toBe(original.rev + 2n)
  expect(saved.schema.nodes[temporary.id]).toBeUndefined()
  const history = await remote.getOps(Number(original.rev), AbortSignal.timeout(10_000))
  expect(history).toMatchObject({ success: true, data: { items: [
    { op: { kind: 'node.delete', nodeId: temporary.id } },
    { op: { kind: 'node.set', nodeId: contact.id, value: 'Contact details' } },
  ] } })
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await browserExpect(undo).toBeEnabled()
  await undo.press('Enter')
  await browserExpect(canvas.getByRole('button', { name: 'Select Contact', exact: true })).toBeVisible()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(original.rev + 3n)
  const reverted = await savedEditorDraft(remote)
  expect(reverted.schema.nodes[contact.id]?.label).toEqual({ en: 'Contact' })
  expect(reverted.schema.nodes[temporary.id]).toBeUndefined()
  await revokeAi()
  await page.reload()
  await browserExpect(canvas).toBeVisible()
  await browserExpect(trigger).toHaveCount(0)
}

async function checkAiToolbarLayout(page: Page) {
  const tabs = page.getByRole('tablist', { name: 'Editor views', exact: true })
  const saved = page.getByText('Draft saved', { exact: true })
  const title = page.getByRole('heading', { name: 'Realtime form', exact: true })
  const canvas = page.getByRole('region', { name: 'Form canvas', exact: true })
  const pages = canvas.getByRole('navigation', { name: 'Form pages', exact: true })
  const actions = canvas.getByRole('group', { name: 'Editor tools', exact: true })
  async function checkCanvasTools() {
    await expect.poll(() => pages.or(actions).evaluateAll(elements => {
      const strip = elements.find(element => element.matches('nav'))
      const tools = elements.find(element => element.getAttribute('role') === 'group')
      if (!strip || !tools) return null
      const pageRow = strip.getBoundingClientRect()
      const toolRow = tools.getBoundingClientRect()
      return {
        navigationVisible: pageRow.height > 0,
        toolsVisible: toolRow.height > 0,
        toolsBelowNavigation: toolRow.top >= pageRow.bottom,
        toolsFit: tools.scrollWidth - tools.clientWidth <= 1,
      }
    })).toEqual({ navigationVisible: true, toolsVisible: true, toolsBelowNavigation: true, toolsFit: true })
    await browserExpect(actions.getByRole('button', { name: 'Check form', exact: true })).toBeVisible()
  }
  for (const width of [1440, 1120]) {
    await page.setViewportSize({ width, height: 900 })
    const [views, status] = await Promise.all([tabs.boundingBox(), saved.boundingBox()])
    if (!views || !status) throw new Error('Expected the editor tabs and save state')
    expect(await title.evaluate(element => element.scrollWidth - element.clientWidth), `form title at ${width}px`).toBeLessThanOrEqual(1)
    // The wide toolbar fits on one row. A narrower one moves the views below the save state.
    if (width === 1440) {
      expect(views.x + views.width).toBeLessThanOrEqual(status.x)
      expect(Math.abs(views.y + views.height / 2 - status.y - status.height / 2)).toBeLessThanOrEqual(2)
    } else expect(views.y).toBeGreaterThanOrEqual(status.y + status.height)
    expect(views.width).toBeLessThan(width / 2)
    await checkCanvasTools()
  }
  await page.setViewportSize({ width: 390, height: 900 })
  await browserExpect(title).toBeVisible()
  await checkCanvasTools()
  const rows = await tabs.getByRole('tab').evaluateAll(elements => elements.map(element => Math.round(element.getBoundingClientRect().top)))
  expect(new Set(rows).size).toBe(1)
  const [status, publish] = await Promise.all([saved.boundingBox(), page.getByRole('button', { name: 'Publish', exact: true }).boundingBox()])
  if (!status || !publish) throw new Error('Expected the mobile save state and publish action')
  expect(Math.abs(status.y + status.height / 2 - publish.y - publish.height / 2)).toBeLessThan(3)
}

async function checkAiChat(page: Page, canvas: Locator, remote: ReturnType<typeof createHttpBuilderTransport>,
  formId: string, tenantId: string, revokeEdit: () => Promise<unknown>) {
  await browserExpect(canvas).toBeVisible()
  const blank = await savedEditorDraft(remote)
  const formPage = blank.schema.pages[0] ?? expect.unreachable('Expected the editor page')
  const field: FieldNode = { id: newId('nd'), kind: 'field', type: 'core-fields/text', typeVersion: 1, key: 'contact',
    label: { en: 'Contact' }, props: {}, layout: { span: 12 } }
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(blank.rev), source: 'user',
    ops: [{ opId: newId('op'), op: { kind: 'node.insert', node: field, index: 0, parent: { page: formPage.id }, descendants: [] } }],
  }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  const initial = await savedEditorDraft(remote)
  const requests: unknown[] = []
  const savedMessages: { role: 'user' | 'assistant'; content: string }[] = []
  const conversationTag = () => `"chat-revision-${savedMessages.length}"`
  const pastThread = newId('ath')
  const freshThread = newId('ath')
  let createdConversation = false
  const thread = (id: string, title: string | null) => ({ id, title, updatedAt: '2026-03-16T08:30:12Z' })
  await page.route('**/api/v1/forms/*/ai/chat/threads', async route => {
    expect(route.request().headers()['x-wf-tenant']).toBe(tenantId)
    const empty = thread(freshThread, null)
    if (route.request().method() === 'POST') {
      createdConversation = true
      await route.fulfill({ json: empty })
      return
    }
    const prior = savedMessages[0] ? thread(pastThread, savedMessages[0].content) : null
    const current = createdConversation ? empty : prior
    const items = [...(createdConversation ? [empty] : []), ...(prior ? [prior] : [])]
    await route.fulfill({ json: { current, items, nextCursor: null } })
  })
  let releaseCanceled = () => {}
  const canceled = new Promise<void>(resolve => { releaseCanceled = resolve })
  await page.route('**/api/v1/forms/*/ai/chat*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    expect(url.pathname).toBe(`/api/v1/forms/${formId}/ai/chat`)
    expect(request.headers()['x-wf-tenant']).toBe(tenantId)
    if (request.method() === 'GET') {
      if (url.searchParams.get('thread') === freshThread) {
        await route.fulfill({ json: { messages: [] }, headers: { etag: '"fresh-chat-0"' } })
        return
      }
      await route.fulfill({ json: { messages: savedMessages }, headers: { etag: conversationTag() } })
      return
    }
    expect(request.headers()).toMatchObject({ 'if-match': conversationTag(), accept: 'text/event-stream' })
    const body = request.postDataJSON()
    const { message } = v.strictObject({ message: v.string() }).parse(body)
    requests.push(body)
    if (requests.length === 2) {
      await canceled
      await route.abort().catch(() => {})
      return
    }
    if (requests.length === 5) {
      savedMessages.push({ role: 'user', content: 'From another tab' }, { role: 'assistant', content: 'Updated conversation.' })
      await route.fulfill({ contentType: 'text/event-stream; charset=utf-8',
        body: 'event: error\ndata: {"type":"error","code":"conflict.stale"}\n\n' })
      return
    }
    const original = requests.length >= 3 ? await savedEditorDraft(remote) : initial
    const label = requests.length === 3 ? 'Contact details' : 'Contact information'
    const preview = { ...original.schema, nodes: { ...original.schema.nodes, [field.id]: { ...field, label: { en: label } } } }
    const proposal = { type: 'proposal', original: original.schema, preview,
      transaction: { txId: newId('tx'), source: 'ai', baseRev: Number(original.rev), label: 'Make the contact label clearer',
        ops: [{ opId: newId('op'), op: { kind: 'node.set', nodeId: field.id, path: ['label', 'en'], value: label } }] } }
    const events = [{ type: 'attempt', number: 1 }, ...(requests.length === 1
      ? [{ type: 'text', delta: 'This form asks for ' }, { type: 'text', delta: 'contact details.' }]
      : [{ type: 'text', delta: 'I can clarify the field label.' }, proposal]), { type: 'done' }]
    savedMessages.push({ role: 'user', content: message }, { role: 'assistant', content: requests.length === 1
      ? 'This form asks for contact details.' : 'I can clarify the field label.' })
    await route.fulfill({ contentType: 'text/event-stream; charset=utf-8',
      body: events.map(event => ['event: ' + event.type, 'data: ' + JSON.stringify(event), '', ''].join('\n')).join('') })
  })

  const trigger = page.getByRole('button', { name: 'AI chat', exact: true })
  const dialog = page.getByRole('dialog', { name: 'AI chat', exact: true })
  const transcript = dialog.getByRole('list', { name: 'Conversation', exact: true })
  const input = dialog.getByRole('textbox', { name: 'Your message', exact: true })
  const send = dialog.getByRole('button', { name: 'Send', exact: true })
  const description = 'What does this form collect?'
  const firstAnswer = 'This form asks for contact details.'
  await checkAiToolbarLayout(page)
  await trigger.click()
  await browserExpect(input).toBeFocused()
  await input.fill(description)
  await send.click()
  await browserExpect(transcript.getByText(firstAnswer, { exact: true })).toBeVisible()
  await browserExpect(input).toHaveValue('')
  expect(requests[0]).toEqual({ message: description })
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  await input.press('Escape')
  await browserExpect(dialog).not.toBeVisible()
  await trigger.click()
  await browserExpect(transcript.getByText(firstAnswer, { exact: true })).toBeVisible()

  const canceledMessage = 'Cancel this question'
  await input.fill(canceledMessage)
  try {
    await send.click()
    await expect.poll(() => requests.length).toBe(2)
    await browserExpect(transcript.getByText(canceledMessage, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Stop response', exact: true }).click()
  } finally { releaseCanceled() }
  await browserExpect(transcript.getByText(canceledMessage, { exact: true })).toHaveCount(0)
  await browserExpect(input).toHaveValue(canceledMessage)

  const followup = 'Please clarify the label'
  await input.fill(followup)
  await send.click()
  await dialog.getByRole('button', { name: 'Review suggestion', exact: true }).click()
  const review = dialog.getByRole('region', { name: 'Review suggestion', exact: true })
  await browserExpect(review.getByText('Contact details', { exact: true })).toBeVisible()
  expect(requests[2]).toEqual({ message: followup })
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev)
  await review.getByRole('button', { name: 'Apply all changes', exact: true }).click()
  await browserExpect(dialog.getByRole('status').filter({ hasText: 'Changes applied to the draft.' })).toBeVisible()
  await browserExpect(transcript.getByText('I can clarify the field label.', { exact: true })).toBeVisible()
  const updated = await savedEditorDraft(remote)
  expect(updated.rev).toBe(initial.rev + 1n)
  expect(updated.schema.nodes[field.id]?.label).toEqual({ en: 'Contact details' })

  await revokeEdit()
  await page.reload()
  await browserExpect(canvas).toBeVisible()
  await browserExpect(page.getByRole('button', { name: 'Edit with AI', exact: true })).toHaveCount(0)
  await trigger.click()
  await browserExpect(transcript.getByText(firstAnswer, { exact: true })).toBeVisible()
  await browserExpect(transcript.getByText(followup, { exact: true })).toBeVisible()
  await input.fill('Suggest another label')
  await send.click()
  await dialog.getByRole('button', { name: 'Review suggestion', exact: true }).click()
  await browserExpect(review.getByText('Contact information', { exact: true })).toBeVisible()
  await review.getByRole('tab', { name: 'Before', exact: true }).click()
  await browserExpect(review.getByRole('tabpanel', { name: 'Before' }).getByText('Contact details', { exact: true })).toBeVisible()
  await browserExpect(review.getByRole('button', { name: /^Apply/u })).toHaveCount(0)
  expect((await savedEditorDraft(remote)).rev).toBe(updated.rev)
  await dialog.getByRole('button', { name: 'Back to conversation', exact: true }).click()
  const conflicting = 'Keep this draft question'
  await input.fill(conflicting)
  await send.click()
  await browserExpect(dialog.getByRole('alert')).toContainText('The conversation changed in another tab.')
  await browserExpect(transcript.getByText('Updated conversation.', { exact: true })).toBeVisible()
  await browserExpect(input).toHaveValue(conflicting)
  await browserExpect(send).toBeEnabled()
  await dialog.getByRole('button', { name: 'New conversation', exact: true }).click()
  const conversations = dialog.getByRole('combobox', { name: 'Saved conversation' })
  await browserExpect(conversations).toHaveText('New conversation')
  await browserExpect(transcript).toHaveCount(0)
  await browserExpect(input).toHaveValue(conflicting)
  await conversations.press('Enter')
  await page.getByRole('option', { name: description, exact: true }).click()
  await browserExpect(transcript.getByText(firstAnswer, { exact: true })).toBeVisible()
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
}

async function checkTemplateGallery(page: Page) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'New form', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'New form', exact: true })
  await dialog.getByRole('radio', { name: 'Template gallery', exact: true }).press('Space')
  await dialog.getByRole('combobox', { name: 'Category', exact: true }).press('Space')
  await page.getByRole('option', { name: 'People', exact: true }).click()
  await browserExpect(dialog.getByRole('button', { name: 'Expense report', exact: true })).toHaveCount(0)
  const search = dialog.getByRole('searchbox', { name: 'Search templates', exact: true })
  await search.fill('no matching template')
  await browserExpect(dialog.getByText('No templates match your filters.', { exact: true })).toBeVisible()
  await search.fill('leave request')
  await dialog.getByRole('button', { name: 'Leave request', exact: true }).press('Enter')
  const preview = dialog.getByRole('article', { name: 'Template preview · Leave request', exact: true })
  await browserExpect(preview.getByText('Full name', { exact: true })).toBeVisible()
  await preview.getByRole('combobox', { name: 'Preview page', exact: true }).press('Space')
  await page.getByRole('option', { name: 'Leave details', exact: true }).click()
  await browserExpect(preview.getByText('Requested dates', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  expect(await dialog.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  const title = dialog.getByRole('textbox', { name: 'Form name', exact: true })
  await browserExpect(title).toHaveValue('Leave request')
  await title.fill('Team leave')
  await dialog.getByRole('button', { name: 'Create draft', exact: true }).press('Enter')
  await browserExpect(dialog).toHaveCount(0)
  await browserExpect(page.getByText('Draft created for Team leave.', { exact: true })).toBeVisible()
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Team leave', exact: true }) })
  await row.getByRole('link', { name: 'Open editor', exact: true }).press('Enter')
  await browserExpect(page.getByRole('region', { name: 'Form canvas' }).getByRole('button', { name: 'Select Full name', exact: true })).toBeVisible()
}

async function checkReusableBlocks(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  const text = page.getByRole('button', { name: 'Add Short text', exact: true })
  const label = page.getByRole('textbox', { name: 'Field label', exact: true })
  for (const name of ['Request code', 'Observation']) {
    await text.press('Enter')
    await label.fill(name)
    await label.press('Enter')
    await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).map(node => node.label?.en)).toContain(name)
  }
  await browserExpect(saved).toBeVisible()
  const before = await savedEditorDraft(remote)
  const original = Object.values(before.schema.nodes).filter(node => 'key' in node)
  const keys = original.flatMap(node => 'key' in node ? [node.key] : [])
  expect(keys).toHaveLength(2)
  await canvas.getByRole('button', { name: 'Select Request code', exact: true }).click()
  await canvas.getByRole('button', { name: 'Select Observation', exact: true }).click({ modifiers: ['Control'] })
  const trigger = page.getByRole('button', { name: 'Blocks', exact: true })
  await trigger.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Blocks', exact: true })
  await dialog.getByRole('tab', { name: 'Save selection', exact: true }).press('Enter')
  await browserExpect(dialog.getByText('2 items selected on the canvas.', { exact: true })).toBeVisible()
  const name = dialog.getByRole('textbox', { name: 'Block name', exact: true })
  await name.fill('Request identifiers')
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('Reference and supporting note.')
  await dialog.getByRole('button', { name: 'Save block', exact: true }).press('Enter')
  await browserExpect(dialog.getByText('Saved Request identifiers to the library.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(before.rev)
  await page.setViewportSize({ width: 390, height: 844 })
  await dialog.getByRole('searchbox', { name: 'Search blocks', exact: true }).fill('no such block')
  await browserExpect(dialog.getByText('No blocks match your search.', { exact: true })).toBeVisible()
  await dialog.getByRole('searchbox', { name: 'Search blocks', exact: true }).fill('request identifiers')
  await browserExpect(dialog.getByText('Reference and supporting note.', { exact: true })).toBeVisible()
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  await dialog.getByRole('button', { name: 'Insert Request identifiers', exact: true }).press('Enter')
  await browserExpect(dialog).toHaveCount(0)
  const renamed = page.getByText('Data keys updated for this form', { exact: false })
  for (const key of keys) await browserExpect(renamed).toContainText(`${key} → ${key}_2`)
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(before.rev + 2n)
  const after = await savedEditorDraft(remote)
  const linked = Object.values(after.schema.nodes).filter(node => node.blockRef?.link)
  expect(linked).toHaveLength(2)
  expect(new Set(linked.map(node => node.blockRef?.link?.instanceId)).size).toBe(1)
  expect(linked.map(node => node.blockRef?.link?.sourceNodeId).sort()).toEqual(original.map(node => node.id).sort())
  await page.setViewportSize({ width: 1440, height: 900 })
  await canvas.getByRole('button', { name: 'Select Request code', exact: true }).last().click()
  const source = page.getByRole('region', { name: 'Source block', exact: true })
  await source.getByRole('button', { name: 'Unlink block', exact: true }).press('Enter')
  const unlink = page.getByRole('alertdialog', { name: 'Unlink block', exact: true })
  await browserExpect(unlink.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await unlink.getByRole('button', { name: 'Unlink this instance', exact: true }).press('Enter')
  await browserExpect(source.getByText('Unlinked', { exact: true })).toBeVisible()
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes)
    .filter(node => node.blockRef?.detached).map(node => node.id).sort()).toEqual(linked.map(node => node.id).sort())
  const unlinked = await savedEditorDraft(remote)
  expect(unlinked.schema.nodes).toEqual({ ...after.schema.nodes, ...Object.fromEntries(linked.map(node => [node.id, { ...node,
    blockRef: { ...node.blockRef, detached: true },
  }])) })
  await pressHistoryButton(page, 'Undo')
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes).toEqual(after.schema.nodes)
  await pressHistoryButton(page, 'Undo')
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes).toEqual(before.schema.nodes)
  await browserExpect(saved).toBeVisible()
  await trigger.press('Enter')
  await browserExpect(dialog.getByRole('button', { name: 'Insert Request identifiers', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await browserExpect(trigger).toBeFocused()
}

async function checkBlockUpdates(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>, origin: string, formId: string) {
  page.setDefaultTimeout(7500)
  const duplicateKeys = new Set<string>()
  page.on('console', message => {
    if (message.type() === 'error' && message.text().includes('Encountered two children with the same key')) duplicateKeys.add(message.text())
  })
  const fieldLabel = page.getByRole('textbox', { name: 'Field label', exact: true })
  const rename = async (label: string) => {
    await fieldLabel.fill(label)
    await fieldLabel.press('Enter')
    await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).map(node => node.label?.en)).toContain(label)
    await browserExpect(saved).toBeVisible()
  }
  const blocks = page.getByRole('button', { name: 'Blocks', exact: true })
  const library = page.getByRole('dialog', { name: 'Blocks', exact: true })
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await rename('Order reference')
  await blocks.press('Enter')
  await library.getByRole('tab', { name: 'Save selection', exact: true }).press('Enter')
  await library.getByRole('textbox', { name: 'Block name', exact: true }).fill('Reference block')
  await library.getByRole('button', { name: 'Save block', exact: true }).press('Enter')
  const insert = library.getByRole('button', { name: 'Insert Reference block', exact: true })
  await insert.press('Enter')
  await browserExpect(library).toHaveCount(0)
  await blocks.press('Enter')
  await insert.press('Enter')
  await browserExpect(library).toHaveCount(0)
  const cards = canvas.getByRole('button', { name: 'Select Order reference', exact: true })
  await browserExpect(cards).toHaveCount(3)
  await cards.nth(1).click()
  const source = page.getByRole('region', { name: 'Source block', exact: true })
  await source.getByRole('button', { name: 'Unlink block', exact: true }).click()
  await page.getByRole('alertdialog', { name: 'Unlink block', exact: true })
    .getByRole('button', { name: 'Unlink this instance', exact: true }).press('Enter')
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).filter(node => node.blockRef?.detached).length).toBe(1)
  await browserExpect(saved).toBeVisible()
  const v1 = await savedEditorDraft(remote)
  const detached = Object.values(v1.schema.nodes).find(node => node.blockRef?.detached) ?? expect.unreachable('Missing detached copy')
  const attached = Object.values(v1.schema.nodes).find(node => node.blockRef && !node.blockRef.detached) ?? expect.unreachable('Missing linked copy')
  const published = await remote.publishDraft({ expectedDraftRev: Number(v1.rev) }, 'block-update-initial-publication', AbortSignal.timeout(10_000))
  if (!published.success) return expect.unreachable(JSON.stringify(published.error))
  if (!('id' in published.data)) return expect.unreachable('The draft could not be published')

  await cards.first().click()
  await rename('Updated order reference')
  await blocks.press('Enter')
  await library.getByRole('tab', { name: 'Save selection', exact: true }).press('Enter')
  const destination = library.getByRole('combobox', { name: 'Save as', exact: true })
  const blockName = library.getByRole('textbox', { name: 'Block name', exact: true })
  const description = library.getByRole('textbox', { name: 'Description', exact: true })
  const saveVersion = library.getByRole('button', { name: 'Save new version', exact: true })
  await destination.press('Space')
  await browserExpect(page.getByRole('option', { name: 'New block', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await browserExpect(page.getByRole('option', { name: 'Reference block · Version 1', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await browserExpect(destination).toHaveAttribute('aria-expanded', 'false')
  await browserExpect(destination).toBeFocused()
  await browserExpect(blockName).toHaveValue('Reference block')
  await page.keyboard.press('Tab')
  await browserExpect(blockName).toBeFocused()
  await page.keyboard.press('Tab')
  await browserExpect(description).toBeFocused()
  await page.keyboard.press('Tab')
  await browserExpect(saveVersion).toBeFocused()
  await browserExpect(saveVersion).toBeEnabled()
  const [blockSaved] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'PATCH' && /^\/api\/v1\/blocks\/[^/]+$/u.test(new URL(response.url()).pathname)),
    page.keyboard.press('Enter'),
  ])
  expect(blockSaved.status()).toBe(200)
  await browserExpect(library.getByText('Reference block version 2 saved.', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await cards.first().click()
  await browserExpect(source.getByText('Unlinked', { exact: true })).toBeVisible()
  await browserExpect(source.getByRole('button', { name: 'Update to version 2', exact: true })).toHaveCount(0)
  await cards.last().click()
  await source.getByRole('button', { name: 'Update to version 2', exact: true }).press('Enter')
  const review = page.getByRole('alertdialog', { name: 'Update linked block', exact: true })
  await browserExpect(review.getByText('Updates the selected instance to version 2.', { exact: true })).toBeVisible()
  const beforeApproval = await savedEditorDraft(remote)
  const apply = review.getByRole('button', { name: 'Apply version 2', exact: true })
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(beforeApproval.rev), source: 'user',
    ops: [{ opId: newId('op'), op: { kind: 'form.set', path: ['print', 'showQr'], value: !beforeApproval.schema.print.showQr } }],
  }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rev: Number(beforeApproval.rev + 1n), rejected: [] } })
  await browserExpect(review.getByRole('alert')).toHaveText('The draft changed. Review its current revision to continue.')
  await browserExpect(apply).toBeDisabled()
  await review.getByRole('button', { name: 'Review current draft', exact: true }).press('Enter')
  await apply.press('Enter')
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[attached.id]?.blockRef?.version).toBe(2)
  const updated = await savedEditorDraft(remote)
  expect(updated.schema.nodes[detached.id]).toEqual(detached)
  expect(updated.schema.nodes[attached.id]).toMatchObject({ label: { en: 'Updated order reference' },
    ...('key' in attached && { key: attached.key }), blockRef: { version: 2, link: attached.blockRef?.link } })
  const version = await page.request.get(`${origin}/api/v1/forms/${formId}/versions/${published.data.id}`)
  expect(version.status()).toBe(200)
  expect(await version.json()).toMatchObject({ current: true, schema: v1.schema })
  const ref = attached.blockRef ?? expect.unreachable('Missing block reference')
  const sourceId = ref.link?.sourceNodeId ?? expect.unreachable('Missing source field')
  const previous = await page.request.get(`${origin}/api/v1/blocks/${ref.blockId}?version=1`)
  expect(previous.status()).toBe(200)
  expect(await previous.json()).toMatchObject({ version: 1, currentVersion: 2, fragment: {
    nodes: { [sourceId]: { label: { en: 'Order reference' } } },
  } })
  await pressHistoryButton(page, 'Undo')
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[attached.id]).toEqual(attached)
  expect([...duplicateKeys]).toEqual([])
}

async function checkCommentPanel(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  const open = (view: Page) => view.getByRole('button', { name: 'Comments', exact: true })
  const dialog = (view: Page) => view.getByRole('dialog', { name: 'Comments', exact: true })
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  const label = page.getByRole('textbox', { name: 'Field label', exact: true })
  await label.fill('Approval reason')
  await label.press('Enter')
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).map(node => node.label?.en)).toContain('Approval reason')
  await browserExpect(saved).toBeVisible()
  const before = await savedEditorDraft(remote)
  const field = Object.values(before.schema.nodes).find(node => node.label?.en === 'Approval reason') ?? expect.unreachable()
  const second = await page.context().newPage()
  try {
    await second.setViewportSize({ width: 390, height: 844 })
    await second.goto(page.url())
    await open(second).click()
    expect(await second.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
    await browserExpect(dialog(second).getByText('No comments yet', { exact: true })).toBeVisible()
    await open(page).press('Enter')
    const first = dialog(page)
    await browserExpect(first.getByText('Comment on Approval reason', { exact: true })).toBeVisible()
    const note = 'Please explain when approval is required.'
    await first.getByRole('textbox', { name: 'Write a comment', exact: true }).fill(note)
    await first.getByRole('button', { name: 'Post comment', exact: true }).press('Enter')
    await browserExpect(dialog(second).getByText(note, { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await browserExpect(first).toHaveCount(0)
    await browserExpect(open(page)).toBeFocused()
    const badge = canvas.getByRole('button', { name: 'Comments (1)', exact: true })
    await browserExpect(badge).toBeVisible()
    await badge.press('Enter')
    await browserExpect(first.getByText('Comment on Approval reason', { exact: true })).toBeVisible()
    await first.getByRole('button', { name: 'Replies', exact: true }).click()
    const next = dialog(second)
    await next.getByRole('button', { name: 'Replies', exact: true }).click()
    await next.getByRole('textbox', { name: 'Reply', exact: true }).fill('I will add the requirement.')
    await next.getByRole('button', { name: 'Send reply', exact: true }).press('Enter')
    await browserExpect(first.getByText('I will add the requirement.', { exact: true })).toBeVisible()
    await next.getByRole('button', { name: 'Resolve', exact: true }).click()
    await browserExpect(first.getByText('Resolved', { exact: true })).toBeVisible()
    await first.getByRole('button', { name: 'Approval reason', exact: true }).press('Enter')
    await browserExpect(first).toHaveCount(0)
    const card = canvas.getByRole('button', { name: 'Select Approval reason', exact: true })
    await browserExpect(card).toBeFocused()
    await browserExpect(badge).toHaveCount(0)
    expect((await savedEditorDraft(remote)).rev).toBe(before.rev)

    expect(await remote.submit({ txId: newId('tx'), baseRev: Number(before.rev), source: 'user',
      ops: [{ opId: newId('op'), op: { kind: 'node.delete', nodeId: field.id } }],
    }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rev: Number(before.rev + 1n), rejected: [] } })
    await browserExpect(next.getByText('Context removed', { exact: true })).toBeVisible()
    await browserExpect(next.getByText(note, { exact: true })).toBeVisible()
    await browserExpect(next.getByText('I will add the requirement.', { exact: true })).toBeVisible()
  } finally { await second.close() }
}

async function checkRestoreVersion(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>, origin: string, formId: string) {
  page.setDefaultTimeout(7500)
  const label = page.getByRole('textbox', { name: 'Field label', exact: true })
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await label.fill('First published answer')
  await label.press('Enter')
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).map(node => node.label?.en)).toContain('First published answer')
  await browserExpect(saved).toBeVisible()
  const original = await savedEditorDraft(remote)
  expect(await remote.publishDraft({ expectedDraftRev: Number(original.rev) }, 'restore-browser-first', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { version: 1 } })
  await label.fill('Latest published answer')
  await label.press('Enter')
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(original.rev + 1n)
  const latest = await savedEditorDraft(remote)
  expect(await remote.publishDraft({ expectedDraftRev: Number(latest.rev) }, 'restore-browser-second', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { version: 2 } })

  await page.goto(`${origin}/admin/forms/${formId}`)
  const trigger = page.getByRole('button', { name: 'Restore Version 1', exact: true })
  await trigger.press('Enter')
  const dialog = page.getByRole('alertdialog', { name: 'Restore Version 1', exact: true })
  const action = dialog.getByRole('button', { name: 'Restore draft', exact: true })
  await browserExpect(dialog.getByText(`Draft revision ${latest.rev}`, { exact: true })).toBeVisible()
  await browserExpect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  const changedQr = !latest.schema.print.showQr
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(latest.rev), source: 'user',
    ops: [{ opId: newId('op'), op: { kind: 'form.set', path: ['print', 'showQr'], value: changedQr } }],
  }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rev: Number(latest.rev + 1n), rejected: [] } })
  await action.press('Enter')
  await browserExpect(dialog.getByRole('alert')).toHaveText('The draft changed. Review the current revision before restoring.')
  await browserExpect(action).toBeDisabled()
  expect((await savedEditorDraft(remote)).schema.print.showQr).toBe(changedQr)
  await dialog.getByRole('button', { name: 'Refresh draft revision', exact: true }).press('Enter')
  await browserExpect(dialog.getByText(`Draft revision ${latest.rev + 1n}`, { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await action.press('Enter')
  await browserExpect(dialog.getByRole('status')).toHaveText(`Draft restored at revision ${latest.rev + 2n}.`)
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
  const restored = await savedEditorDraft(remote)
  expect(restored).toMatchObject({ rev: latest.rev + 2n, schema: original.schema })
  const versions = await page.request.get(`${origin}/api/v1/forms/${formId}/versions`)
  expect(versions.status()).toBe(200)
  expect(await versions.json()).toMatchObject({ items: [{ version: 2, current: true }, { version: 1, current: false }] })
  await dialog.getByRole('link', { name: 'Open draft', exact: true }).press('Enter')
  await browserExpect(page.getByRole('region', { name: 'Form canvas', exact: true })
    .getByRole('button', { name: 'Select First published answer', exact: true })).toBeVisible()
}

async function checkVersionPreviews(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>,
  origin: string, leaveReadOnly: () => Promise<unknown>) {
  page.setDefaultTimeout(7500)
  const label = page.getByRole('textbox', { name: 'Field label', exact: true })
  const addText = page.getByRole('button', { name: 'Add Short text', exact: true })
  async function add(name: string) {
    await addText.press('Enter')
    await label.fill(name)
    await label.press('Enter')
    await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes).map(node => node.label?.en)).toContain(name)
  }
  await add('Original answer')
  await page.getByRole('button', { name: 'Add page', exact: true }).press('Enter')
  await browserExpect(canvas.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page')
  await add('Second page answer')
  await browserExpect(saved).toBeVisible()
  const first = await savedEditorDraft(remote)
  const firstPublication = await remote.publishDraft({ expectedDraftRev: Number(first.rev) }, 'version-preview-first', AbortSignal.timeout(10_000))
  expect(firstPublication).toMatchObject({ success: true, data: { version: 1 } })
  if (!firstPublication.success || !('id' in firstPublication.data)) expect.unreachable('Expected the original publication')
  const firstVersionId = firstPublication.data.id
  await canvas.getByRole('button', { name: 'Page 1', exact: true }).click()
  await canvas.getByRole('button', { name: 'Select Original answer', exact: true }).click()
  await label.fill('Updated answer')
  await label.press('Enter')
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(first.rev + 1n)
  const next = await savedEditorDraft(remote)
  expect(await remote.publishDraft({ expectedDraftRev: Number(next.rev) }, 'version-preview-second', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { version: 2 } })
  await leaveReadOnly()
  await page.goto(`${origin}/admin/forms`)
  await page.getByRole('link', { name: 'Realtime form', exact: true }).click()
  await browserExpect(page.getByRole('button', { name: /^Restore Version/u })).toHaveCount(0)
  const writes: string[] = []
  page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.method()) })
  await page.getByRole('button', { name: 'Compare versions', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Compare versions', exact: true })
  const asset = /\/_plugins\/core-fields\/[^/]+\/runtime\.js\?v=[A-Za-z0-9_-]{43}$/u
  const attempts: string[] = []
  const unavailable = async (route: Route) => {
    attempts.push(route.request().method())
    await route.fulfill({ status: 503 })
  }
  await page.route(asset, unavailable)
  await dialog.getByRole('tab', { name: 'Version previews', exact: true }).press('Enter')
  const retry = dialog.getByRole('button', { name: 'Try again', exact: true })
  await browserExpect(retry).toBeVisible()
  expect(attempts).toEqual(['HEAD'])
  await page.unroute(asset, unavailable)
  const documentStart = await page.evaluate(() => performance.timeOrigin)
  await retry.press('Enter')
  const previous = dialog.getByRole('article', { name: /Version 1$/u })
  const current = dialog.getByRole('article', { name: /Version 2$/u })
  const olderAnswer = previous.getByRole('textbox', { name: 'Original answer', exact: true })
  const newerAnswer = current.getByRole('textbox', { name: 'Updated answer', exact: true })
  await browserExpect(olderAnswer).toHaveAttribute('readonly', '')
  await browserExpect(newerAnswer).toHaveAttribute('readonly', '')
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart)
  const left = await previous.boundingBox() ?? expect.unreachable()
  const right = await current.boundingBox() ?? expect.unreachable()
  expect(left.x).toBeLessThan(right.x)
  expect(Math.abs(left.y - right.y)).toBeLessThan(3)
  await previous.getByRole('combobox', { name: 'Preview page', exact: true }).press('Enter')
  await page.getByRole('option', { name: 'Page 2', exact: true }).press('Enter')
  await browserExpect(previous.getByRole('textbox', { name: 'Second page answer', exact: true })).toBeVisible()
  await browserExpect(newerAnswer).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  const top = await previous.boundingBox() ?? expect.unreachable()
  const bottom = await current.boundingBox() ?? expect.unreachable()
  expect(top.y).toBeLessThan(bottom.y)
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)

  // An earlier compatible built-in release still previews. A snapshot from another major version does not.
  let recorded = '0.1.0'
  await page.route(url => url.pathname.endsWith('/versions/' + firstVersionId), async route => {
    const response = await route.fetch()
    const detail = formVersionDetailSchema.parse(await response.json())
    await route.fulfill({ response, json: { ...detail, pluginLock: { ...detail.pluginLock, 'core-fields': recorded } } })
  })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Compare versions', exact: true }).press('Enter')
  await dialog.getByRole('tab', { name: 'Version previews', exact: true }).press('Enter')
  await browserExpect(previous.getByRole('textbox').first()).toBeVisible()
  recorded = '99.0.0'
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Compare versions', exact: true }).press('Enter')
  await dialog.getByRole('tab', { name: 'Version previews', exact: true }).press('Enter')
  await browserExpect(previous.getByText('This version cannot be previewed.', { exact: true })).toBeVisible()
  await browserExpect(newerAnswer).toHaveAttribute('readonly', '')
  await dialog.getByRole('tab', { name: 'Changes', exact: true }).press('Enter')
  await browserExpect(dialog.getByRole('tabpanel', { name: 'Changes' }).getByText('Updated answer', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(next.rev)
  expect(writes).toEqual([])
}

async function checkFormContent(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>,
  pool: DatabasePool, tenantId: string) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Heading', exact: true }).press('Enter')
  await browserExpect(canvas.locator('h2').filter({ hasText: 'Section title' })).toBeVisible()
  await page.getByRole('tab', { name: 'Field options', exact: true }).press('Enter')
  const level = page.getByRole('spinbutton', { name: 'Heading level', exact: true })
  const apply = page.getByRole('button', { name: 'Apply options', exact: true })
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  await level.fill('5')
  await apply.press('Enter')
  await browserExpect(page.getByRole('alert')).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev)
  const title = 'Delivery checklist <b>plain text</b>'
  await level.fill('3')
  await page.getByRole('textbox', { name: 'Displayed text', exact: true }).fill(title)
  await apply.press('Enter')
  await browserExpect(saved).toBeVisible()
  const designHeading = canvas.locator('h3').filter({ hasText: title })
  await browserExpect(designHeading).toHaveText(title)
  await browserExpect(designHeading).toHaveCSS('font-weight', '600')
  await browserExpect(designHeading.locator('b')).toHaveCount(0)
  await page.getByRole('button', { name: 'Add Divider', exact: true }).press('Enter')
  await browserExpect(canvas.locator('hr')).toBeVisible()
  await browserExpect(canvas.locator('hr')).toHaveCSS('border-bottom-width', '0px')
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const withInput = await savedEditorDraft(remote)
  const answer = Object.values(withInput.schema.nodes).find(node => node.kind === 'field')
    ?? expect.unreachable('Expected the referenced text field')
  await page.getByRole('button', { name: 'Add Paragraph', exact: true }).press('Enter')
  await page.getByRole('tab', { name: 'Field options', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initialParagraph = await savedEditorDraft(remote)
  const content = page.getByRole('textbox', { name: 'Displayed text', exact: true })
  await content.fill('Hello {{ missing }}')
  await apply.press('Enter')
  await browserExpect(page.getByText('Enter a valid value for Displayed text.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(initialParagraph.rev)
  const instructions = `**Thanks {{ ${answer.key} }}**\n*Next steps.* [Guide](https://example.test/guide)`
  await content.fill(instructions)
  await apply.press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('button', { name: 'Add Callout', exact: true }).press('Enter')
  await page.getByRole('tab', { name: 'Field options', exact: true }).press('Enter')
  const tone = page.getByRole('combobox', { name: 'Tone', exact: true })
  await browserExpect(saved).toBeVisible()
  await tone.press('Enter')
  await page.getByRole('option', { name: 'Warning', exact: true }).press('Enter')
  await browserExpect(tone).toHaveAttribute('aria-expanded', 'false')
  await browserExpect(tone).toBeFocused()
  await browserExpect(tone).toHaveText('Warning')
  const noteText = 'One contact per department.'
  await content.fill(noteText)
  await apply.press('Enter')
  await browserExpect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes)
    .find(node => node.kind === 'display' && node.type === 'core-display/callout')?.props).toMatchObject({
    tone: 'warning', text: { en: noteText },
  })
  await browserExpect(saved).toBeVisible()

  await page.getByRole('button', { name: 'Add Content image', exact: true }).press('Enter')
  await browserExpect(canvas.getByText('Image preview unavailable', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Field options', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await browserExpect(page.getByRole('textbox', { name: 'Image file ID', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Choose image', exact: true }).press('Enter')
  const contentImage = await uploadEditorImage(page, 'layout-guide.png')
  await page.getByRole('textbox', { name: 'Alternative text', exact: true }).fill('Layout guide')
  const imageAlignment = page.getByRole('combobox', { name: 'Image alignment', exact: true })
  await imageAlignment.press('Enter')
  await page.getByRole('option', { name: 'End', exact: true }).press('Enter')
  await browserExpect(imageAlignment).toHaveAttribute('aria-expanded', 'false')
  await browserExpect(imageAlignment).toBeFocused()
  await apply.press('Enter')
  await browserExpect(saved).toBeVisible()
  await browserExpect(canvas.locator('[data-image-align="end"] canvas')).toHaveAttribute('data-preview-width', '3')

  await page.getByRole('button', { name: 'Form settings', exact: true }).click()
  const languages = page.getByRole('dialog', { name: 'Form settings', exact: true })
  await languages.getByRole('tab', { name: 'Form languages', exact: true }).click()
  await languages.getByRole('combobox', { name: 'Language to add' }).press('Enter')
  await page.getByRole('option', { name: 'Türkçe', exact: true }).press('Enter')
  await languages.getByRole('button', { name: 'Add language', exact: true }).click()
  await browserExpect(languages.getByRole('listitem').filter({ hasText: 'Türkçe' })).toBeVisible()
  await page.keyboard.press('Escape')
  await browserExpect(saved).toBeVisible()
  const { schema, rev } = await savedEditorDraft(remote)
  const nodes = schema.pages[0]?.children.map(id => schema.nodes[id])
  expect(nodes).toMatchObject([
    { kind: 'display', type: 'core-display/heading', props: { level: 3, text: { en: title, tr: 'Bölüm başlığı' } } },
    { kind: 'display', type: 'core-display/divider', props: {} },
    { kind: 'field', type: 'core-fields/text', key: expect.any(String) },
    { kind: 'display', type: 'core-display/paragraph', props: { text: { en: instructions, tr: 'Bu form için açıklama ekle.' } } },
    { kind: 'display', type: 'core-display/callout', props: { tone: 'warning', text: { en: noteText } } },
    { kind: 'display', type: 'core-display/image', props: { fileId: contentImage.fileId, alt: { en: 'Layout guide', tr: '' }, align: 'end' } },
  ])
  for (const node of nodes ?? []) if (node?.kind === 'display') expect(node).not.toHaveProperty('key')

  const [media] = await pool.query(`SELECT media_workspace_id FROM core.files WHERE tenant_id = $1 AND id = $2`,
    [tenantId, contentImage.fileId])
  const workspaceId = v.string().parse(media?.media_workspace_id)
  const unrelated = newId('ws')
  await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Another workspace')`, [unrelated, tenantId])
  const moveMedia = (target: string) => pool.query(`UPDATE core.files SET owner_id = $3, media_workspace_id = $3
    WHERE tenant_id = $1 AND id = $2`, [tenantId, contentImage.fileId, target])
  await moveMedia(unrelated)
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { valid: false,
    issues: expect.arrayContaining([expect.objectContaining({ code: 'form.media_unavailable' })]) } })
  expect(await remote.publishDraft({ expectedDraftRev: Number(rev) }, 'out-of-scope-media', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { status: 422, code: 'validation.form_publication',
      issues: expect.arrayContaining([expect.objectContaining({ code: 'form.media_unavailable' })]) } })
  await moveMedia(workspaceId)
  const check = await remote.checkDraft(AbortSignal.timeout(10_000))
  expect(check).toMatchObject({ success: true, data: { valid: true } })
  const release = await remote.publishDraft({ expectedDraftRev: Number(rev) }, 'display-fixture', AbortSignal.timeout(10_000))
  expect(release).toMatchObject({ success: true, data: { schema, pluginLock: { 'core-display': display.version } } })
  expect(await pool.query(`SELECT file_id FROM core.form_version_media WHERE tenant_id = $1`, [tenantId]))
    .toEqual([{ file_id: contentImage.fileId }])

  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  await browserExpect(preview.getByRole('heading', { name: title, level: 3, exact: true })).toBeVisible()
  await browserExpect(preview.getByRole('separator')).toHaveCount(1)
  await browserExpect(preview.getByRole('img', { name: 'Layout guide', exact: true })).toHaveAttribute('data-preview-width', '3')
  const literal = '**literal** [added](https://example.test/answer)'
  await preview.getByRole('textbox', { name: 'Short text', exact: true }).fill(literal)
  await browserExpect(preview.locator('strong')).toHaveText(`Thanks ${literal}`)
  await browserExpect(preview.locator('em')).toHaveText('Next steps.')
  await browserExpect(preview.getByRole('link', { name: 'Guide', exact: true })).toHaveAttribute('href', 'https://example.test/guide')
  await browserExpect(preview.locator('a[href="https://example.test/answer"]')).toHaveCount(0)
  await browserExpect(preview.getByRole('note', { name: 'Warning', exact: true })).toHaveText(noteText)
  await preview.getByRole('combobox', { name: 'Form language', exact: true }).press('Enter')
  await page.getByRole('option', { name: 'Türkçe', exact: true }).press('Enter')
  await page.setViewportSize({ width: 390, height: 844 })
  await browserExpect(preview.getByRole('heading', { name: 'Bölüm başlığı', level: 3, exact: true })).toBeVisible()
  await browserExpect(preview.getByText('Bu form için açıklama ekle.', { exact: true })).toBeVisible()
  await browserExpect(preview.getByRole('note', { name: 'Uyarı', exact: true })).toHaveText('Önemli bir notu burada göster.')
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
}

interface BrowserBitmap { readonly width: number; readonly height: number; close(): void }
interface PixelCanvas {
  width: number
  height: number
  getContext(type: '2d'): {
    drawImage(image: BrowserBitmap, x: number, y: number): void
    getImageData(x: number, y: number, width: number, height: number): { readonly data: Uint8ClampedArray }
  } | null
}

async function checkPublishedDrawing(page: Page, origin: string, remote: ReturnType<typeof createHttpBuilderTransport>) {
  const { rev } = await savedEditorDraft(remote)
  expect(await remote.publishDraft({ expectedDraftRev: Number(rev) }, 'publish-drawing-background', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true })
  const started = page.waitForResponse(response => response.url().endsWith('/api/public/v1/sessions') && response.status() === 201)
  await page.goto(`${origin}/f/realtime-test/realtime-form?lang=en`)
  const { sessionToken, bootstrap } = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) })
    .parse(await (await started).json())
  await page.getByRole('button', { name: 'Add drawing', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Add drawing', exact: true })
  const backdrop = dialog.locator('canvas[data-preview-width="3"]')
  await browserExpect(backdrop).toBeVisible()
  const expected = await backdrop.evaluate(element => {
    const canvas = element as unknown as PixelCanvas
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Missing media context')
    return [...context.getImageData(200, 90, 1, 1).data]
  })
  expect(expected[3]).toBe(255)
  const pad = dialog.getByRole('img', { name: 'Drawing area', exact: true })
  await pad.press('Space')
  await pad.press('Shift+ArrowRight')
  const saved = page.waitForResponse(response => response.url().includes('/api/public/v1/uploads/')
    && response.request().method() === 'PATCH' && response.status() === 204)
  await dialog.getByRole('button', { name: 'Save drawing', exact: true }).click()
  const fileId = (await saved).headers()['x-wf-file-id'] ?? expect.unreachable('Missing stored drawing ID')
  await browserExpect(dialog).toHaveCount(0)
  const grant = await page.request.get(`${origin}/api/public/v1/sessions/${bootstrap.session.id}/attachments/${fileId}/url`,
    { headers: { Authorization: `Bearer ${sessionToken}` } })
  expect(grant.status()).toBe(200)
  const { url } = v.object({ url: v.string() }).parse(await grant.json())
  const actual = await page.evaluate(async url => {
    const image = await fetch(url, { credentials: 'omit', redirect: 'error' })
    if (!image.ok) throw new Error('The saved drawing could not be opened')
    const browser = globalThis as typeof globalThis & {
      createImageBitmap(blob: Blob): Promise<BrowserBitmap>
      document: { createElement(name: 'canvas'): PixelCanvas }
    }
    const bitmap = await browser.createImageBitmap(await image.blob())
    const surface = browser.document.createElement('canvas')
    surface.width = bitmap.width
    surface.height = bitmap.height
    const context = surface.getContext('2d')
    if (!context) throw new Error('Missing drawing context')
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
    return [...context.getImageData(200, 90, 1, 1).data]
  }, url)
  expect(actual).toEqual(expected)
}

async function checkFormValidation(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  const [numberId, id] = initial.schema.pages[0]?.children ?? []
  const number = numberId && initial.schema.nodes[numberId]
  if (!id || !number || number.kind !== 'field') expect.unreachable('Expected the number and text fields')
  await page.getByRole('tab', { name: 'Validation', exact: true }).click()
  await page.getByRole('button', { name: 'Add rule', exact: true }).press('Enter')
  await browserExpect(page.getByRole('menuitem', { name: 'Minimum number', exact: true })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Minimum length', exact: true }).press('Enter')
  const editor = page.getByRole('dialog', { name: 'Minimum length', exact: true })
  await editor.getByRole('spinbutton', { name: 'Character count' }).fill('-1')
  await editor.getByRole('button', { name: 'Save rule' }).click()
  await browserExpect(editor.getByRole('alert')).toHaveText('Check the rule parameters.')
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev)
  await editor.getByRole('spinbutton', { name: 'Character count' }).fill('5')
  await editor.getByRole('textbox', { name: 'Custom error message' }).fill('Use at least five characters.')
  await editor.getByRole('button', { name: 'Save rule' }).click()
  await browserExpect(page.getByRole('button', { name: 'Add rule', exact: true })).toBeFocused()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[id]).toMatchObject({
    validations: [{ id: 'core-validators/min-length', params: { length: 5 }, message: { en: 'Use at least five characters.' } }],
  })

  const editMinimum = page.getByRole('button', { name: 'Edit Minimum length', exact: true })
  await editMinimum.click()
  const externalRules = [
    { id: 'core-validators/min-length', params: { length: 5 }, message: { en: 'Use at least five characters.', fr: 'Cinq caractères.' } },
    { id: 'core-validators/pattern', params: { pattern: '[' } },
    { id: 'core-validators/max-length', params: { length: { $expr: '"wrong"' } }, when: 'false' },
  ]
  const remoteWrite = { txId: newId('tx'), baseRev: Number(initial.rev + 1n), source: 'user' as const,
    ops: [{ opId: newId('op'), op: { kind: 'node.set' as const, nodeId: id, path: ['validations'] as ['validations'], value: externalRules } }],
  }
  expect(await remote.submit(remoteWrite, AbortSignal.timeout(10_000))).toMatchObject({
    success: true, data: { rev: Number(initial.rev + 2n), rejected: [] },
  })
  expect(await remote.submit({ ...remoteWrite, txId: newId('tx'), ops: remoteWrite.ops.map(({ op }) => ({
    opId: newId('op'), op: { ...op, value: [] },
  })) }, AbortSignal.timeout(10_000))).toMatchObject({
    success: true, data: { rev: Number(initial.rev + 2n), rejected: [{ code: 'revision_changed' }] },
  })
  await browserExpect(page.getByText('Conditional', { exact: true })).toBeVisible()
  await editor.getByRole('textbox', { name: 'Custom error message' }).fill('Stale message.')
  await editor.getByRole('button', { name: 'Save rule' }).click()
  await browserExpect(editor.getByRole('alert')).toContainText('Another editor changed these rules.')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await browserExpect(editMinimum).toBeFocused()
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({
    success: true, data: { valid: false, issues: expect.arrayContaining([
      expect.objectContaining({ code: 'expr.regex_unsafe' }),
      expect.objectContaining({ code: 'expr.type', path: ['nodes', id, 'validations', 2, 'params', 'length', '$expr'] }),
    ]) },
  })
  expect(await remote.publishDraft({ expectedDraftRev: Number(initial.rev + 2n) }, 'invalid-validator-formula', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { status: 422, code: 'validation.form_publication', issues: expect.arrayContaining([
      expect.objectContaining({ code: 'expr.type', path: ['nodes', id, 'validations', 2, 'params', 'length', '$expr'] }),
    ]) } })
  await editMinimum.click()
  await editor.getByRole('textbox', { name: 'Custom error message' }).fill('The reference needs five characters.')
  await editor.getByRole('button', { name: 'Save rule' }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(initial.rev + 3n)

  await page.getByRole('button', { name: 'Edit Text pattern', exact: true }).click()
  const pattern = page.getByRole('dialog', { name: 'Text pattern', exact: true })
  await browserExpect(pattern.getByRole('switch', { name: 'Calculate from answers' })).toHaveCount(0)
  await pattern.getByRole('textbox', { name: 'Pattern', exact: true }).fill('^WF-[0-9]+$')
  await pattern.getByRole('button', { name: 'Save rule' }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(initial.rev + 4n)
  const editMaximum = page.getByRole('button', { name: 'Edit Maximum length', exact: true })
  await editMaximum.click()
  const maxLength = page.getByRole('dialog', { name: 'Maximum length', exact: true })
  const formulaMode = maxLength.getByRole('switch', { name: 'Calculate from answers', exact: true })
  const formula = maxLength.getByRole('textbox', { name: 'Character count', exact: true })
  await browserExpect(formulaMode).toBeChecked()
  await browserExpect(formula).toHaveValue('"wrong"')
  await formulaMode.click()
  await maxLength.getByRole('spinbutton', { name: 'Character count', exact: true }).fill('2')
  const condition = maxLength.getByRole('textbox', { name: 'Run only when', exact: true })
  await condition.fill(number.key)
  await maxLength.getByRole('button', { name: 'Save rule' }).click()
  await browserExpect(maxLength.getByText('Use accessible fields and an expression that returns true or false.')).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev + 4n)
  await condition.fill('false')
  await maxLength.getByRole('button', { name: 'Build condition' }).press('Enter')
  const visual = page.getByRole('dialog', { name: 'Validation condition', exact: true })
  await visual.getByRole('combobox', { name: 'When to validate', exact: true }).press('Enter')
  await page.getByRole('option', { name: 'When a condition matches', exact: true }).press('Enter')
  await visual.getByRole('combobox', { name: 'Field to compare', exact: true }).press('Enter')
  await page.getByRole('option', { name: 'Number', exact: true }).press('Enter')
  await visual.getByRole('combobox', { name: 'Condition', exact: true }).press('Enter')
  await page.getByRole('option', { name: 'At least', exact: true }).press('Enter')
  await visual.getByRole('spinbutton', { name: 'Compare with', exact: true }).fill('10')
  await visual.getByRole('button', { name: 'Use condition', exact: true }).press('Enter')
  await browserExpect(condition).toHaveValue(`${number.key} >= 10`)
  await formulaMode.click()
  await maxLength.getByRole('button', { name: 'Save rule' }).click()
  await browserExpect(maxLength.getByText('Use an expression that returns a number.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev + 4n)
  await formula.clear()
  await formula.press('Control+Space')
  await page.getByRole('menuitem', { name: `Number ${number.key}`, exact: true }).press('Enter')
  await browserExpect(formula).toHaveValue(number.key)
  await formula.fill(`${number.key} - 8`)
  await maxLength.getByRole('button', { name: 'Save rule' }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(initial.rev + 5n)
  const removePattern = page.getByRole('button', { name: 'Remove Text pattern', exact: true })
  await removePattern.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(initial.rev + 6n)
  await browserExpect(removePattern).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(initial.rev + 7n)
  await browserExpect(removePattern).toBeVisible()
  await editMaximum.click()
  await formulaMode.click()
  await maxLength.getByRole('spinbutton', { name: 'Character count', exact: true }).fill('2')
  await condition.clear()
  await maxLength.getByRole('button', { name: 'Save rule' }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(initial.rev + 8n)
  await browserExpect(page.getByText('Conditional', { exact: true })).toHaveCount(0)
  await browserExpect(page.getByText('Uses expressions', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(initial.rev + 9n)
  await browserExpect(page.getByText('Conditional', { exact: true })).toBeVisible()
  await browserExpect(page.getByText('Uses expressions', { exact: true })).toBeVisible()
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { valid: true } })
  const current = await savedEditorDraft(remote)
  expect(current.schema.nodes[id]).toMatchObject({ validations: [
    { ...externalRules[0], message: { en: 'The reference needs five characters.', fr: 'Cinq caractères.' } },
    { id: 'core-validators/pattern', params: { pattern: '^WF-[0-9]+$' } },
    { id: 'core-validators/max-length', params: { length: { $expr: `${number.key} - 8` } }, when: `${number.key} >= 10` },
  ] })
  const publication = await remote.publishDraft({ expectedDraftRev: Number(current.rev) },
    'validator-fixture', AbortSignal.timeout(10_000))
  expect(publication).toMatchObject({ success: true, data: { pluginLock: { 'core-validators': validators.version } } })

  await page.reload()
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  await page.getByRole('button', { name: 'Test form flow', exact: true }).click()
  const input = page.getByRole('textbox', { name: 'Short text', exact: true })
  const count = page.getByRole('spinbutton', { name: 'Number', exact: true })
  const submit = page.getByRole('button', { name: 'Test submission', exact: true })
  await count.fill('10')
  await input.fill('abc')
  await submit.click()
  await browserExpect(page.getByText('The reference needs five characters.', { exact: true })).toBeVisible()
  await browserExpect(page.getByText('Use the requested format.', { exact: true })).toBeVisible()
  await input.fill('WF-1234')
  await submit.click()
  await browserExpect(page.getByText('Enter at most 2 characters.', { exact: true })).toBeVisible()
  await count.fill('12')
  await submit.click()
  await browserExpect(page.getByText('Enter at most 4 characters.', { exact: true })).toBeVisible()
  await count.fill('9')
  await submit.click()
  await browserExpect(page.getByText('Test submission passed.', { exact: true })).toBeVisible()
  await browserExpect(page.getByText('Enter at most 2 characters.', { exact: true })).toHaveCount(0)
  expect((await savedEditorDraft(remote)).rev).toBe(current.rev)
}

async function checkRepeatUniqueness(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  const ruleName = 'Unique within repeat'
  const validation = page.getByRole('tab', { name: 'Validation', exact: true })
  const addRule = page.getByRole('button', { name: 'Add rule', exact: true })
  const rule = page.getByRole('menuitem', { name: ruleName, exact: true })
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await validation.click()
  await addRule.press('Enter')
  await browserExpect(page.getByRole('menu')).toBeVisible()
  await browserExpect(rule).toHaveCount(0)
  await page.keyboard.press('Escape')
  await browserExpect(addRule).toBeFocused()
  await page.getByRole('button', { name: 'Add Repeating group', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await page.getByRole('textbox', { name: 'Field label', exact: true }).fill('Member identifier')
  await validation.click()
  await addRule.press('Enter')
  await rule.press('Enter')
  const dialog = page.getByRole('dialog', { name: ruleName, exact: true })
  const matchCase = dialog.getByRole('switch', { name: 'Match letter case', exact: true })
  await browserExpect(matchCase).toBeChecked()
  await matchCase.press('Space')
  await dialog.getByRole('button', { name: 'Save rule', exact: true }).click()
  await browserExpect(dialog).toHaveCount(0)
  await browserExpect(saved).toBeVisible()
  const draft = await savedEditorDraft(remote)
  const firstPage = draft.schema.pages[0] ?? expect.unreachable('Expected the first form page')
  const field = Object.values(draft.schema.nodes).find(node => node.label?.en === 'Member identifier')
  if (field?.kind !== 'field') expect.unreachable('Expected the repeated member field')
  expect(field.validations).toMatchObject([{ id: 'core-validators/unique-in-repeat', params: { matchCase: false } }])
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { valid: true } })

  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  await preview.getByRole('button', { name: 'Test form flow', exact: true }).click()
  const addRow = preview.getByRole('button', { name: 'Add row', exact: true })
  await addRow.click()
  await addRow.click()
  const members = preview.getByRole('textbox', { name: 'Member identifier', exact: true })
  await browserExpect(members).toHaveCount(2)
  await members.nth(0).fill('MEMBER-1')
  await members.nth(1).fill('member-1')
  await browserExpect(members.nth(1)).toBeFocused()
  const submit = preview.getByRole('button', { name: 'Test submission', exact: true })
  await submit.click()
  await browserExpect(preview.getByText('Use a different answer in each row.', { exact: true })).toHaveCount(2)
  await preview.getByRole('button', { name: 'Remove Item 2', exact: true }).click()
  await browserExpect(members).toHaveCount(1)
  await submit.click()
  await browserExpect(preview.getByText('Test submission passed.', { exact: true })).toBeVisible()

  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(draft.rev), source: 'user', ops: [{ opId: newId('op'),
    op: { kind: 'node.move', nodeId: field.id, parent: { page: firstPage.id }, index: firstPage.children.length } }],
  }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rev: Number(draft.rev + 1n), rejected: [] } })
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { valid: false, issues: expect.arrayContaining([
    expect.objectContaining({ code: 'validator.repeat_scope', path: ['nodes', field.id, 'validations', 0, 'id'] }),
  ]) } })
}

async function checkDomainDateFiles(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  const addRule = async (label: string) => {
    await page.getByRole('tab', { name: 'Validation', exact: true }).click()
    await page.getByRole('button', { name: 'Add rule', exact: true }).press('Enter')
    await page.getByRole('menuitem', { name: label, exact: true }).press('Enter')
    return page.getByRole('dialog', { name: label, exact: true })
  }
  const save = async (dialog: Locator) => {
    await dialog.getByRole('button', { name: 'Save rule', exact: true }).click()
    await browserExpect(dialog).toHaveCount(0)
    await browserExpect(saved).toBeVisible()
  }
  await page.getByRole('button', { name: 'Add Email address', exact: true }).press('Enter')
  const domain = await addRule('Allowed email domains')
  await domain.getByRole('textbox', { name: 'Email domains', exact: true }).fill('example.test')
  await domain.getByRole('switch', { name: 'Include subdomains', exact: true }).press('Space')
  await save(domain)
  await page.getByRole('button', { name: 'Add Date', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const before = (await savedEditorDraft(remote)).rev
  const range = await addRule('Accepted date range')
  const min = range.getByLabel('Earliest accepted date')
  const max = range.getByLabel('Latest accepted date')
  await browserExpect(min).toHaveAttribute('type', 'date')
  await min.fill('2024-02-29')
  await max.fill('2024-02-28')
  await range.getByRole('button', { name: 'Save rule', exact: true }).click()
  await browserExpect(range.getByRole('alert')).toHaveText('Check the rule parameters.')
  expect((await savedEditorDraft(remote)).rev).toBe(before)
  await max.fill('2024-03-01')
  await save(range)
  await page.getByRole('button', { name: 'Add File attachment', exact: true }).press('Enter')
  const types = await addRule('Allowed attachment types')
  await types.getByRole('textbox', { name: 'Accepted MIME types', exact: true }).fill('application/pdf')
  await save(types)
  const bytes = await addRule('Attachment size')
  await bytes.getByRole('spinbutton', { name: 'Maximum size per file (MiB)', exact: true }).fill('0.001')
  await save(bytes)
  const draft = await savedEditorDraft(remote)
  const rules = Object.values(draft.schema.nodes).flatMap(node => node.kind === 'field' ? node.validations ?? [] : [])
  expect(rules.map(rule => rule.id)).toEqual(expect.arrayContaining([
    'core-validators/email-domain', 'core-validators/date-range', 'core-validators/file-type', 'core-validators/file-size',
  ]))
  expect(await remote.publishDraft({ expectedDraftRev: Number(draft.rev) }, 'specialized-rules', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { pluginLock: { 'core-validators': validators.version } } })

  await page.clock.setFixedTime(new Date('2024-02-15T12:00:00.000Z'))
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  await preview.getByRole('button', { name: 'Test form flow', exact: true }).click()
  const email = preview.getByRole('textbox', { name: 'Email address', exact: true })
  const date = preview.getByRole('button', { name: 'Date', exact: true })
  const calendar = page.getByRole('dialog', { name: 'Choose a date', exact: true })
  const submit = preview.getByRole('button', { name: 'Test submission', exact: true })
  const setDay = async (day: string) => {
    await date.press('Enter')
    await calendar.getByRole('button', { name: day, exact: true }).press('Space')
  }
  await email.fill('person@badexample.test')
  await setDay('Wednesday, February 28, 2024')
  const attachment = preview.locator('input[type="file"]')
  await attachment.setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.alloc(2048) })
  await browserExpect(preview.getByText('photo.png', { exact: true })).toBeVisible()
  await submit.click()
  await browserExpect(preview.getByText('Use an email address from an approved domain.', { exact: true })).toBeVisible()
  await browserExpect(preview.getByText('Choose a date from 2024-02-29 to 2024-03-01.', { exact: true })).toBeVisible()
  await browserExpect(preview.getByText('Use an approved attachment type.', { exact: true })).toBeVisible()
  await browserExpect(preview.getByText('Use attachments no larger than 0.001 MiB each.', { exact: true })).toBeVisible()
  await email.fill('person@staff.example.test')
  await setDay('Thursday, February 29, 2024')
  await preview.getByRole('button', { name: 'Remove photo.png', exact: true }).click()
  await attachment.setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1024) })
  await browserExpect(preview.getByText('report.pdf', { exact: true })).toBeVisible()
  await submit.click()
  await browserExpect(preview.getByText('Test submission passed.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(draft.rev)
}

async function checkExpressionValidator(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  const [number, answer] = initial.schema.pages[0]?.children.map(id => initial.schema.nodes[id]) ?? []
  if (number?.kind !== 'field' || answer?.kind !== 'field') expect.unreachable('Expected two answer fields')
  await page.getByRole('tab', { name: 'Validation', exact: true }).click()
  await page.getByRole('button', { name: 'Add rule', exact: true }).press('Enter')
  await page.getByRole('menuitem', { name: 'Custom expression', exact: true }).press('Enter')
  const rule = page.getByRole('dialog', { name: 'Custom expression', exact: true })
  const passes = rule.getByRole('textbox', { name: 'Accept the answer when', exact: true })
  const save = rule.getByRole('button', { name: 'Save rule', exact: true })
  await browserExpect(rule.getByRole('switch', { name: 'Calculate from answers', exact: true })).toHaveCount(0)
  await passes.fill(number.key)
  await save.click()
  await browserExpect(rule.getByText('Use accessible fields and an expression that returns true or false.')).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev)
  const predicate = `${number.key} >= 2`
  const condition = `${number.key} > 0`
  const message = 'Request at least two units.'
  await passes.fill(predicate)
  await rule.getByRole('textbox', { name: 'Custom error message', exact: true }).fill(message)
  await rule.getByRole('button', { name: 'Validation condition', exact: true }).press('Enter')
  await rule.getByRole('textbox', { name: 'Run only when', exact: true }).fill(condition)
  await save.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[answer.id]).toMatchObject({ validations: [
    { id: 'core-validators/expr', params: { passes: { $expr: predicate } }, when: condition, message: { en: message } },
  ] })
  const draft = await savedEditorDraft(remote)
  expect(await remote.publishDraft({ expectedDraftRev: Number(draft.rev) }, 'expression-validation', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { pluginLock: { 'core-validators': validators.version } } })

  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const quantity = preview.getByRole('spinbutton', { name: 'Number', exact: true })
  const text = preview.getByRole('textbox', { name: 'Short text', exact: true })
  const error = preview.getByText(message, { exact: true })
  await quantity.fill('1')
  await text.fill('Server purchase')
  await text.press('Tab')
  await browserExpect(error).toBeVisible()
  await quantity.fill('2')
  await text.press('Tab')
  await browserExpect(error).toHaveCount(0)
  await quantity.fill('1')
  await text.press('Tab')
  await browserExpect(error).toBeVisible()
  await quantity.fill('0')
  await text.press('Tab')
  await browserExpect(error).toHaveCount(0)
  expect((await savedEditorDraft(remote)).rev).toBe(draft.rev)

  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await page.getByRole('tab', { name: 'Validation', exact: true }).click()
  await page.getByRole('button', { name: 'Remove Custom expression', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(draft.rev + 1n)
  await browserExpect(page.getByRole('button', { name: 'Edit Custom expression', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await browserExpect(page.getByRole('button', { name: 'Edit Custom expression', exact: true })).toBeVisible()
}

async function checkComputedField(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('button', { name: 'Add Computed value', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  const [number, result] = initial.schema.pages[0]?.children.map(id => initial.schema.nodes[id]) ?? []
  if (number?.kind !== 'field' || result?.kind !== 'field') expect.unreachable('Expected the number and computed fields')
  expect(result.logic?.value).toBe('null')
  const logic = page.getByRole('tab', { name: 'Logic', exact: true })
  await logic.click()
  const formula = page.getByRole('textbox', { name: 'Value formula', exact: true })
  const applyFormula = page.getByRole('button', { name: 'Save formula', exact: true })
  await formula.fill(`${result.key} + 1`)
  await applyFormula.click()
  await browserExpect(page.getByRole('alert')).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev)
  await formula.clear()
  await formula.press('Control+Space')
  await page.getByRole('menuitem', { name: `Number ${number.key}`, exact: true }).press('Enter')
  await browserExpect(formula).toHaveValue(number.key)
  await formula.fill(`${number.key} * 2`)
  await applyFormula.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).rev).toBe(initial.rev + 1n)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[result.id]?.logic?.value).toBe('null')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[result.id]?.logic?.value).toBe(`${number.key} * 2`)

  await page.getByRole('button', { name: 'Add Paragraph', exact: true }).press('Enter')
  const options = page.getByRole('tab', { name: 'Field options', exact: true })
  const applyOptions = page.getByRole('button', { name: 'Apply options', exact: true })
  await options.click()
  await page.getByRole('textbox', { name: 'Displayed text', exact: true }).fill(`Calculated total {{ ${result.key} }}`)
  await applyOptions.click()
  await browserExpect(saved).toBeVisible()
  const previewTab = page.getByRole('tab', { name: 'Preview', exact: true })
  const designTab = page.getByRole('tab', { name: 'Design', exact: true })
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const input = preview.getByRole('spinbutton', { name: 'Number', exact: true })
  const total = preview.getByRole('status', { name: 'Computed value', exact: true })
  await previewTab.click()
  await input.fill('7')
  await browserExpect(total).toHaveText('14')
  await browserExpect(preview.getByText('Calculated total 14', { exact: true })).toBeVisible()
  await input.fill('11')
  await browserExpect(total).toHaveText('22')

  await designTab.click()
  const card = canvas.locator(`[data-node-id="${result.id}"]`)
  const chooseDisplay = async (label: string) => {
    await card.click()
    await options.click()
    await page.getByRole('combobox', { name: 'Result display', exact: true }).press('Enter')
    await page.getByRole('option', { name: label, exact: true }).press('Enter')
    await applyOptions.click()
    await browserExpect(saved).toBeVisible()
  }
  await chooseDisplay('Numbers')
  await previewTab.click()
  await input.fill('1234')
  await browserExpect(total).toHaveText('2,468')
  await browserExpect(preview.getByText('Calculated total 2468', { exact: true })).toBeVisible()
  await designTab.click()
  await chooseDisplay('Hidden')
  await browserExpect(card).toBeVisible()
  await browserExpect(saved).toBeVisible()
  await previewTab.click()
  await input.fill('9')
  await browserExpect(total).toHaveCount(0)
  await browserExpect(preview.getByText('Calculated total 18', { exact: true })).toBeVisible()
  await designTab.click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await browserExpect(saved).toBeVisible()
  await previewTab.click()
  await input.fill('8')
  await browserExpect(total).toHaveText('16')
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { valid: true } })
  const draft = await savedEditorDraft(remote)
  expect(draft.schema.nodes[result.id]).toMatchObject({ props: { display: 'number' }, logic: { value: `${number.key} * 2` } })
  expect(await remote.publishDraft({ expectedDraftRev: Number(draft.rev) }, 'computed-fixture', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { pluginLock: { 'core-fields': fields.version } } })
}

async function checkFileField(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add File attachment', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('tab', { name: 'Field options', exact: true }).click()
  await page.getByRole('textbox', { name: 'Accepted file types', exact: true }).fill('.pdf, image/*')
  await page.getByRole('spinbutton', { name: 'Maximum files', exact: true }).fill('2')
  await page.getByRole('spinbutton', { name: 'Maximum size per file (MiB)', exact: true }).fill('1')
  await page.getByRole('button', { name: 'Apply options', exact: true }).click()
  await browserExpect(saved).toBeVisible()
  const draft = await savedEditorDraft(remote)
  const [field] = Object.values(draft.schema.nodes)
  expect(field).toMatchObject({ type: 'core-fields/file', props: { accept: ['.pdf', 'image/*'], maxFiles: 2, maxSizeMb: 1 } })
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  await page.getByRole('button', { name: 'Test form flow', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const uploads: string[] = []
  page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) uploads.push(request.method()) })
  const input = preview.locator('input[type="file"]')
  await browserExpect(input).toHaveAttribute('accept', '.pdf,image/*')
  await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('local test') })
  await browserExpect(preview.getByRole('alert')).toHaveText('The file type for notes.txt is unavailable.')
  await input.setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1_048_577) })
  await browserExpect(preview.getByRole('alert')).toHaveText('large.pdf is larger than 1 MiB.')
  await input.setInputFiles(['one.pdf', 'two.pdf', 'three.pdf'].map(name => ({
    name, mimeType: 'application/pdf', buffer: Buffer.from('local test'),
  })))
  await browserExpect(preview.getByRole('alert')).toHaveText('Attach up to 2 files.')
  await input.setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('local test') })
  await browserExpect(preview.getByText('report.pdf', { exact: true })).toBeVisible()
  const data = await page.evaluateHandle(() => {
    const { DataTransfer } = globalThis as unknown as BrowserClipboard
    const transfer = new DataTransfer()
    transfer.items.add(new File(['local preview'], 'scan.png', { type: 'image/png' }))
    return transfer
  })
  await preview.locator('[data-file-drop]').dispatchEvent('drop', { dataTransfer: data })
  await data.dispose()
  await browserExpect(preview.getByText('scan.png', { exact: true })).toBeVisible()
  await browserExpect(preview.getByRole('button', { name: 'Choose files', exact: true })).toHaveCount(0)
  await preview.getByRole('button', { name: 'Remove report.pdf', exact: true }).press('Enter')
  await browserExpect(preview.getByRole('button', { name: 'Choose files', exact: true })).toBeFocused()
  await browserExpect(preview.getByText('report.pdf', { exact: true })).toHaveCount(0)
  await preview.getByRole('button', { name: 'Test submission', exact: true }).click()
  await browserExpect(preview.getByText('Test submission passed.', { exact: true })).toBeVisible()
  expect(uploads).toEqual([])
  expect((await savedEditorDraft(remote)).rev).toBe(draft.rev)
}

async function checkImageField(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Image', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('tab', { name: 'Field options', exact: true }).click()
  await page.getByRole('spinbutton', { name: 'Longest edge in pixels', exact: true }).fill('60')
  const cropSetting = page.getByRole('combobox', { name: 'Crop images', exact: true })
  await cropSetting.press('Enter')
  await page.getByRole('option', { name: 'Custom ratio', exact: true }).press('Enter')
  await page.getByRole('spinbutton', { name: 'Width to height ratio', exact: true }).fill('0.01')
  const apply = page.getByRole('button', { name: 'Apply options', exact: true })
  await apply.click()
  await browserExpect(page.getByText('Enter a valid value for Crop images.', { exact: true })).toBeVisible()
  await cropSetting.press('Enter')
  await page.getByRole('option', { name: '1:1', exact: true }).press('Enter')
  await apply.click()
  await expect.poll(async () => Object.values((await savedEditorDraft(remote)).schema.nodes)[0]?.props)
    .toMatchObject({ maxDimension: 60, crop: { aspect: 1 } })
  await page.getByRole('button', { name: 'Add page', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.pages.length).toBe(2)
  const draft = await savedEditorDraft(remote)
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  await page.getByRole('button', { name: 'Test form flow', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const uploads: string[] = []
  page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) uploads.push(request.method()) })
  const input = preview.locator('input[type="file"]')
  await browserExpect(input).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp')
  await input.setInputFiles({ name: 'drawing.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg></svg>') })
  await browserExpect(preview.getByRole('alert')).toHaveText('The file type for drawing.svg is unavailable.')
  await input.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('invalid image') })
  await browserExpect(preview.getByRole('alert')).toHaveText('That image could not be opened or saved. Try another image.')
  const base64 = await preview.evaluate(element => {
    const sample = element.ownerDocument.createElement('canvas')
    sample.width = 300
    sample.height = 180
    const drawing = sample.getContext('2d')
    if (!drawing) throw new Error('Expected canvas fixture rendering')
    drawing.fillStyle = '#ff0000'
    drawing.fillRect(0, 0, 150, 180)
    drawing.fillStyle = '#0000ff'
    drawing.fillRect(150, 0, 150, 180)
    return sample.toDataURL('image/png').split(',')[1] ?? ''
  })
  const file = { name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') }
  const crop = page.getByRole('dialog', { name: 'Crop image', exact: true })
  const choose = preview.getByRole('button', { name: 'Choose image', exact: true })
  const thumbnail = preview.getByRole('img', { name: 'Preview of sample.png', exact: true })
  await input.setInputFiles(file)
  await browserExpect(crop).toBeVisible()
  const bounds = await crop.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  await page.keyboard.press('Escape')
  await browserExpect(crop).toHaveCount(0)
  await browserExpect(choose).toBeFocused()
  await browserExpect(thumbnail).toHaveCount(0)
  await input.setInputFiles(file)
  const zoom = crop.getByRole('slider', { name: 'Zoom', exact: true })
  await zoom.press('ArrowRight')
  await browserExpect(zoom).toHaveAttribute('aria-valuenow', '1.05')
  const horizontal = crop.getByRole('slider', { name: 'Horizontal position', exact: true })
  await horizontal.press('End')
  await browserExpect(horizontal).toHaveAttribute('aria-valuenow', '100')
  await crop.getByRole('button', { name: 'Use cropped image', exact: true }).press('Enter')
  await browserExpect(crop).toHaveCount(0)
  await browserExpect(thumbnail).toHaveAttribute('data-preview-width', '60')
  await browserExpect(thumbnail).toHaveAttribute('data-preview-height', '60')
  const centerPixel = await preview.evaluate(element => {
    const surface = element.querySelector('canvas[data-preview-width]')
    const view = element.ownerDocument.defaultView
    if (!view || !(surface instanceof view.HTMLCanvasElement)) throw new Error('Expected a rendered canvas preview')
    return Array.from(surface.getContext('2d')?.getImageData(48, 48, 1, 1).data ?? [])
  })
  expect(centerPixel).toEqual([0, 0, 255, 255])
  await preview.getByRole('button', { name: 'Continue', exact: true }).click()
  await browserExpect(thumbnail).toHaveCount(0)
  await preview.getByRole('button', { name: 'Back one page', exact: true }).click()
  await browserExpect(thumbnail).toHaveAttribute('data-preview-width', '60')
  await preview.getByRole('button', { name: 'Remove sample.png', exact: true }).press('Enter')
  await browserExpect(choose).toBeFocused()
  await browserExpect(thumbnail).toHaveCount(0)
  expect(uploads).toEqual([])
  expect((await savedEditorDraft(remote)).rev).toBe(draft.rev)
}

async function checkPreviewScenarios(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('button', { name: 'Add Email address', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const draft = await savedEditorDraft(remote)
  const previewTab = page.getByRole('tab', { name: 'Preview', exact: true })
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const input = preview.getByRole('textbox', { name: 'Short text', exact: true })
  const email = preview.getByRole('textbox', { name: 'Email address', exact: true })
  const data = preview.getByRole('button', { name: 'Test data', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Test data', exact: true })
  const name = dialog.getByRole('textbox', { name: 'Scenario name', exact: true })
  const save = dialog.getByRole('button', { name: 'Save current answers', exact: true })
  await previewTab.click()
  await input.fill('Laptop request')
  await email.fill('private-scenario-fixture@example.test')
  await data.press('Enter')
  await browserExpect(dialog.getByText('No saved scenarios', { exact: true })).toBeVisible()
  await name.fill('Operations')
  await save.click()
  await browserExpect(dialog.getByRole('status')).toHaveText('Test data saved.')
  const persisted = await page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith('wrongform.preview/v1/')).map(key => localStorage.getItem(key)))
  expect(persisted.join('')).toContain('Laptop request')
  expect(persisted.join('')).not.toContain('private-scenario-fixture@example.test')
  await name.fill('Operations')
  await save.click()
  await browserExpect(dialog.getByRole('alert')).toHaveText('A scenario already uses this name.')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await input.fill('Building pass')
  await data.click()
  await name.fill('Facilities')
  await save.click()
  await browserExpect(dialog.getByRole('listitem')).toHaveCount(2)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()

  await page.reload()
  await previewTab.click()
  await browserExpect(input).toHaveValue('')
  await data.click()
  await dialog.getByRole('button', { name: 'Load Operations', exact: true }).press('Enter')
  await browserExpect(input).toHaveValue('Laptop request')
  await browserExpect(email).toHaveValue('')
  await browserExpect(data).toBeFocused()
  await preview.getByRole('button', { name: 'Test form flow', exact: true }).click()
  await browserExpect(input).toHaveValue('Laptop request')
  await data.click()
  await dialog.getByRole('button', { name: 'Load Facilities', exact: true }).click()
  await browserExpect(input).toHaveValue('Building pass')
  await preview.getByRole('button', { name: 'Reset preview', exact: true }).click()
  await browserExpect(input).toHaveValue('')
  await page.setViewportSize({ width: 390, height: 844 })
  await data.click()
  await browserExpect(dialog.getByRole('listitem')).toHaveCount(2)
  const bounds = await dialog.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  expect((await savedEditorDraft(remote)).rev).toBe(draft.rev)
}

async function checkPreviewVisibility(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  for (const label of ['Number', 'Short text', 'Section', 'Long text']) {
    await page.getByRole('button', { name: `Add ${label}`, exact: true }).press('Enter')
    await browserExpect(saved).toBeVisible()
  }
  const initial = await savedEditorDraft(remote)
  const nodes = Object.values(initial.schema.nodes)
  const [number, short, long, section] = ['number', 'text', 'textarea', 'section']
    .map(type => nodes.find(node => node.type === `core-fields/${type}`))
  if (number?.kind !== 'field' || short?.kind !== 'field' || long?.kind !== 'field' || section?.kind !== 'section') {
    expect.unreachable('Expected preview fields and section')
  }
  expect(section.children).toContain(long.id)
  const conditions = [
    { node: short, source: `${number.key} >= 5 and ${number.key} < 20` },
    { node: section, source: `${number.key} >= 5` }, { node: long, source: 'true' },
  ]
  const update = await remote.submit({ txId: newId('tx'), baseRev: Number(initial.rev), source: 'user',
    ops: conditions.map(({ node, source }) => ({ opId: newId('op'),
      op: { kind: 'node.set', nodeId: node.id, path: ['logic', 'visible'], value: source },
    })),
  }, AbortSignal.timeout(10_000))
  expect(update).toMatchObject({ success: true, data: { rejected: [] } })
  await page.reload()
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const input = preview.getByRole('spinbutton', { name: 'Number', exact: true })
  const why = preview.getByRole('button', { name: 'Why?', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Field visibility', exact: true })
  const target = dialog.getByRole('combobox', { name: 'Field', exact: true })
  const choose = async (label: string) => {
    await target.press('Enter')
    await page.getByRole('option', { name: label, exact: true }).press('Enter')
  }
  await input.fill('3')
  await why.click()
  await choose('Long text')
  await browserExpect(dialog.getByText('Hidden', { exact: true })).toBeVisible()
  await browserExpect(dialog.getByText('The parent page or group is hidden.', { exact: true })).toBeVisible()
  await choose('Short text')
  await browserExpect(dialog.getByText('Hidden', { exact: true })).toBeVisible()
  await browserExpect(dialog.getByText('3', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Evaluation steps', exact: true }).click()
  await browserExpect(dialog.getByText('Skipped', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await browserExpect(why).toBeFocused()

  await input.fill('12')
  await browserExpect(preview.getByRole('textbox', { name: 'Long text', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await why.click()
  await browserExpect(target).toHaveText('Short text')
  await browserExpect(dialog.getByText('Visible', { exact: true })).toBeVisible()
  await browserExpect(dialog.getByText('12', { exact: true })).toBeVisible()
  const bounds = await dialog.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev + 3n)
}

async function checkFieldKey(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  const [number, text] = initial.schema.pages[0]?.children.map(id => initial.schema.nodes[id]) ?? []
  if (number?.kind !== 'field' || text?.kind !== 'field') expect.unreachable('Expected the number and text fields')
  const tested = Number(initial.rev) + 1
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(initial.rev), source: 'user',
    ops: [{ opId: newId('op'), op: { kind: 'node.set', nodeId: text.id, path: ['logic', 'visible'], value: `${number.key} > 3` } }],
  }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rev: tested, rejected: [] } })
  await page.reload()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  const release = page.getByRole('dialog', { name: 'Publish form', exact: true })
  await release.getByRole('button', { name: 'Publish version', exact: true }).click()
  const confirmation = release.getByRole('status').filter({ hasText: 'Version 1 published.' })
  await browserExpect(confirmation).toBeFocused()
  await browserExpect(release.getByRole('link', { name: 'Share', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await browserExpect(page.getByRole('button', { name: 'Publish', exact: true })).toBeFocused()
  await canvas.locator(`[data-node-id="${number.id}"]`).click()
  await page.getByRole('button', { name: 'Edit data key', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Edit data key', exact: true })
  const key = editor.getByRole('textbox', { name: 'Data key', exact: true })
  const save = editor.getByRole('button', { name: 'Save data key', exact: true })
  await browserExpect(editor.getByText('The next publication will use the replacement key.', { exact: true })).toBeVisible()
  await key.fill(text.key)
  await save.click()
  await browserExpect(editor.getByText('This data key is already used in this scope.', { exact: true })).toBeVisible()
  await key.fill('Invalid key')
  await save.click()
  await browserExpect(editor.getByText('Start with a lowercase letter. Use lowercase letters, digits and underscores.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(BigInt(tested))
  const replacement = 'requested_quantity'
  await key.fill(replacement)
  await save.click()
  await browserExpect(editor).toHaveCount(0)
  const expected = { [number.id]: { key: replacement }, [text.id]: { logic: { visible: `${replacement} > 3` } } }
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes).toMatchObject(expected)
  expect((await savedEditorDraft(remote)).rev).toBe(BigInt(tested + 2))
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes).toMatchObject({
    [number.id]: { key: number.key }, [text.id]: { logic: { visible: `${number.key} > 3` } },
  })
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes).toMatchObject(expected)
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const input = page.getByRole('spinbutton', { name: 'Number', exact: true })
  await input.fill('3')
  const dependent = page.getByRole('textbox', { name: 'Short text', exact: true })
  await browserExpect(dependent).toHaveCount(0)
  await input.fill('4')
  await browserExpect(dependent).toBeVisible()
  return { [number.id]: { key: number.key }, [text.id]: { logic: { visible: `${number.key} > 3` } } }
}

async function checkFieldType(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  const [text, number] = initial.schema.pages[0]?.children.map(id => initial.schema.nodes[id]) ?? []
  if (text?.kind !== 'field' || number?.kind !== 'field') expect.unreachable('Expected the text and number fields')
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(initial.rev), source: 'user', ops: [
    { opId: newId('op'), op: { kind: 'node.set', nodeId: text.id, path: ['props'], value: { maxLength: 24, mask: '##', transform: 'none' } } },
    { opId: newId('op'), op: { kind: 'node.set', nodeId: text.id, path: ['label', 'en'], value: 'Intake details' } },
    { opId: newId('op'), op: { kind: 'node.set', nodeId: text.id, path: ['layout', 'span'], value: 8 } },
    { opId: newId('op'), op: { kind: 'node.set', nodeId: number.id, path: ['logic', 'visible'], value: `${text.key} > "A"` } },
  ] }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  await page.reload()
  const card = canvas.locator(`[data-node-id="${text.id}"]`)
  await card.click()
  const open = page.getByRole('button', { name: 'Change field type', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Change field type', exact: true })
  const select = dialog.getByRole('combobox', { name: 'New field type', exact: true })
  const apply = dialog.getByRole('button', { name: 'Apply field type', exact: true })
  const choose = async (label: string) => {
    await open.click()
    await select.fill(label)
    await page.getByRole('option', { name: label, exact: true }).click()
    await apply.click()
  }
  const previous = await savedEditorDraft(remote)
  await choose('Long text')
  await browserExpect(dialog).toHaveCount(0)
  await browserExpect(open).toBeFocused()
  const expected = { type: 'core-fields/textarea', key: text.key, label: { en: 'Intake details' },
    layout: { span: 8 }, props: { rows: 4, autoGrow: false, maxLength: 24 } }
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[text.id]).toMatchObject(expected)
  const changed = await savedEditorDraft(remote)
  expect(changed.schema.nodes[text.id]?.props).toEqual(expected.props)
  expect(changed.rev).toBe(previous.rev + 1n)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[text.id]).toEqual(previous.schema.nodes[text.id])
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[text.id]).toEqual(changed.schema.nodes[text.id])
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const answer = page.getByRole('textbox', { name: 'Intake details', exact: true })
  await browserExpect(answer).toHaveAttribute('maxlength', '24')
  expect(await answer.evaluate(element => element.tagName)).toBe('TEXTAREA')

  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await card.click()
  const beforeFailure = await savedEditorDraft(remote)
  await choose('Number')
  await browserExpect(dialog.getByText('An existing rule needs this field’s current answer type.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(beforeFailure.rev)
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { valid: true } })
}

async function checkNodeSettings(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('button', { name: 'Add Long text', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  const [first, second] = initial.schema.pages[0]?.children.map(id => initial.schema.nodes[id]) ?? []
  if (first?.kind !== 'field' || second?.kind !== 'field') expect.unreachable('Expected two answer fields')
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(initial.rev), source: 'user', ops: [first, second].map(node => ({
    opId: newId('op'), op: { kind: 'node.set', nodeId: node.id, path: ['layout', 'span'], value: 6 },
  })) }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  await page.reload()
  const firstCard = canvas.getByRole('button', { name: 'Select Short text', exact: true })
  const card = canvas.getByRole('button', { name: 'Select Long text', exact: true })
  await card.click()
  const y = async (target: Locator) => (await target.boundingBox())?.y ?? expect.unreachable('Expected a rendered canvas control')
  expect(Math.abs(await y(card) - await y(firstCard))).toBeLessThan(12)
  const row = page.getByRole('switch', { name: 'Start on a new row', exact: true })
  await row.press('Space')
  await expect.poll(async () => await y(card) - await y(firstCard)).toBeGreaterThan(20)
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[second.id]?.layout.newRow).toBe(true)

  await page.getByRole('button', { name: 'Print', exact: true }).press('Enter')
  const label = page.getByRole('textbox', { name: 'Print label', exact: true })
  const apply = page.getByRole('button', { name: 'Apply print settings', exact: true })
  const before = (await savedEditorDraft(remote)).rev
  await page.getByRole('switch', { name: 'Hide in print', exact: true }).press('Space')
  await page.getByRole('switch', { name: 'Break before this item', exact: true }).press('Space')
  await page.getByRole('switch', { name: 'Keep together', exact: true }).press('Space')
  await label.fill('Notes for {{ missing_answer }}')
  await apply.click()
  await browserExpect(page.getByText('Fix the expression in the print label.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(before)
  const en = `Notes for {{ ${first.key} }}`
  await label.fill(en)
  await apply.click()
  const print = { hidden: true, pageBreakBefore: true, keepTogether: true, label: { en } }
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[second.id]?.print).toEqual(print)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[second.id]?.print).toBeUndefined()
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[second.id]?.print).toEqual(print)
  await browserExpect(card).toBeVisible()

  await page.getByRole('button', { name: 'Form settings', exact: true }).click()
  const languages = page.getByRole('dialog', { name: 'Form settings', exact: true })
  await languages.getByRole('tab', { name: 'Form languages', exact: true }).click()
  await languages.getByRole('combobox', { name: 'Language to add' }).press('Enter')
  await page.getByRole('option', { name: 'Türkçe', exact: true }).press('Enter')
  await languages.getByRole('button', { name: 'Add language', exact: true }).click()
  await languages.getByRole('tab', { name: 'Translations', exact: true }).press('Enter')
  await languages.getByRole('button', { name: /Long text Print label/u }).press('Enter')
  const translated = languages.getByRole('textbox', { name: 'Türkçe', exact: true })
  const saveTranslation = languages.getByRole('button', { name: 'Save translation', exact: true })
  await browserExpect(languages.getByRole('textbox', { name: 'English', exact: true })).toHaveValue(en)
  await translated.fill('Notlar {{ eksik }}')
  await saveTranslation.click()
  await browserExpect(languages.getByText('Fix the expression in the print label.', { exact: true })).toBeVisible()
  const tr = `{{ ${first.key} }} için notlar`
  await translated.fill(tr)
  await saveTranslation.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[second.id]?.print?.label).toEqual({ en, tr })
  await page.keyboard.press('Escape')
  await label.fill('')
  await apply.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[second.id]?.print?.label).toEqual({ en: '', tr })

  await page.setViewportSize({ width: 390, height: 844 })
  await browserExpect(page.getByRole('button', { name: 'Field settings', exact: true })).toBeVisible()
  await card.press('Enter')
  const inspector = page.getByRole('dialog', { name: 'Field settings', exact: true })
  await inspector.getByRole('button', { name: 'Advanced', exact: true }).press('Enter')
  await browserExpect(inspector.getByText(second.id, { exact: true })).toBeVisible()
  await inspector.getByRole('switch', { name: 'Mark as sensitive', exact: true }).press('Space')
  await inspector.getByRole('switch', { name: 'Exclude from analytics', exact: true }).press('Space')
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[second.id]).toMatchObject({
    sensitive: true, analytics: { exclude: true }, print: { ...print, label: { en: '', tr } }, layout: { newRow: true },
  })
  const bounds = await inspector.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Add Divider', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Advanced', exact: true }).press('Enter')
  await browserExpect(page.getByRole('switch', { name: 'Mark as sensitive', exact: true })).toHaveCount(0)
  await browserExpect(page.getByRole('switch', { name: 'Exclude from analytics', exact: true })).toHaveCount(0)
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { valid: true } })
}

async function checkSignatureField(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Signature', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  const field = Object.values(initial.schema.nodes).find(node => node.type === 'core-fields/signature') ?? expect.unreachable()
  expect(field).toMatchObject({ sensitive: true, props: { penColor: '#17223a', requireDrawn: false } })
  const options = page.getByRole('tab', { name: 'Field options', exact: true })
  const apply = page.getByRole('button', { name: 'Apply options', exact: true })
  await options.click()
  await page.getByRole('textbox', { name: 'Pen color', exact: true }).fill('#144d9a')
  await apply.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.props.penColor).toBe('#144d9a')
  await page.getByRole('button', { name: 'Add page', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.pages.length).toBe(2)
  const previewTab = page.getByRole('tab', { name: 'Preview', exact: true })
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const continueButton = preview.getByRole('button', { name: 'Continue', exact: true })
  await previewTab.click()
  await preview.getByRole('button', { name: 'Test form flow', exact: true }).click()
  const changes: string[] = []
  function record(request: { method(): string }) { if (!['GET', 'HEAD'].includes(request.method())) changes.push(request.method()) }
  page.on('request', record)
  const open = preview.getByRole('button', { name: 'Add signature', exact: true })
  const replace = preview.getByRole('button', { name: 'Replace signature', exact: true })
  const add = page.getByRole('dialog', { name: 'Add signature', exact: true })
  const edit = page.getByRole('dialog', { name: 'Replace signature', exact: true })
  const name = add.getByRole('textbox', { name: 'Full name', exact: true })
  const erased = preview.getByRole('button', { name: 'Remove signature', exact: true })
  const thumbnail = preview.getByRole('img', { name: 'Saved signature', exact: true })
  const image = async () => thumbnail.evaluate(element => {
    const view = element.ownerDocument.defaultView
    if (!view || !(element instanceof view.HTMLCanvasElement)) throw new Error('Expected the saved signature canvas')
    return element.toDataURL()
  })

  await open.press('Enter')
  const submit = add.getByRole('button', { name: 'Save signature', exact: true })
  await browserExpect(submit).toBeDisabled()
  await add.getByRole('tab', { name: 'Type name', exact: true }).press('Enter')
  await name.fill('Taylor Test')
  await add.getByRole('tab', { name: 'Draw', exact: true }).press('Enter')
  await add.getByRole('tab', { name: 'Type name', exact: true }).press('Enter')
  await browserExpect(name).toHaveValue('Taylor Test')
  await submit.click()
  await browserExpect(add).toHaveCount(0)
  await browserExpect(thumbnail).toHaveAttribute('data-preview-width', '720')
  const typed = await image()
  await continueButton.click()
  await browserExpect(thumbnail).toHaveCount(0)
  await preview.getByRole('button', { name: 'Back one page', exact: true }).click()
  await browserExpect(thumbnail).toHaveAttribute('data-preview-width', '720')
  expect(await image()).toBe(typed)

  await replace.click()
  const keyboardPad = edit.getByRole('img', { name: 'Signature drawing area', exact: true })
  await keyboardPad.press('Space')
  await keyboardPad.press('ArrowRight')
  await keyboardPad.press('ArrowDown')
  await keyboardPad.press('Space')
  const saveDrawing = edit.getByRole('button', { name: 'Save signature', exact: true })
  await browserExpect(saveDrawing).toBeEnabled()
  await edit.getByRole('button', { name: 'Undo stroke', exact: true }).press('Enter')
  await browserExpect(saveDrawing).toBeDisabled()
  const pointer = await center(keyboardPad)
  await page.mouse.move(pointer.x - 25, pointer.y - 20)
  await page.mouse.down()
  await page.mouse.move(pointer.x + 20, pointer.y + 10, { steps: 4 })
  await page.mouse.up()
  await browserExpect(saveDrawing).toBeEnabled()
  await edit.getByRole('button', { name: 'Cancel', exact: true }).click()
  await browserExpect(replace).toBeFocused()
  expect(await image()).toBe(typed)
  await erased.click()
  await browserExpect(thumbnail).toHaveCount(0)
  expect(changes).toEqual([])
  page.off('request', record)

  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await page.getByRole('button', { name: 'Page 1', exact: true }).click()
  await canvas.getByRole('button', { name: 'Select Signature', exact: true }).click()
  await options.click()
  await page.getByRole('switch', { name: 'Require drawing', exact: true }).press('Space')
  await apply.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.props.requireDrawn).toBe(true)
  const drafted = await savedEditorDraft(remote)
  await previewTab.click()
  await page.setViewportSize({ width: 390, height: 844 })
  await open.click()
  await browserExpect(add.getByRole('tab', { name: 'Type name', exact: true })).toHaveCount(0)
  const bounds = await add.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  const touchPad = await center(add.getByRole('img', { name: 'Signature drawing area', exact: true }))
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchPad.x - 16, y: touchPad.y - 14 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchPad.x + 12, y: touchPad.y + 9 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally { await cdp.detach() }
  await browserExpect(submit).toBeEnabled()
  await submit.click()
  await browserExpect(thumbnail).toHaveAttribute('data-preview-width', '720')
  expect(await image()).not.toBe(typed)
  expect((await savedEditorDraft(remote)).rev).toBe(drafted.rev)
}

async function checkDrawingField(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Drawing', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  const initial = await savedEditorDraft(remote)
  const field = Object.values(initial.schema.nodes).find(node => node.type === 'core-fields/drawing') ?? expect.unreachable()
  await page.getByRole('tab', { name: 'Field options', exact: true }).click()
  const width = page.getByRole('spinbutton', { name: 'Canvas width (px)', exact: true })
  const height = page.getByRole('spinbutton', { name: 'Canvas height (px)', exact: true })
  const apply = page.getByRole('button', { name: 'Apply options', exact: true })
  await width.fill('63')
  await apply.click()
  await browserExpect(width).toHaveValue('63')
  await browserExpect(page.getByRole('alert')).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(initial.rev)
  await width.fill('560')
  await height.fill('280')
  await apply.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.props).toEqual({ width: 560, height: 280 })
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.props).toEqual(field.props)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.props).toEqual({ width: 560, height: 280 })
  await page.getByRole('button', { name: 'Add page', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.pages.length).toBe(2)
  const drafted = await savedEditorDraft(remote)
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  await preview.getByRole('button', { name: 'Test form flow', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const changes: string[] = []
  page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) changes.push(request.method()) })
  await preview.getByRole('button', { name: 'Add drawing', exact: true }).press('Enter')
  const drawing = page.getByRole('dialog', { name: 'Add drawing', exact: true })
  const pad = drawing.getByRole('img', { name: 'Drawing area', exact: true })
  const bounds = await drawing.boundingBox()
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true)
  await browserExpect(pad).toHaveAttribute('width', '560')
  await pad.press('Space')
  await pad.press('Shift+ArrowLeft')
  await pad.press('Shift+ArrowUp')
  await pad.press('Space')
  const save = drawing.getByRole('button', { name: 'Save drawing', exact: true })
  await browserExpect(save).toBeEnabled()
  await drawing.getByRole('button', { name: 'Clear drawing', exact: true }).press('Enter')
  await browserExpect(save).toBeDisabled()
  await pad.press('Space')
  await pad.press('Shift+ArrowRight')
  await save.click()
  const thumbnail = preview.getByRole('img', { name: 'Saved drawing', exact: true })
  await browserExpect(thumbnail).toHaveAttribute('data-preview-width', '560')
  await browserExpect(thumbnail).toHaveAttribute('data-preview-height', '280')
  await preview.getByRole('button', { name: 'Continue', exact: true }).click()
  await browserExpect(thumbnail).toHaveCount(0)
  await preview.getByRole('button', { name: 'Back one page', exact: true }).click()
  await browserExpect(thumbnail).toHaveAttribute('data-preview-height', '280')
  await preview.getByRole('button', { name: 'Remove drawing', exact: true }).click()
  await browserExpect(preview.getByRole('button', { name: 'Add drawing', exact: true })).toBeFocused()
  expect(changes).toEqual([])
  expect((await savedEditorDraft(remote)).rev).toBe(drafted.rev)
}

async function checkAddressField(page: Page, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  await page.getByRole('button', { name: 'Add Address', exact: true }).press('Enter')
  await browserExpect(saved).toBeVisible()
  await page.getByRole('tab', { name: 'Field options', exact: true }).click()
  const initial = await savedEditorDraft(remote)
  const field = Object.values(initial.schema.nodes).find(node => node.type === 'core-fields/address') ?? expect.unreachable()
  expect(field).toMatchObject({ sensitive: true, props: { countries: [], useAddressOptions: true } })
  const fixed = page.getByRole('combobox', { name: 'Fixed country', exact: true })
  await fixed.press('Enter')
  const turkey = /T(?:ü|u)rk(?:iye|ey)/iu
  await page.getByRole('option', { name: turkey }).press('Enter')
  const apply = page.getByRole('button', { name: 'Apply options', exact: true })
  await apply.click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.props).toMatchObject({ country: 'TR' })
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const country = preview.getByRole('combobox', { name: 'Country or territory', exact: true })
  await browserExpect(country).toHaveCount(0)
  await browserExpect(preview.getByRole('textbox', { name: 'District', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await page.getByRole('tab', { name: 'Field options', exact: true }).click()
  await fixed.press('Enter')
  await page.getByRole('option', { name: 'Let respondents choose', exact: true }).press('Enter')
  const allowed = page.getByRole('combobox', { name: 'Allowed address countries', exact: true })
  await browserExpect(fixed).toBeFocused()
  await allowed.fill('United')
  await page.getByRole('option', { name: 'United States', exact: true }).click()
  await allowed.fill('T')
  await page.getByRole('option', { name: turkey }).click()
  await apply.click()
  const expected = { countries: ['US', 'TR'], useAddressOptions: true }
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[field.id]?.props).toEqual(expected)
  const drafted = await savedEditorDraft(remote)
  expect(await remote.publishDraft({ expectedDraftRev: Number(drafted.rev) }, 'regional-address', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { pluginLock: { 'locale-en': localeDefaults.version } } })

  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  await preview.getByRole('button', { name: 'Test form flow', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await country.click()
  await page.getByRole('option', { name: turkey }).press('Enter')
  const neighborhood = preview.getByRole('textbox', { name: 'Neighborhood or village', exact: true })
  const street = preview.getByRole('textbox', { name: 'Street address', exact: true })
  await neighborhood.fill('Example')
  await street.fill('Example Road 12')
  await preview.getByRole('textbox', { name: 'District', exact: true }).fill('Sample District')
  await preview.getByRole('textbox', { name: 'Province', exact: true }).fill('Sample Province')
  const submit = preview.getByRole('button', { name: 'Test submission', exact: true })
  await preview.getByRole('textbox', { name: 'Postal code', exact: true }).fill('1234')
  await submit.click()
  await browserExpect(preview.getByText('Enter a valid value for Postal code.', { exact: true })).toBeVisible()
  await country.click()
  await page.getByRole('option', { name: 'United States', exact: true }).press('Enter')
  await browserExpect(neighborhood).toHaveCount(0)
  await browserExpect(street).toHaveValue('')
  await street.fill('12 Example Road')
  await preview.getByRole('textbox', { name: 'City', exact: true }).fill('Example City')
  const state = preview.getByRole('combobox', { name: 'State', exact: true })
  await state.click()
  await browserExpect(state).toBeFocused()
  await page.keyboard.type('New York')
  const states = preview.getByRole('listbox', { name: 'State', exact: true })
  const newYork = states.getByRole('option', { name: 'New York', exact: true })
  await browserExpect(states.getByRole('option')).toHaveText(['New York'])
  await page.keyboard.press('ArrowDown')
  await browserExpect(newYork).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await browserExpect(state).toHaveValue('New York')
  await preview.getByRole('textbox', { name: 'ZIP code', exact: true }).fill('12345-1234')
  expect(await preview.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await submit.click()
  await browserExpect(preview.getByText('Test submission passed.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(drafted.rev)
  const revision = (await savedEditorDraft(remote)).rev
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(revision), source: 'user', ops: [{ opId: newId('op'), op: {
    kind: 'node.set', nodeId: field.id, path: ['props'], value: { country: 'ZZ', countries: [] },
  } }] }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  expect(await remote.checkDraft(AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: {
    valid: false, issues: expect.arrayContaining([expect.objectContaining({ code: 'core-fields.address_format_unavailable',
      path: ['nodes', field.id, 'props', 'country'] })]),
  } })
}

async function checkHiddenField(page: Page, canvas: Locator, saved: Locator, remote: ReturnType<typeof createHttpBuilderTransport>) {
  page.setDefaultTimeout(7500)
  for (const label of ['Short text', 'Hidden value', 'Paragraph']) {
    await page.getByRole('button', { name: `Add ${label}`, exact: true }).press('Enter')
    await browserExpect(saved).toBeVisible()
  }
  const initial = await savedEditorDraft(remote)
  const [text, hidden, output] = initial.schema.pages[0]?.children.map(id => initial.schema.nodes[id]) ?? []
  if (text?.kind !== 'field' || hidden?.kind !== 'field' || output?.kind !== 'display') expect.unreachable('Expected source, hidden answer and result')
  expect(hidden).toMatchObject({ type: 'core-fields/hidden', props: { source: 'expr' }, logic: { value: 'null' } })
  expect(await remote.submit({ txId: newId('tx'), baseRev: Number(initial.rev), source: 'user', ops: [{ opId: newId('op'), op: {
    kind: 'node.set', nodeId: output.id, path: ['props', 'text'], value: { en: `Reference {{ ${hidden.key} }}` },
  } }] }, AbortSignal.timeout(10_000))).toMatchObject({ success: true, data: { rejected: [] } })
  await page.reload()
  const select = canvas.getByRole('button', { name: 'Select Hidden value', exact: true })
  const logic = page.getByRole('tab', { name: 'Logic', exact: true })
  const options = page.getByRole('tab', { name: 'Field options', exact: true })
  const formula = page.getByRole('textbox', { name: 'Value formula', exact: true })
  await select.click()
  await logic.click()
  await formula.fill(text.key)
  await page.getByRole('button', { name: 'Save formula', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[hidden.id]?.logic?.value).toBe(text.key)
  const previewTab = page.getByRole('tab', { name: 'Preview', exact: true })
  const preview = page.getByRole('tabpanel', { name: 'Preview', exact: true })
  const design = page.getByRole('tab', { name: 'Design', exact: true })
  await previewTab.click()
  await preview.getByRole('textbox', { name: 'Short text', exact: true }).fill('Reference A')
  await browserExpect(preview.getByText('Reference Reference A', { exact: true })).toBeVisible()
  await browserExpect(preview.getByText('Hidden value', { exact: true })).toHaveCount(0)
  await design.click()
  await select.click()
  await options.click()
  const source = page.getByRole('combobox', { name: 'Value source', exact: true })
  const apply = page.getByRole('button', { name: 'Apply options', exact: true })
  const param = page.getByRole('textbox', { name: 'Link parameter', exact: true })
  const before = (await savedEditorDraft(remote)).rev
  await source.press('Enter')
  await page.getByRole('option', { name: 'Allowed URL parameter', exact: true }).press('Enter')
  await apply.click()
  await browserExpect(page.getByText('Enter a parameter key for the selected source.', { exact: true })).toBeVisible()
  expect((await savedEditorDraft(remote)).rev).toBe(before)
  await param.fill('campaign')
  await apply.click()
  const applied = { props: { source: 'url', param: 'campaign' }, logic: { value: '$link.url.campaign' } }
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[hidden.id]).toMatchObject(applied)
  await logic.click()
  await browserExpect(formula).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[hidden.id]).toMatchObject({
    props: { source: 'expr' }, logic: { value: text.key },
  })
  await page.getByRole('button', { name: 'Calculation', exact: true }).click()
  await browserExpect(formula).toHaveValue(text.key)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect.poll(async () => (await savedEditorDraft(remote)).schema.nodes[hidden.id]).toMatchObject(applied)
  const ready = await savedEditorDraft(remote)
  expect(await remote.publishDraft({ expectedDraftRev: Number(ready.rev) }, 'managed-hidden-value', AbortSignal.timeout(10_000)))
    .toMatchObject({ success: true, data: { pluginLock: { 'core-fields': fields.version } } })
}

async function checkFormSharing(page: Page, formId: string, origin: string) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('link', { name: 'Realtime form', exact: true }).click()
  const share = page.getByRole('button', { name: 'Share', exact: true })
  await share.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Share form' })
  const publicUrl = origin + '/f/realtime-test/realtime-form'
  const publicSection = panel.getByRole('region', { name: 'Public link' })
  await browserExpect(panel.getByText('Publish this form to start accepting responses.')).toBeVisible()
  await browserExpect(panel.getByRole('textbox', { name: 'Link address' })).toHaveValue(publicUrl)
  await panel.getByRole('button', { name: 'Copy link' }).click()
  await browserExpect(panel.getByRole('status')).toHaveText('Link copied')
  expect(await page.evaluate(() => {
    const browser = navigator as unknown as { clipboard: { readText(): Promise<string> } }
    return browser.clipboard.readText()
  })).toBe(publicUrl)
  await panel.getByRole('button', { name: 'Show QR code' }).click()
  const qr = panel.getByRole('img', { name: 'QR code for the link' })
  await browserExpect(qr).toBeVisible()
  expect(await qr.evaluate(node => {
    const canvas = node as unknown as {
      getContext(kind: '2d'): { getImageData(x: number, y: number, width: number, height: number): { data: Uint8ClampedArray } } | null
    }
    const context = canvas.getContext('2d')
    return context !== null && context.getImageData(16, 16, 1, 1).data[0] === 0 &&
      context.getImageData(0, 0, 1, 1).data[0] === 255
  })).toBe(true)
  expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)

  await publicSection.getByRole('button', { name: 'Pause link' }).click()
  await browserExpect(publicSection.getByText('Paused', { exact: true })).toBeVisible()
  await publicSection.getByRole('button', { name: 'Enable link' }).click()
  await browserExpect(publicSection.getByText('Enabled', { exact: true })).toBeVisible()
  await publicSection.getByRole('button', { name: 'Link settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Link settings' })
  await settings.getByRole('spinbutton', { name: 'Response limit' }).fill('12')
  await settings.getByRole('button', { name: 'Save' }).click()
  await browserExpect(publicSection.getByText('0 / 12 responses')).toBeVisible()

  await panel.getByRole('button', { name: 'Create a link' }).click()
  const create = page.getByRole('dialog', { name: 'Create a link' })
  await create.getByRole('button', { name: 'Create link', exact: true }).click()
  const issued = create.getByRole('textbox', { name: 'Link address' })
  await browserExpect(issued).toHaveValue(/\/l\/[A-Za-z0-9_-]{43}$/u)
  await browserExpect(issued).toBeFocused()
  const tokenUrl = await issued.inputValue()
  await create.getByRole('button', { name: 'Done' }).press('Enter')
  await browserExpect(create).toBeHidden()
  await browserExpect(panel.getByRole('textbox', { name: 'Link address' })).toHaveValue(publicUrl)
  const singleUse = panel.getByRole('listitem').filter({ hasText: 'Single use' })
  await browserExpect(singleUse.getByText('0 / 1 responses')).toBeVisible()
  await singleUse.getByRole('button', { name: 'Revoke' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Revoke link?' })
  await confirm.getByRole('button', { name: 'Revoke' }).press('Enter')
  await browserExpect(singleUse.getByText('Revoked', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await browserExpect(panel).toBeHidden()
  await browserExpect(share).toBeFocused()
  const inputs = await page.locator('input').all()
  expect(await Promise.all(inputs.map(input => input.inputValue()))).not.toContain(tokenUrl)

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('link', { name: 'Open editor' }).click()
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  const publish = page.getByRole('button', { name: 'Publish', exact: true })
  await browserExpect(publish).toBeEnabled()
  await publish.click()
  const publication = page.getByRole('dialog', { name: 'Publish form' })
  await publication.getByRole('button', { name: 'Publish version' }).click()
  await browserExpect(publication.getByRole('status').filter({ hasText: /Version \d+ published\./u })).toBeFocused()
  await page.keyboard.press('Tab')
  const sharePublished = publication.getByRole('link', { name: 'Share', exact: true })
  await browserExpect(sharePublished).toBeFocused()
  await page.keyboard.press('Enter')
  await browserExpect(page).toHaveURL(origin + '/admin/forms/' + formId + '?share=1')
  await browserExpect(panel.getByRole('textbox', { name: 'Link address' })).toHaveValue(publicUrl)
  await browserExpect(panel.getByText('Publish this form to start accepting responses.')).toHaveCount(0)
}

async function checkBulkSharing(page: Page, origin: string) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('link', { name: 'Realtime form', exact: true }).click()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const share = page.getByRole('dialog', { name: 'Share form' })
  await share.getByRole('button', { name: 'Import recipients' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Import recipients' })
  const file = dialog.getByLabel('Recipient file')
  const send = dialog.getByRole('switch', { name: 'Email the links to recipients' })
  await browserExpect(send).toHaveAttribute('aria-checked', 'false')
  await file.setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from('email,name\r\nfirst@example.test,=2+2\r\nsecond@example.test,Sam\r\n') })
  await dialog.getByRole('button', { name: 'Create personal links' }).click()
  await browserExpect(dialog.getByRole('status')).toHaveText('2 personal links ready')
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download CSV' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('form-links.csv')
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv).toContain('"email","name","url","delivery"\r\n')
  expect(csv).toContain(`"first@example.test","'=2+2","${origin}/l/`)
  expect(csv.match(/\/l\/[A-Za-z0-9_-]{43}/gu)).toHaveLength(2)
  await dialog.getByRole('button', { name: 'Done' }).press('Enter')
  await browserExpect(dialog).toBeHidden()

  await share.getByRole('button', { name: 'Import recipients' }).click()
  await file.setInputFiles({ name: 'people.json', mimeType: 'application/json', buffer: Buffer.from('[{"email":"third@example.test"}]') })
  await dialog.getByRole('button', { name: 'Create personal links' }).click()
  await browserExpect(dialog.getByRole('status')).toHaveText('1 personal link ready')
  await browserExpect(dialog.getByText('third@example.test')).toBeVisible()
}

async function stallEditorStartup(page: Page, address: string, asset: string | RegExp, message: string) {
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const stall = async (route: Route) => {
    await gate
    await route.continue().catch(() => undefined)
  }
  await page.route(asset, stall)
  try {
    const requested = page.waitForRequest(asset)
    await page.goto(address, { waitUntil: 'commit' })
    await requested
    await page.clock.fastForward(16_000)
    await browserExpect(page.getByRole('alert')).toContainText(message)
  } finally {
    release()
    await page.unroute(asset, stall)
  }
  await browserExpect(page.getByRole('alert')).toContainText(message)
}

const scriptStartupStalls = [
  [/\/draft\/preview-functions\?rev=\d+$/u, 'The form scripts could not be loaded.'],
  [/\.wasm(?:\?.*)?$/u, 'The script runtime could not be started.'],
] as const

async function checkFullPreview(page: Page, pool: DatabasePool, origin: string, tenantId: string, formId: string, mode: 'production' | 'vite') {
  const builder = `/admin/forms/${formId}/builder`
  const preview = builder + '/preview'
  const sandboxRequests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('.wasm')) sandboxRequests.push(request.url())
  })
  const open = async () => {
    await page.goto(origin + builder)
    await page.getByRole('tab', { name: 'Preview', exact: true }).click()
    const link = page.getByRole('link', { name: 'Open full preview', exact: true })
    await browserExpect(link).toHaveAttribute('href', preview)
    const [document] = await Promise.all([page.waitForNavigation(), link.click()])
    expect(new URL(page.url()).pathname).toBe(preview)
    return document?.headers()['content-security-policy']
  }
  const plain = await open()
  await browserExpect(page.getByRole('heading', { name: 'Realtime form', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Test submission', exact: true }).click()
  await browserExpect(page.getByText('Test submission passed.', { exact: true })).toBeVisible()
  expect(sandboxRequests).toEqual([])
  if (mode === 'production') expect(plain).not.toContain('wasm-unsafe-eval')

  await page.routeWebSocket('**/api/v1/realtime', socket => socket.close())
  const ops = '**/api/v1/forms/' + formId + '/ops'
  let releaseSave = () => {}
  const holdSave = new Promise<void>(resolve => { releaseSave = resolve })
  await page.route(ops, async route => {
    if (route.request().method() === 'POST') await holdSave
    await route.continue()
  })
  try {
    await page.goto(origin + builder)
    await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
    await page.getByRole('tab', { name: 'Preview', exact: true }).click()
    await browserExpect(page.getByRole('button', { name: 'Open full preview', exact: true })).toBeDisabled()
    releaseSave()
    await browserExpect(page.getByRole('link', { name: 'Open full preview', exact: true })).toBeVisible()
  } finally {
    releaseSave()
    await page.unroute(ops)
  }

  const scriptId = newId('tsc')
  const source = 'export default function (args) { return args[0] + args[1] === 42 }'
  await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
    SELECT $3, tenant_id, 'function', 'preview_visible', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`,
  [tenantId, formId, scriptId])
  await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
    SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2`,
  [tenantId, scriptId, source, createHash('sha256').update(source).digest('hex')])
  await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, scriptId])
  const validator = newId('tsc')
  const validatorSource = 'export default ({ value }) => value === "Accepted"'
  await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
    SELECT $3, tenant_id, 'validator', 'preview_visible', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, validator])
  await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
    SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2`,
  [tenantId, validator, validatorSource, createHash('sha256').update(validatorSource).digest('hex')])
  await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, validator])
  const blank = emptySchema('en')
  const node = newId('nd')
  await pool.query('UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, {
    ...blank, pages: blank.pages.map(item => ({ ...item, title: { en: 'Script enabled this page' },
      visible: 'tenant.preview_visible(20, 22) == true', children: [node] })),
    nodes: { [node]: { id: node, kind: 'field', key: 'preview_answer', type: 'core-fields/text', typeVersion: 1, props: {},
      layout: { span: 12 }, label: { en: 'Preview answer' }, validations: [{ id: 'tenant/preview_visible', message: { en: 'Enter the accepted answer.' } }] } },
  }])
  const scripted = await open()
  if (mode === 'production') expect(scripted).toContain("'wasm-unsafe-eval'")
  await browserExpect(page.getByRole('heading', { name: 'Script enabled this page', exact: true })).toBeVisible()
  expect(sandboxRequests.length).toBeGreaterThan(0)
  const answer = page.getByRole('textbox', { name: 'Preview answer', exact: true })
  const testSubmission = page.getByRole('button', { name: 'Test submission', exact: true })
  await answer.fill('Rejected')
  await testSubmission.click()
  await browserExpect(page.getByText('Enter the accepted answer.', { exact: true })).toBeVisible()
  await answer.fill('Accepted')
  await testSubmission.click()
  await browserExpect(page.getByText('Test submission passed.', { exact: true })).toBeVisible()
  if (mode === 'production') {
    const revision = () => pool.query('SELECT draft_rev::text AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const before = await revision()
    await page.clock.install()
    for (const [asset, message] of scriptStartupStalls) {
      await stallEditorStartup(page, origin + preview, asset, message)
      await browserExpect(answer).toHaveCount(0)
      await page.getByRole('button', { name: 'Reopen editor', exact: true }).click()
      await browserExpect(answer).toBeVisible()
    }
    expect(await revision()).toEqual(before)
  }
  expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])).toEqual([])
}

async function checkTenantValidatorAuthoring(page: Page, pool: DatabasePool, origin: string, tenantId: string, formId: string) {
  page.setDefaultTimeout(10_000)
  const scriptId = newId('tsc')
  const validatorSource = 'export default ({ value, params }) => value === params.allowed'
  await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
    SELECT $3, tenant_id, 'validator', 'answer_guard', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, scriptId])
  await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
    SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2`,
  [tenantId, scriptId, validatorSource, createHash('sha256').update(validatorSource).digest('hex')])
  await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, scriptId])
  const builder = `/admin/forms/${formId}/builder`
  await page.goto(origin + builder)
  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
  await page.getByRole('tab', { name: 'Validation', exact: true }).click()
  await page.getByRole('button', { name: 'Add rule', exact: true }).press('Enter')
  await page.getByRole('menuitem', { name: 'answer_guard', exact: true }).press('Enter')
  const rule = page.getByRole('dialog', { name: 'answer_guard', exact: true })
  const parameters = rule.getByRole('textbox', { name: 'Parameters (JSON)', exact: true })
  await parameters.fill('["invalid"]')
  await rule.getByRole('button', { name: 'Save rule', exact: true }).click()
  await browserExpect(rule.getByRole('alert')).toHaveText('Enter a JSON object for the rule parameters.')
  await parameters.fill('{"allowed":"Accepted"}')
  await rule.getByRole('textbox', { name: 'Custom error message', exact: true }).fill('Enter the accepted answer.')
  await rule.getByRole('button', { name: 'Save rule', exact: true }).click()
  await browserExpect(rule).toHaveCount(0)
  await expect.poll(() => pool.query(`
    SELECT node.value->'validations' AS rules FROM core.forms f, jsonb_each(f.draft_schema->'nodes') node
    WHERE f.tenant_id = $1 AND f.id = $2 AND node.value->>'kind' = 'field'
  `, [tenantId, formId])).toEqual([{ rules: [
    { id: 'tenant/answer_guard', params: { allowed: 'Accepted' }, message: { en: 'Enter the accepted answer.' } },
  ] }])
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  await page.getByRole('link', { name: 'Open full preview', exact: true }).click()
  await page.waitForURL(origin + builder + '/preview')
  const answer = page.getByRole('textbox', { name: 'Short text', exact: true })
  const testSubmission = page.getByRole('button', { name: 'Test submission', exact: true })
  await answer.fill('Rejected')
  await testSubmission.click()
  await browserExpect(page.getByText('Enter the accepted answer.', { exact: true })).toBeVisible()
  await answer.fill('Accepted')
  await testSubmission.click()
  await browserExpect(page.getByText('Test submission passed.', { exact: true })).toBeVisible()
}

async function checkScriptedResponseEditor(page: Page, pool: DatabasePool, origin: string, tenantId: string, formId: string, mode: 'production' | 'vite') {
  const id = newId('sub')
  const version = newId('fv')
  const newer = newId('fv')
  const script = newId('tsc')
  const source = 'export default () => true'
  const hashes = [source, 'export default () => false'].map(value => createHash('sha256').update(value).digest('hex'))
  await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
    SELECT $3, tenant_id, 'function', 'answer_visible', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, script])
  await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
    SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
    UNION ALL SELECT tenant_id, id, 2, 'export default () => false', $5, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2`,
  [tenantId, script, source, ...hashes])
  await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, script])
  const validator = newId('tsc')
  const validatorSource = 'export default ({ value }) => value !== "Rejected"'
  const validatorHashes = [validatorSource, 'export default () => false'].map(value => createHash('sha256').update(value).digest('hex'))
  await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
    SELECT $3, tenant_id, 'validator', 'answer_visible', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, validator])
  await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
    SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
    UNION ALL SELECT tenant_id, id, 2, 'export default () => false', $5, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2`,
  [tenantId, validator, validatorSource, ...validatorHashes])
  await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, validator])
  const blank = emptySchema('en')
  const node = newId('nd')
  const schema = { ...blank, pages: blank.pages.map(item => ({ ...item, children: [node] })), nodes: {
    [node]: { id: node, kind: 'field', key: 'note', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 },
      label: { en: 'Original answer' }, logic: { visible: 'tenant.answer_visible() == true' },
      validations: [{ id: 'tenant/answer_visible', message: { en: 'Enter a permitted answer.' } }] },
  } }
  await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, script_lock, draft_rev, published_by)
    VALUES ($3,$1,$2,1,$4,'first',$5,$6,0,'test'), ($7,$1,$2,2,$8,'second','{}','{}',0,'test')`,
  [tenantId, formId, version, schema, { 'core-fields': fields.version }, {
    'tenant.answer_visible': { id: script, version: 1, sourceHash: hashes[0] },
    'tenant/answer_visible': { id: validator, version: 1, sourceHash: validatorHashes[0] },
  }, newer, blank])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, newer])
  await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
    VALUES ($3,$1,$2,$4,1,'{"note":"Before"}','{}')`, [tenantId, formId, id, version])

  const inbox = `/admin/forms/${formId}/submissions`
  const back = `${origin}${inbox}?response=${id}`
  await page.goto(back)
  const drawer = page.getByRole('dialog', { name: 'Response 1', exact: true })
  await drawer.getByRole('tab', { name: 'Edit response', exact: true }).click()
  const link = drawer.getByRole('link', { name: 'Open response editor', exact: true })
  await browserExpect(link).toHaveAttribute('href', `${inbox}/${id}/edit`)
  const [document] = await Promise.all([page.waitForNavigation(), link.click()])
  if (mode === 'production') expect(document?.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'")
  const answer = page.getByRole('textbox', { name: 'Original answer', exact: true })
  await browserExpect(answer).toHaveValue('Before')
  if (mode === 'production') {
    const responseEditor = `${origin}${inbox}/${id}/edit`
    await page.clock.install()
    for (const [asset, message] of [[/\/edit-functions\?version=[^&]+$/u, scriptStartupStalls[0][1]], scriptStartupStalls[1]] as const) {
      await stallEditorStartup(page, responseEditor, asset, message)
      await browserExpect(answer).toHaveCount(0)
      await page.getByRole('button', { name: 'Try again', exact: true }).click()
      await browserExpect(answer).toHaveValue('Before')
    }
    expect(await pool.query('SELECT values, form_version_id AS version FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id]))
      .toEqual([{ values: { note: 'Before' }, version }])
  }
  await answer.fill('Rejected')
  await answer.press('Tab')
  await browserExpect(page.getByText('Enter a permitted answer.', { exact: true })).toBeVisible()
  await answer.fill('After')
  const changed = page.waitForResponse(result => new URL(result.url()).pathname === '/api/v1/submissions/' + id
    && result.request().method() === 'PATCH')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  expect((await changed).status()).toBe(200)
  await page.waitForURL(back)
  expect(await pool.query('SELECT values, form_version_id AS version FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id]))
    .toEqual([{ values: { note: 'After' }, version }])
}

async function checkScriptDraftNavigation(page: Page, pool: DatabasePool, origin: string, tenantId: string) {
  const library = origin + '/admin/settings/scripts'
  await page.goto(library)
  await page.getByRole('button', { name: 'New script', exact: true }).click()
  await page.getByRole('textbox', { name: 'Script name', exact: true }).fill('leave_guard')
  await page.getByRole('button', { name: 'Create draft', exact: true }).click()
  await browserExpect(page.getByRole('heading', { name: 'leave_guard', exact: true })).toBeVisible()
  const draftUrl = page.url()
  const editor = page.getByRole('textbox', { name: 'JavaScript source', exact: true })
  const draft = 'export default function () { return 12 }'
  await editor.click()
  await editor.fill(draft)
  const versions = () => pool.query(`SELECT v.version, v.source FROM core.tenant_script_versions v
    JOIN core.tenant_scripts s ON s.tenant_id = v.tenant_id AND s.id = v.script_id
    WHERE s.tenant_id = $1 AND s.name = 'leave_guard' ORDER BY v.version`, [tenantId])
  const before = await versions()
  expect(before).toHaveLength(1)

  const backToScripts = page.getByRole('link', { name: 'All scripts', exact: true })
  const forms = page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Forms', exact: true })
  const goBack = () => editor.evaluate(element => element.ownerDocument.defaultView?.history.back())
  for (const navigate of [() => backToScripts.click(), () => forms.click(), goBack]) {
    await Promise.all([
      page.waitForEvent('dialog', { timeout: 5000 }).then(async dialog => {
        await dialog.dismiss()
        expect(dialog.type()).toBe('beforeunload')
      }), navigate(),
    ])
    await browserExpect(page).toHaveURL(draftUrl)
    await browserExpect(editor).toHaveValue(draft)
    expect(await versions()).toEqual(before)
  }

  await page.getByRole('button', { name: 'Save new version', exact: true }).click()
  await browserExpect(page.getByText('Version 2 saved.', { exact: true })).toBeVisible()
  await backToScripts.click()
  await browserExpect(page).toHaveURL(library)
  await page.goto(draftUrl.replace('/scripts?', '/scripts/?'))
  await browserExpect(editor).toHaveValue(draft)
  await editor.click()
  await editor.fill(draft + '\n// Local change')
  await Promise.all([
    page.waitForEvent('dialog', { timeout: 5000 }).then(async dialog => {
      await dialog.accept()
      expect(dialog.type()).toBe('beforeunload')
    }), backToScripts.click(),
  ])
  await browserExpect(page).toHaveURL(library)
  expect(await versions()).toEqual([...before, { version: 2, source: draft }])
}

const editorCases = [
  ['production', 'editor load recovery'],
  ['production', 'print layout'], ['production', 'print raster'],
  ['production', 'respondent settings'], ['vite', 'respondent settings'],
  ['production', 'form sharing'], ['vite', 'form sharing'],
  ['production', 'bulk sharing'],
  ['production', 'ai generation'], ['vite', 'ai generation'],
  ['production', 'ai command'], ['vite', 'ai command'],
  ['production', 'ai rule'], ['vite', 'ai rule'],
  ['production', 'ai translate'], ['vite', 'ai translate'],
  ['production', 'ai chat'], ['vite', 'ai chat'],
  ['production', 'workspace'], ['vite', 'workspace'], ['production', 'sections'], ['vite', 'sections'],
  ['production', 'layout history'], ['vite', 'layout history'],
  ['production', 'repeats'], ['vite', 'repeats'],
  ['production', 'logic graph'], ['vite', 'logic graph'],
  ['production', 'inspector coverage'], ['vite', 'inspector coverage'],
  ['production', 'reusable blocks'], ['vite', 'reusable blocks'],
  ['production', 'block updates'], ['vite', 'block updates'],
  ['production', 'template gallery'], ['vite', 'template gallery'],
  ['production', 'comment panel'], ['vite', 'comment panel'],
  ['production', 'restore version'], ['vite', 'restore version'],
  ['production', 'published previews'], ['vite', 'published previews'],
  ['production', 'PDF designer recovery'], ['vite', 'PDF designer recovery'],
  ['production', 'content blocks'], ['vite', 'content blocks'],
  ['production', 'validation rules'], ['vite', 'validation rules'],
  ['production', 'repeat uniqueness'], ['vite', 'repeat uniqueness'],
  ['production', 'domain date files'], ['vite', 'domain date files'],
  ['production', 'expression validator'], ['vite', 'expression validator'],
  ['production', 'computed field'], ['vite', 'computed field'],
  ['production', 'file field'], ['vite', 'file field'],
  ['production', 'image field'], ['vite', 'image field'],
  ['production', 'preview scenarios'], ['vite', 'preview scenarios'],
  ['production', 'preview visibility'], ['vite', 'preview visibility'],
  ['production', 'field key'], ['vite', 'field key'],
  ['production', 'field type'], ['vite', 'field type'],
  ['production', 'node settings'], ['vite', 'node settings'],
  ['production', 'signature field'], ['vite', 'signature field'],
  ['production', 'drawing field'], ['vite', 'drawing field'],
  ['production', 'address field'], ['vite', 'address field'],
  ['production', 'hidden field'], ['vite', 'hidden field'],
  ['production', 'suggestions'], ['vite', 'suggestions'],
  ['production', 'ai review'], ['vite', 'ai review'],
  ['production', 'pdf digitization'], ['vite', 'pdf digitization'],
  ['production', 'scan digitization'], ['vite', 'scan digitization'],
  ['production', 'docx digitization'], ['vite', 'docx digitization'],
  ['production', 'full preview'], ['vite', 'full preview'],
  ['production', 'tenant validator'], ['vite', 'tenant validator'],
  ['production', 'scripted response'], ['vite', 'scripted response'],
  ['production', 'builder panels'], ['vite', 'builder panels'],
  ['production', 'extension administration page'], ['vite', 'extension administration page'],
  ['production', 'dashboard extension widget'], ['vite', 'dashboard extension widget'],
  ['production', 'script draft navigation'], ['vite', 'script draft navigation'],
] as const

const partition = process.env.WRONGFORM_DB_EDITOR_PARTITION
const partitionCount = 4
if (partition !== undefined && !/^[1-4]$/u.test(partition)) throw new Error('Choose an editor test partition from 1 to 4')
// Keep neighboring production and Vite variants together so both modes are spread across runners.
const selected = partition === undefined ? editorCases : editorCases.filter((_, index) =>
  Math.floor(index / 2) % partitionCount === Number(partition) - 1)
const editorTest = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(selected)

editorTest('opens, edits and reloads a real form in the %s builder (%s)', async (mode, scenario) => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-builder-editor-'))
  try {
    const dashboardWidget = scenario === 'dashboard extension widget'
    const pdfRecovery = scenario === 'PDF designer recovery'
    const digitizes = scenario === 'pdf digitization' || scenario === 'scan digitization' || scenario === 'docx digitization'
    const needsMedia = scenario === 'inspector coverage' || scenario === 'content blocks' || digitizes || pdfRecovery
    const plugins = [...(mode === 'production' ? [fields, functions, localeDefaults, display, validators] : [fields, localeDefaults, display, validators]),
      ...(needsMedia ? [storageLocal] : []), ...(pdfRecovery ? [pdfDesigner, pdfOverlay] : []),
      ...(scenario === 'suggestions' ? [coreLints] : []), ...(scenario === 'builder panels' ? [panelExample] : []),
      ...(scenario === 'extension administration page' ? [adminPageExample] : []), ...(dashboardWidget ? [analytics, widgetExample] : [])]
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    await Promise.all(plugins.map(plugin => {
      const packageDirectory = plugin.id.startsWith('example-') ? 'examples/' + plugin.id.slice('example-'.length) : plugin.id
      return symlink(fileURLToPath(new URL(`../../../plugins/${packageDirectory}/`, import.meta.url)),
        join(directory, 'node_modules', plugin.package), 'junction')
    }))
    const locked = Object.fromEntries(plugins.map(({ id, ...plugin }) => [id, { ...plugin, permissions: [] }]))
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: locked }))

    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 54)
      const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
      const receivingForm = newId('frm')
      await pool.query(`
        INSERT INTO core.forms (id, tenant_id, workspace_id, slug, title, status, draft_schema, created_by)
        SELECT $3, tenant_id, workspace_id, 'clipboard', 'Clipboard form', 'draft', draft_schema, created_by
        FROM core.forms WHERE tenant_id = $1 AND id = $2
      `, [tenantId, formId, receivingForm])
      const queue = new PostgresJobQueue(url, () => {})
      const server = await startConfiguredServer({
        directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url), realtime: postgresRealtimeSubscriber(url),
        closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} }, corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])),
        config: { publicUrl: 'http://127.0.0.1', mode: 'api', database: { url },
          storage: { default: 'local', ...(needsMedia && { localRoot: join(directory, 'files') }) }, masterKey: masterKey.toString('base64'), plugins },
        http: {
          hostname: '127.0.0.1', port: 0,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          ...(needsMedia && { runtimeDirectory: fileURLToPath(new URL('../../../apps/runtime/dist/', import.meta.url)) }),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)),
        },
      })
      let vite: ViteDevServer | undefined
      try {
        const backend = server.address ?? expect.unreachable('Expected the API listener address')
        let frontPort = backend.port
        if (mode === 'vite') {
          vite = await viteServer(backend.port, join(directory, 'vite-cache'))
          const listener = vite.httpServer ?? expect.unreachable('Expected a Vite HTTP listener')
          // Bind the Node listener directly to avoid Vite probing and releasing a port before binding.
          const listening = once(listener, 'listening')
          listener.listen(0, '127.0.0.1')
          await listening
          const address = listener.address()
          if (!address || typeof address === 'string') expect.unreachable('Expected a Vite TCP address')
          frontPort = address.port
        }
        const origin = `http://127.0.0.1:${frontPort}`
        await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [origin])
        await pool.query(`
          INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
          SELECT $1, id, true FROM unnest($2::text[]) AS plugin(id)
        `, [tenantId, plugins.map(plugin => plugin.id)])
        await pool.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2',
          [tenantId, roleId, dashboardWidget ? ['analytics:manage'] : scenario === 'script draft navigation' ? ['tenant:manage'] :
            scenario === 'reusable blocks' || scenario === 'block updates' ? ['blocks:manage'] :
            scenario === 'ai generation' || scenario === 'ai command' || scenario === 'ai chat' || scenario === 'ai rule' || (scenario === 'ai translate' || scenario === 'ai review' || digitizes) ? ['ai:use'] : []])
        const grantId = newId('wsg')
        const permissions = ['forms:read', 'forms:edit', 'forms:publish', 'forms:comment']
        if (scenario === 'template gallery' || scenario === 'ai generation' || digitizes) permissions.push('forms:create')
        if (scenario === 'form sharing' || scenario === 'bulk sharing') permissions.push('links:manage')
        if (scenario === 'scripted response') permissions.push('submissions:read', 'submissions:edit')
        if (pdfRecovery) permissions.push('documents:read', 'documents:manage')
        if (!dashboardWidget) await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
          SELECT $3, tenant_id, workspace_id, 'role', $4, $5 FROM core.forms WHERE tenant_id = $1 AND id = $2`,
        [tenantId, formId, grantId, roleId, permissions])
        const browser = await chromium.launch()
        try {
          const browserContext = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 }, hasTouch: scenario === 'inspector coverage' || scenario === 'scan digitization' })
          const page = await browserContext.newPage()
          const errors: string[] = []
          const events: string[] = []
          const startupFailures: string[] = []
          page.on('pageerror', error => errors.push(error.message))
          page.on('response', response => {
            if (response.status() >= 400) startupFailures.push(`${response.status()} ${new URL(response.url()).pathname}`)
          })
          page.on('requestfailed', request => startupFailures.push(`${request.failure()?.errorText} ${new URL(request.url()).pathname}`))
          page.on('websocket', socket => {
            if (!socket.url().endsWith('/api/v1/realtime')) return
            socket.on('framereceived', ({ payload }) => {
              const frame = parseRealtimeServerFrame(payload)
              if (frame.success) events.push(frame.data.t)
            })
          })
          await page.context().addCookies(browserSessionCookies(origin, cookie))
          if (pdfRecovery) {
            const bundle = /\/_plugins\/pdf-designer\/[^/]+\/builder\.js\?v=[A-Za-z0-9_-]{43}$/u
            const attempts: string[] = []
            const unavailable = async (route: Route) => {
              attempts.push(route.request().method())
              await route.fulfill({ status: 503 })
            }
            await page.route(bundle, unavailable)
            await page.goto(`${origin}/admin/forms/${formId}/documents`)
            await browserExpect(page.getByRole('alert')).toHaveText('The PDF designer could not be opened.')
            expect(attempts).toEqual(['HEAD'])
            await page.unroute(bundle, unavailable)
            const initialDocument = await page.evaluate(() => performance.timeOrigin)
            await page.getByRole('button', { name: 'Try again', exact: true }).click()
            await browserExpect(page.getByRole('button', { name: 'New template', exact: true })).toBeVisible()
            expect(await page.evaluate(() => performance.timeOrigin)).toBe(initialDocument)
            const overlayMethods: string[] = []
            await page.route(/\/_plugins\/pdf-overlay\/[^/]+\/builder\.js\?v=[A-Za-z0-9_-]{43}$/u, async route => {
              overlayMethods.push(route.request().method())
              await route.continue()
            })
            await page.getByRole('button', { name: 'New template', exact: true }).click()
            await page.getByRole('menuitem', { name: 'From an existing PDF', exact: true }).click()
            await browserExpect(page.getByRole('heading', { name: 'Existing PDF', exact: true })).toBeVisible()
            await browserExpect(page.getByText('Upload a PDF to open its pages and fillable fields.', { exact: true })).toBeVisible()
            await expect.poll(() => overlayMethods[0]).toBe('HEAD')
            expect(errors).toEqual([])
            return
          }
          if (dashboardWidget) {
            await page.goto(origin + '/admin/dashboards')
            await page.getByRole('button', { name: 'New dashboard', exact: true }).click()
            const create = page.getByRole('dialog')
            await create.getByRole('textbox', { name: 'Dashboard name' }).fill('Weekly operations')
            await create.getByRole('button', { name: 'Create dashboard', exact: true }).click()
            await browserExpect(page.getByRole('heading', { name: 'Weekly operations' })).toBeVisible()
            await page.getByRole('button', { name: 'Add widget', exact: true }).click()
            const add = page.getByRole('dialog', { name: 'Add widget' })
            await browserExpect(add.getByRole('combobox', { name: 'Widget type' })).toHaveText('Team note')
            await add.getByRole('textbox', { name: 'Dashboard note' }).fill('Review new forms.\nPublish on Friday.')
            await add.getByRole('button', { name: 'Add widget', exact: true }).click()
            await browserExpect(page.getByRole('heading', { name: 'Team note' })).toBeVisible()
            await browserExpect(page.getByText('Publish on Friday.', { exact: true })).toBeVisible()
            const id = new URL(page.url()).pathname.split('/').at(-1)
            const endpoint = origin + '/api/v1/dashboards/' + id
            const snapshot = await page.request.get(endpoint)
            const { definition } = v.object({ definition: v.object({ name: v.string(), visibility: v.json(), layout: v.array(v.json()),
              widgets: v.array(v.object({ id: v.string(), type: v.string(), config: v.json() })) }) }).parse(await snapshot.json())
            expect(definition.widgets[0]).toMatchObject({ type: widgetExample.id + '/team-note', config: { note: 'Review new forms.\nPublish on Friday.' } })
            expect(definition.layout[0]).toMatchObject({ x: 0, y: 0, w: 6, h: 2 })
            const widget = definition.widgets[0] ?? expect.unreachable('Expected the saved widget')
            const invalid = await page.request.patch(endpoint, {
              headers: { 'If-Match': snapshot.headers().etag ?? '', 'X-WF-CSRF': csrfToken, Origin: origin },
              data: { ...definition, widgets: [{ ...widget, config: { note: '  ' } }] },
            })
            expect(invalid.status()).toBe(422)

            await page.reload()
            await browserExpect(page.getByText('Review new forms.', { exact: true })).toBeVisible()
            const module = /\/_plugins\/example-dashboard-widget\/.*\/builder\.js/u
            const failingWidget = (route: Route) => route.request().method() === 'GET'
              ? route.fulfill({ contentType: 'text/javascript', body: `
                  export default ({ dashboardWidgets }) => dashboardWidgets.register({
                    name: 'team-note',
                    component: () => { throw new Error('Example widget render failure') },
                  });
                ` }) : route.continue()
            await page.route(module, failingWidget)
            await page.reload()
            await browserExpect(page.getByText('Review new forms. Publish on Friday.', { exact: true })).toBeVisible()
            await browserExpect(page.getByRole('heading', { name: 'Weekly operations' })).toBeVisible()
            await page.unroute(module, failingWidget)
            await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, widgetExample.id])
            await page.reload()
            await browserExpect(page.getByText('This widget is unavailable.', { exact: true })).toBeVisible()
            await browserExpect(page.getByRole('button', { name: 'Add widget', exact: true })).toHaveCount(0)
            expect(await (await page.request.get(origin + '/api/v1/dashboards/widget-types')).json()).toEqual([])
            await pool.query("UPDATE core.roles SET permissions = ARRAY[]::text[] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
            expect((await page.request.get(origin + '/api/v1/dashboards/widget-types')).status()).toBe(403)
            expect(errors).toEqual([])
            return
          }
          await page.goto(`${origin}/admin/forms`)
          const formRow = page.getByRole('row').filter({ hasText: 'Realtime form' })
          const waitForLibrary = () => browserExpect(formRow.getByRole('link', { name: 'Realtime form', exact: true }))
            .toHaveAttribute('href', `/admin/forms/${formId}`, { timeout: mode === 'vite' ? 20_000 : 10_000 })
          try {
            await waitForLibrary().catch(async error => {
              if (!startupFailures.some(failure => failure.startsWith('net::ERR_NETWORK_CHANGED '))) throw error
              await page.reload()
              await waitForLibrary()
            })
          } catch (error) {
            const state = await page.locator('body').innerText({ timeout: 3000 })
            throw new Error([new URL(page.url()).pathname, state, ...errors, ...startupFailures].join('\n'), { cause: error })
          }
          if (scenario === 'extension administration page') {
            const path = '/admin/extensions/example-admin-page/settings/form-checklist'
            const getCatalog = () => page.request.get(origin + '/api/v1/admin-pages')
            const link = page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Form checklist', exact: true })
            const content = page.getByText('Preview the form and check required fields.', { exact: true })
            const setPermissions = (names: readonly string[]) => pool.query(
              'UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, names])
            const unprivileged = await getCatalog()
            expect(await unprivileged.json()).toEqual({ tenantId, pages: [] })
            await page.goto(origin + path)
            await browserExpect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()

            await setPermissions(['forms:edit'])
            await page.goto(origin + '/admin/forms')
            const visible = await getCatalog()
            expect(visible.headers()['cache-control']).toBe('no-store')
            expect(await visible.json()).toMatchObject({ tenantId, pages: [{ pluginId: adminPageExample.id, path }] })
            await browserExpect(link).toBeVisible()
            const module = /\/_plugins\/example-admin-page\/.*\/builder\.js/u
            const broken = (route: Route) => route.request().method() === 'HEAD'
              ? route.fulfill({ status: 503 }) : route.continue()
            await page.route(module, broken)
            await link.click()
            await browserExpect(page.getByRole('alert')).toHaveText('This extension page is unavailable.')
            await browserExpect(page.getByRole('navigation', { name: 'Administration' })).toBeVisible()
            await page.unroute(module, broken)
            await page.getByRole('button', { name: 'Try again', exact: true }).click()
            await browserExpect(content).toBeVisible()
            await page.reload()
            await browserExpect(content).toBeVisible()
            const failingComponent = (route: Route) => route.request().method() === 'GET'
              ? route.fulfill({ contentType: 'text/javascript', body: `
                  export default ({ adminPages }) => adminPages.register({
                    id: 'form-checklist',
                    component: () => { throw new Error('Example render failure') },
                  });
                ` }) : route.continue()
            await page.route(module, failingComponent)
            await page.reload()
            await browserExpect(page.getByRole('alert')).toHaveText('This extension page is unavailable.')
            await browserExpect(link).toBeVisible()
            await page.unroute(module, failingComponent)
            await page.reload()
            await browserExpect(content).toBeVisible()

            await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, adminPageExample.id])
            await page.reload()
            await browserExpect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
            await browserExpect(link).toHaveCount(0)
            expect(await (await getCatalog()).json()).toEqual({ tenantId, pages: [] })
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'scripted response') {
            await checkScriptedResponseEditor(page, pool, origin, tenantId, formId, mode)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'script draft navigation') {
            await checkScriptDraftNavigation(page, pool, origin, tenantId)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'tenant validator') {
            await checkTenantValidatorAuthoring(page, pool, origin, tenantId, formId)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'full preview') {
            await checkFullPreview(page, pool, origin, tenantId, formId, mode)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'bulk sharing') {
            await checkBulkSharing(page, origin)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'form sharing') {
            await checkFormSharing(page, formId, origin)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'ai generation') {
            await checkAiGeneration(page, pool, tenantId)
            expect(errors).toEqual([])
            return
          }
          if (digitizes) {
            await checkDigitization(page, pool, tenantId, scenario === 'scan digitization' ? 'images' : scenario === 'docx digitization' ? 'docx' : 'pdf')
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'template gallery') {
            await checkTemplateGallery(page)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'print raster') {
            const [member] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
            const blank = emptySchema('en')
            const fieldId = newId('nd')
            const schema = {
              ...blank, pages: blank.pages.map(page => ({ ...page, children: [fieldId] })),
              nodes: { [fieldId]: { id: fieldId, kind: 'field', type: 'core-fields/text', typeVersion: 1,
                key: 'description', label: { en: 'Description' }, props: {}, layout: { span: 12 } } },
            }
            await pool.query('UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, schema])
            const scenarioName = 'Sample responses'
            const sampleValues = { description: 'Synthetic preview' }
            const scope = previewScenarioScope(tenantId, v.string().parse(member?.user_id), formId)
            await page.evaluate(({ name, key, values }) => {
              const browser = globalThis as typeof globalThis & { localStorage: { setItem(key: string, value: string): void } }
              browser.localStorage.setItem(key, JSON.stringify({ name, values }))
            }, { name: scenarioName, key: scope + encodeURIComponent(scenarioName), values: sampleValues })
            const png = await readFile(new URL('../../../apps/server/test/visual/baselines/form-schema-example/1.png', import.meta.url), 'base64')
            const draftInput = v.strictObject({ rev: v.number(), locale: v.string(), sampleValues: v.record(v.unknown()).exactOptional() })
            const requests: v.infer<typeof draftInput>[] = []
            await page.route('**/draft/print-preview', async route => {
              const input = draftInput.parse(route.request().postDataJSON())
              requests.push(input)
              await route.fulfill({ json: { rev: input.rev,
                pages: [1, 2].map(pageNumber => ({ page: pageNumber, widthPt: 595.92, heightPt: 842.88, png })) } })
            })
            await page.goto(`${origin}/admin/forms/${formId}/builder`)
            await page.getByRole('tab', { name: 'Print', exact: true }).click()
            const panel = page.getByRole('tabpanel', { name: 'Print', exact: true })
            const sheet = panel.getByRole('img', { name: 'Print preview, page 1' })
            await browserExpect(sheet).toHaveAttribute('data-preview-width', '994')
            await panel.getByRole('combobox', { name: 'Sample scenario' }).click()
            await page.getByRole('option', { name: scenarioName, exact: true }).click()
            await expect.poll(() => requests.at(-1)).toMatchObject({ sampleValues, locale: 'en' })
            const before = requests.at(-1)?.rev ?? expect.unreachable('Missing preview request')
            await panel.getByRole('combobox', { name: 'Paper', exact: true }).click()
            await page.getByRole('option', { name: 'A5', exact: true }).click()
            await expect.poll(() => requests.at(-1)?.rev).toBeGreaterThan(before)
            await browserExpect(sheet).toHaveAttribute('data-preview-width', '994')
            await panel.getByRole('button', { name: 'Next page' }).click()
            await browserExpect(panel.getByRole('img', { name: 'Print preview, page 2' })).toBeVisible()
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'print layout') {
            await page.goto(`${origin}/admin/forms/${formId}/builder`)
            const tab = page.getByRole('tab', { name: 'Print', exact: true })
            const panel = page.getByRole('tabpanel', { name: 'Print', exact: true })
            const guide = panel.getByRole('region', { name: 'Paper layout' })
            await tab.press('Enter')
            await browserExpect(guide.getByText('A4 · 210 × 297 mm')).toBeVisible()
            await panel.getByRole('combobox', { name: 'Paper', exact: true }).click()
            await page.getByRole('option', { name: 'A5', exact: true }).click()
            await browserExpect(guide.getByText('A5 · 148 × 210 mm')).toBeVisible()
            const header = panel.getByRole('textbox', { name: 'Header', exact: true })
            await header.fill('Application archive')
            await header.press('Tab')
            await panel.getByRole('switch', { name: 'Include verification QR' }).check()
            await expect.poll(async () => (await pool.query(
              "SELECT draft_schema->'print' AS print FROM core.forms WHERE tenant_id = $1 AND id = $2", [tenantId, formId],
            ))[0]?.print).toMatchObject({ paper: 'A5', header: { en: 'Application archive' }, showQr: true })
            await page.reload()
            await page.setViewportSize({ width: 390, height: 844 })
            await tab.click()
            await browserExpect(guide.getByText('Application archive')).toBeVisible()
            await browserExpect(guide.getByText('QR area')).toBeVisible()
            expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'respondent settings') {
            await page.goto(`${origin}/admin/forms/${formId}/builder`)
            const saved = page.getByRole('status').filter({ hasText: 'Draft saved' })
            await page.getByRole('button', { name: 'Add Email address', exact: true }).click()
            await page.getByRole('button', { name: 'Add Phone number', exact: true }).click()
            await browserExpect(saved).toBeVisible()
            const open = page.getByRole('button', { name: 'Form settings', exact: true })
            await open.click()
            const settings = page.getByRole('dialog', { name: 'Form settings', exact: true })
            await settings.getByRole('switch', { name: 'Save progress' }).check()
            await settings.getByRole('spinbutton', { name: 'Days to resume' }).fill('14')
            const responseTab = settings.getByRole('tab', { name: 'Response settings', exact: true })
            const notificationTab = settings.getByRole('tab', { name: 'Email notifications', exact: true })
            await responseTab.press('ArrowRight')
            await browserExpect(notificationTab).toHaveAttribute('aria-selected', 'true')
            await browserExpect(settings.getByRole('tabpanel', { name: 'Email notifications', exact: true })).toBeVisible()
            await notificationTab.press('ArrowRight')
            await browserExpect(settings.getByRole('tabpanel', { name: 'Form languages', exact: true })).toBeVisible()
            await responseTab.press('Enter')
            await browserExpect(settings.getByRole('spinbutton', { name: 'Days to resume' })).toHaveValue('14')
            await settings.getByRole('checkbox', { name: 'Allow email resume links' }).check()
            await settings.getByRole('combobox', { name: 'Email field' }).click()
            await page.getByRole('option', { name: 'Email address', exact: true }).click()
            await settings.getByRole('checkbox', { name: 'Require verified email before submission' }).check()
            await settings.getByRole('combobox', { name: 'Phone field' }).click()
            await page.getByRole('option', { name: 'Phone number', exact: true }).click()
            await settings.getByRole('button', { name: 'Save to draft' }).click()
            await browserExpect(settings).toHaveCount(0)
            await browserExpect(open).toBeFocused()
            await browserExpect(saved).toBeVisible()
            const readSettings = async () => (await pool.query(
              "SELECT draft_rev::text AS rev, draft_schema->'settings' AS settings FROM core.forms WHERE tenant_id = $1 AND id = $2",
              [tenantId, formId],
            ))[0]
            const configured = { settings: {
              saveAndResume: { enabled: true, emailLink: true, ttlDays: 14 },
              verification: { email: { nodeKey: expect.any(String), requiredBeforeSubmit: true },
                phone: { nodeKey: expect.any(String), requiredBeforeSubmit: false } },
            } }
            await expect.poll(readSettings).toMatchObject(configured)
            await page.getByRole('button', { name: 'Undo', exact: true }).click()
            await expect.poll(readSettings).toMatchObject({ settings: { saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 } } })
            expect((await readSettings())?.settings).not.toHaveProperty('verification')
            await page.getByRole('button', { name: 'Redo', exact: true }).click()
            await expect.poll(readSettings).toMatchObject(configured)
            await page.reload()
            await page.setViewportSize({ width: 390, height: 844 })
            await open.click()
            await browserExpect(settings.getByRole('switch', { name: 'Save progress' })).toBeChecked()
            await browserExpect(settings.getByRole('spinbutton', { name: 'Days to resume' })).toHaveValue('14')
            await browserExpect(settings.getByRole('checkbox', { name: 'Require verified email before submission' })).toBeChecked()
            await browserExpect(settings.getByRole('combobox', { name: 'Phone field' })).toContainText('Phone number')
            const current = await readSettings()
            const other = await page.request.post(`${origin}/api/v1/forms/${formId}/ops`, {
              headers: { 'X-WF-CSRF': csrfToken, 'Idempotency-Key': 'remote-respondent-draft-settings' },
              data: { baseRev: Number(current?.rev), tx: { txId: 'remote-respondent-settings', source: 'user', ops: [
                { opId: 'remote-respondent-settings-0', op: { kind: 'form.set', path: ['settings', 'saveAndResume'],
                  value: { enabled: true, emailLink: true, ttlDays: 21 } } },
              ] } },
            })
            expect(other.status()).toBe(200)
            await browserExpect(settings.getByRole('alert')).toHaveText('These settings or fields changed while the window was open.')
            await settings.getByRole('button', { name: 'Reload settings' }).click()
            await browserExpect(settings.getByRole('spinbutton', { name: 'Days to resume' })).toHaveValue('21')
            await browserExpect(settings.getByRole('button', { name: 'Save to draft' })).toBeDisabled()
            expect(Number((await readSettings())?.rev)).toBe(Number(current?.rev) + 1)
            await browserExpect(settings.getByRole('checkbox', { name: 'Require verified email before submission' })).toBeChecked()
            expect(await page.locator('html').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'editor load recovery') {
            const editorPath = `/admin/forms/${formId}/builder`
            const editor = origin + editorPath
            const recovery = page.getByRole('heading', { name: 'Editor unavailable', exact: true })
            const canvas = page.getByRole('region', { name: 'Form canvas' })
            let duplicateRequests = 0
            async function blockDuplicateDocument(route: Route) {
              if (route.request().isNavigationRequest()) return route.continue()
              duplicateRequests++
              return route.fulfill({ status: 503 })
            }
            await page.route(editor, blockDuplicateDocument)
            await page.goto(`${origin}/admin/login?returnTo=${encodeURIComponent(editorPath)}`)
            await browserExpect(page).toHaveURL(editor)
            await browserExpect(canvas).toBeVisible()
            await browserExpect(page.getByRole('button', { name: 'Add Short text', exact: true })).toBeVisible()
            expect(duplicateRequests).toBe(0)
            await page.unroute(editor, blockDuplicateDocument)
            const detailsPath = `/admin/forms/${formId}`
            await page.goto(origin + detailsPath)
            await browserExpect(page.getByRole('heading', { name: 'Realtime form', exact: true })).toBeVisible()
            await browserExpect(page.locator('iframe')).toHaveCount(0)
            const canonical = page.waitForResponse(response => response.url() === editor && !response.request().isNavigationRequest())
            await page.evaluate(path => {
              const browser = globalThis as unknown as {
                readonly history: { pushState(data: null, title: string, url: string): void }
                dispatchEvent(event: Event): boolean
              }
              browser.history.pushState(null, '', path)
              browser.dispatchEvent(new Event('popstate'))
            }, editorPath)
            expect((await canonical).status()).toBe(200)
            await browserExpect(canvas).toBeVisible()
            await browserExpect(page.getByRole('button', { name: 'Add Short text', exact: true })).toBeVisible()

            const details = page.getByRole('link', { name: 'Form details', exact: true })
            const fail = (route: Route) => route.fulfill({ status: 404 })
            const entry = /\/admin\/assets\/builder-(?!modules-)[a-zA-Z0-9_-]+\.js$/u
            const runtime = /\/_plugins\/core-fields\/[^/]+\/runtime\.js(?:\?.*)?$/u
            const opening = page.getByRole('status').filter({ hasText: 'Opening editor…' })
            for (const [asset, width] of [[entry, 1440], [runtime, 390]] as const) {
              let release = () => {}
              const gate = new Promise<void>(resolve => { release = resolve })
              await page.setViewportSize({ width, height: 900 })
              await page.route(asset, async route => {
                await gate
                await route.continue()
              })
              try {
                await page.goto(editor, { waitUntil: 'commit' })
                await browserExpect(opening).toBeVisible()
                await browserExpect(details).toHaveAttribute('href', detailsPath)
                await browserExpect(canvas).toHaveCount(0)
                expect(await page.locator('html').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
              } finally {
                release()
                await page.unrouteAll({ behavior: 'wait' })
              }
              await browserExpect(canvas).toBeVisible()
              await browserExpect(opening).toHaveCount(0)
            }
            await page.setViewportSize({ width: 1440, height: 900 })
            for (const [broken, reason] of [[entry, 'The editor files could not be loaded.'], [runtime, 'The form plugins could not be loaded.']] as const) {
              await page.route(broken, fail)
              await page.goto(editor)
              await browserExpect(recovery).toBeVisible()
              await browserExpect(page.getByRole('alert')).toContainText(reason)
              await browserExpect(details).toHaveAttribute('href', `/admin/forms/${formId}`)
              expect(startupFailures.some(failure => failure.startsWith('404 '))).toBe(true)
              startupFailures.length = 0
              await page.unroute(broken, fail)
              await page.getByRole('button', { name: 'Reopen editor', exact: true }).press('Enter')
              await browserExpect(canvas).toBeVisible()
              await browserExpect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible()
              await browserExpect(recovery).toHaveCount(0)
            }
            await page.clock.install()
            const draftAsset = /\/api\/v1\/forms\/[^/]+\/draft$/u
            for (const [asset, reason] of [[entry, 'The editor files could not be loaded.'],
              [runtime, 'The form plugins could not be loaded.'], [draftAsset, 'The saved draft could not be loaded.']] as const) {
              let release = () => {}
              const gate = new Promise<void>(resolve => { release = resolve })
              const block = async (route: Route) => {
                await gate
                await route.continue().catch(() => undefined)
              }
              await page.route(asset, block)
              const requested = page.waitForRequest(asset)
              try {
                const otherRequests = asset === entry ? [] : [
                  (response: BrowserResponse) => new URL(response.url()).pathname === '/api/v1/registry',
                  (response: BrowserResponse) => asset === runtime ? draftAsset.test(response.url())
                    : runtime.test(response.url()) && response.request().method() === 'GET',
                ]
                const settled = Promise.all(otherRequests.map(async match => {
                  const response = await page.waitForResponse(match)
                  expect(await response.finished()).toBeNull()
                }))
                await page.goto(editor, { waitUntil: 'commit' })
                await requested
                await settled
                await browserExpect(opening).toBeVisible()
                await page.clock.fastForward(16_000)
                await browserExpect(recovery).toBeVisible()
                await browserExpect(page.getByRole('alert')).toContainText(reason)
                await browserExpect(details).toHaveAttribute('href', detailsPath)
                if (asset === entry) {
                  const late = page.waitForResponse(response => entry.test(response.url()))
                  release()
                  expect(await (await late).finished()).toBeNull()
                }
              } finally {
                release()
                await page.unrouteAll({ behavior: 'wait' })
              }
              await browserExpect(recovery).toBeVisible()
              await browserExpect(canvas).toHaveCount(0)
              await page.getByRole('button', { name: 'Reopen editor', exact: true }).press('Enter')
              await browserExpect(canvas).toBeVisible()
              await browserExpect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible()
            }
            const previewAsset = /\/admin\/assets\/builder-preview-[a-zA-Z0-9_-]+\.js$/u
            let releasePreview = () => {}
            const previewGate = new Promise<void>(resolve => { releasePreview = resolve })
            await page.route(previewAsset, async route => {
              await previewGate
              await route.continue().catch(() => undefined)
            })
            try {
              const requested = page.waitForRequest(previewAsset)
              await page.goto(editor + '/preview', { waitUntil: 'commit' })
              await requested
              await page.clock.fastForward(16_000)
              await browserExpect(recovery).toBeVisible()
              await browserExpect(page.getByRole('alert')).toContainText('The editor files could not be loaded.')
              await browserExpect(details).toHaveAttribute('href', detailsPath)
            } finally {
              releasePreview()
              await page.unrouteAll({ behavior: 'wait' })
            }
            await page.getByRole('button', { name: 'Reopen editor', exact: true }).press('Enter')
            await browserExpect(page.getByRole('heading', { name: 'Realtime form', exact: true })).toBeVisible()
            expect(await pool.query('SELECT draft_rev::text AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2',
              [tenantId, formId])).toEqual([{ rev: '0' }])
            return
          }
          await formRow.getByRole('link', { name: 'Open editor', exact: true }).press('Enter')
          const canvas = page.getByRole('region', { name: 'Form canvas' })
          const draft = page.getByRole('status').filter({ hasText: 'Draft saved' })
          const remote = createHttpBuilderTransport({ formId, tenantId, csrfToken: () => csrfToken,
            fetch: (url, init) => {
              const headers = new Headers(init?.headers)
              headers.set('Cookie', cookie)
              return fetch(new URL(String(url), origin), { ...init, headers })
            },
          })
          if (scenario === 'builder panels') {
            const overview = page.getByRole('tab', { name: 'Form overview', exact: true })
            const selection = page.getByRole('tab', { name: 'Selection summary', exact: true })
            await browserExpect(overview).toBeVisible()
            await overview.click()
            await browserExpect(page.getByRole('tabpanel', { name: 'Form overview' })).toContainText('1 / 1')
            await page.keyboard.press('/')
            await browserExpect(page.locator('[data-field-search]')).toBeFocused()
            await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
            await browserExpect(draft).toBeVisible()
            await selection.click()
            await browserExpect(page.getByRole('tabpanel', { name: 'Selection summary' })).toContainText('Selected items: 1')
            await overview.click()
            const summary = page.getByRole('tabpanel', { name: 'Form overview' })
            await browserExpect(summary.getByText('Items on this page', { exact: true })).toBeVisible()
            await browserExpect(summary.locator('dd').last()).toHaveText('1')
            await page.setViewportSize({ width: 390, height: 844 })
            await page.getByRole('button', { name: 'Editor tools', exact: true }).click()
            const drawer = page.getByRole('dialog', { name: 'Editor tools' })
            await drawer.getByRole('tab', { name: 'Form overview', exact: true }).click()
            await browserExpect(drawer.getByRole('tabpanel', { name: 'Form overview' })).toBeVisible()
            await drawer.getByRole('button', { name: 'Close panel' }).click()
            await page.getByRole('button', { name: 'Field settings', exact: true }).click()
            const inspector = page.getByRole('dialog', { name: 'Field settings' })
            await inspector.getByRole('tab', { name: 'Selection summary', exact: true }).click()
            await browserExpect(inspector.getByRole('tabpanel', { name: 'Selection summary' })).toContainText('Selected items: 1')
            await page.setViewportSize({ width: 1440, height: 900 })
            const catalog = async () => {
              const form = await page.request.get(origin + '/api/v1/forms/' + formId)
              const { workspaceId } = v.object({ workspaceId: v.string() }).parse(await form.json())
              return (await page.request.get(origin + '/api/v1/registry?workspaceId=' + workspaceId)).json()
            }
            expect(await catalog()).toMatchObject({ panelPlugins: [panelExample.id] })
            await pool.query("UPDATE core.workspace_grants SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, grantId])
            await page.reload()
            await browserExpect(canvas).toBeVisible()
            expect(await catalog()).not.toHaveProperty('panelPlugins')
            await browserExpect(overview).toHaveCount(0)
            await pool.query('UPDATE core.workspace_grants SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, grantId, permissions])
            await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, panelExample.id])
            await page.reload()
            await browserExpect(canvas).toBeVisible()
            await browserExpect(page.getByRole('button', { name: 'Add Short text', exact: true })).toBeVisible()
            expect(await catalog()).not.toHaveProperty('panelPlugins')
            await browserExpect(overview).toHaveCount(0)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'ai command') {
            await checkAiCommand(page, canvas, remote, formId, tenantId, () => pool.query(
              'UPDATE core.roles SET permissions = ARRAY[]::text[] WHERE tenant_id = $1 AND id = $2', [tenantId, roleId]))
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'ai rule') {
            const applied = await checkRuleAssistant(page, canvas, draft, remote)
            expect(await pool.query('SELECT source, payload FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 AND rev = $3',
              [tenantId, formId, applied])).toMatchObject([{ source: 'ai', payload: { kind: 'node.set', path: ['logic', 'visible'], value: 'false' } }])
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'ai translate') {
            const applied = await checkAiTranslation(page, draft, remote)
            expect(await pool.query('SELECT source, payload FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 AND rev = $3',
              [tenantId, formId, applied])).toMatchObject([{ source: 'ai', payload: { kind: 'node.set', path: ['label'] } }])
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'ai chat') {
            await checkAiChat(page, canvas, remote, formId, tenantId, () => pool.query(`UPDATE core.workspace_grants
              SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2`, [tenantId, grantId]))
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'sections') {
            await checkSectionWorkspace(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'layout history') {
            await checkLayoutHistory(page, canvas, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'repeats') {
            await checkRepeatingGroup(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'ai review') {
            await checkAiFormReview(page, remote)
            expect((await pool.query("SELECT source FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 AND source = 'ai'", [tenantId, formId])).length).toBe(1)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'suggestions') {
            await checkSuggestions(page, canvas, draft, remote, () => pool.query(
              'UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, coreLints.id]))
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'logic graph') {
            await checkLogicGraph(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'inspector coverage') {
            await checkInspectorCoverage(page, canvas, draft, formId, remote)
            if (mode === 'production') await checkPublishedDrawing(page, origin, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'reusable blocks') {
            await checkReusableBlocks(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'block updates') {
            await checkBlockUpdates(page, canvas, draft, remote, origin, formId)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'comment panel') {
            await checkCommentPanel(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'restore version') {
            await checkRestoreVersion(page, draft, remote, origin, formId)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'published previews') {
            await checkVersionPreviews(page, canvas, draft, remote, origin, () => pool.query(`UPDATE core.workspace_grants
              SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2`, [tenantId, grantId]))
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'content blocks') {
            await checkFormContent(page, canvas, draft, remote, pool, tenantId)
            if (mode === 'production') {
              await page.goto(`${origin}/f/realtime-test/realtime-form?lang=en`)
              await browserExpect(page.getByRole('img', { name: 'Layout guide', exact: true })).toHaveAttribute('data-preview-width', '3')
            }
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'validation rules') {
            await checkFormValidation(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'repeat uniqueness') {
            await checkRepeatUniqueness(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'domain date files') {
            await checkDomainDateFiles(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'expression validator') {
            await checkExpressionValidator(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'computed field') {
            await checkComputedField(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'file field') {
            await checkFileField(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'image field') {
            await checkImageField(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'preview scenarios') {
            await checkPreviewScenarios(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'preview visibility') {
            await checkPreviewVisibility(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'field key') {
            const published = await checkFieldKey(page, canvas, draft, remote)
            const [version] = await pool.query('SELECT schema FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])
            expect(version?.schema).toMatchObject({ nodes: published })
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'field type') {
            await checkFieldType(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'node settings') {
            await checkNodeSettings(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'signature field') {
            await checkSignatureField(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'drawing field') {
            await checkDrawingField(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'address field') {
            await checkAddressField(page, draft, remote)
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'hidden field') {
            await checkHiddenField(page, canvas, draft, remote)
            expect(errors).toEqual([])
            return
          }
          const revision = async () => {
            const [row] = await pool.query('SELECT draft_rev::text AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
            if (typeof row?.rev !== 'string') throw new Error('Expected the current draft revision')
            return BigInt(row.rev)
          }
          await browserExpect(page.getByRole('heading', { name: 'Realtime form' }), errors.join('\n')).toBeVisible()
          await expect.poll(() => events.includes('joined')).toBe(true)
          const fieldTools = page.getByRole('complementary', { name: 'Editor tools', exact: true })
          await fieldTools.getByRole('tab', { name: 'Outline', exact: true }).click()
          await page.keyboard.press('/')
          const fieldSearch = fieldTools.getByRole('searchbox', { name: 'Find a field type', exact: true })
          await browserExpect(fieldSearch).toBeFocused()
          await browserExpect(fieldTools.getByRole('heading', { name: 'Basic fields', exact: true })).toBeVisible()
          await browserExpect(fieldTools.getByRole('heading', { name: 'Date and time', exact: true })).toBeVisible()
          await fieldSearch.fill('textarea')
          await browserExpect(fieldTools.getByRole('button', { name: 'Add Long text', exact: true })).toBeVisible()
          await browserExpect(fieldTools.getByRole('button', { name: 'Add Time', exact: true })).toHaveCount(0)
          await fieldSearch.fill('date and time')
          await browserExpect(fieldTools.getByRole('button', { name: 'Add Time', exact: true })).toBeVisible()
          await browserExpect(fieldTools.getByRole('heading', { name: 'Basic fields', exact: true })).toHaveCount(0)
          await fieldSearch.press('/')
          await browserExpect(fieldSearch).toHaveValue('date and time/')
          await fieldSearch.clear()
          const addByDrag = page.getByRole('button', { name: 'Drag Short text to the form', exact: true })
          const emptyRevision = await revision()
          await addByDrag.focus()
          await page.keyboard.press('Space')
          await page.keyboard.press('ArrowRight')
          await browserExpect(canvas.locator('[data-page-drop-active]')).toBeVisible()
          await page.keyboard.press('Escape')
          await browserExpect(canvas.getByText('Short text', { exact: true })).toHaveCount(0)
          expect(await revision()).toBe(emptyRevision)
          await page.keyboard.press('Space')
          await page.keyboard.press('ArrowRight')
          await page.keyboard.press('Space')
          await browserExpect(canvas.getByText('Short text', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(emptyRevision + 1n)
          const beforeTextEdit = await revision()
          await page.getByLabel('Field label').fill('Contact name')
          await page.getByLabel('Placeholder text').fill('Team contact')
          expect(await revision()).toBe(beforeTextEdit)
          await page.getByRole('button', { name: 'Add Long text', exact: true }).click()
          await browserExpect(canvas.getByText('Long text', { exact: true })).toBeVisible()
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()
          await browserExpect(canvas.getByPlaceholder('Team contact', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeTextEdit + 3n)
          expect(events).toContain('ack')
          await pressHistoryButton(page, 'Undo')
          await browserExpect(canvas.getByText('Long text', { exact: true })).toHaveCount(0)
          await browserExpect(canvas.getByPlaceholder('Team contact', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          await pressHistoryButton(page, 'Redo')
          await browserExpect(canvas.getByText('Long text', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          const beforeGuidance = await revision()
          await canvas.getByRole('button', { name: 'Select Contact name', exact: true }).click()
          const guidance = page.getByRole('button', { name: 'Description and help', exact: true })
          await page.getByLabel('Field label').fill('Crew contact')
          await page.getByLabel('Placeholder text').fill('Primary contact')
          await guidance.click()
          await page.getByRole('textbox', { name: 'Field description', exact: true }).fill('Who can answer questions about this request?')
          await page.getByRole('textbox', { name: 'Help text', exact: true }).fill('Use the name your team knows.')
          expect(await revision()).toBe(beforeGuidance)
          await page.getByRole('combobox', { name: 'Field width', exact: true }).focus()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeGuidance + 4n)
          const [guidanceWrites] = await pool.query(`
            SELECT count(*)::int AS ops, count(DISTINCT tx_id)::int AS transactions
            FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 AND rev > $3
          `, [tenantId, formId, String(beforeGuidance)])
          expect(guidanceWrites).toMatchObject({ ops: 4, transactions: 1 })
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const guidedField = page.getByRole('textbox', { name: 'Crew contact', exact: true })
          await browserExpect(guidedField).toHaveAttribute('placeholder', 'Primary contact')
          await browserExpect(guidedField).toHaveAccessibleDescription(
            'Who can answer questions about this request? Use the name your team knows.',
          )
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await pressHistoryButton(page, 'Undo')
          await browserExpect(canvas.getByText('Use the name your team knows.', { exact: true })).toHaveCount(0)
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeGuidance + 8n)
          const beforeLogic = await revision()
          const logic = page.getByRole('tab', { name: 'Logic', exact: true })
          await canvas.getByRole('button', { name: 'Select Long text', exact: true }).click()
          await logic.click()
          const visibility = page.getByRole('combobox', { name: 'Show this field', exact: true })
          const reference = page.getByRole('combobox', { name: 'Field to compare', exact: true })
          const comparison = page.getByRole('combobox', { name: 'Condition', exact: true })
          const applyVisibility = page.getByRole('button', { name: 'Apply visibility rule', exact: true })
          await visibility.click()
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
          await reference.click()
          await page.getByRole('option', { name: 'Contact name', exact: true }).click()
          await comparison.click()
          const compareValue = page.getByRole('textbox', { name: 'Compare with', exact: true })
          const filledRule = page.getByRole('option', { name: 'Is filled', exact: true })
          if (mode === 'production') await filledRule.click()
          else {
            await browserExpect(filledRule).toHaveCount(0)
            await page.getByRole('option', { name: 'Equals', exact: true }).click()
            await compareValue.fill('Ada')
          }
          const explanation = mode === 'production' ? '“Contact name” is filled.' : '“Contact name” equals "Ada".'
          await browserExpect(page.getByText(explanation, { exact: true })).toBeVisible()
          expect(await revision()).toBe(beforeLogic)
          await applyVisibility.click()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeLogic + 1n)
          await page.getByRole('tab', { name: 'Expression', exact: true }).click()
          await browserExpect(page.getByText(explanation, { exact: true })).toBeVisible()
          const ruleSource = page.getByRole('textbox', { name: 'WFX expression', exact: true })
          const explanationReference = Object.values((await savedEditorDraft(remote)).schema.nodes).find(node => node.label?.en === 'Contact name')
          if (explanationReference?.kind !== 'field') throw new Error('Expected the saved contact field')
          await ruleSource.fill(`${explanationReference.key} == 'Updated'`)
          await browserExpect(page.getByText('“Contact name” equals "Updated".', { exact: true })).toBeVisible()
          await ruleSource.fill(`length(${explanationReference.key}) > 3`)
          await browserExpect(page.getByText('This expression has no plain-language explanation.', { exact: true })).toBeVisible()
          await page.getByRole('tab', { name: 'Visual', exact: true }).click()
          expect(await revision()).toBe(beforeLogic + 1n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const detailsInput = page.getByRole('textbox', { name: 'Long text', exact: true })
          await browserExpect(detailsInput).toHaveCount(0)
          await page.getByRole('textbox', { name: 'Contact name', exact: true }).fill('Ada')
          await browserExpect(detailsInput).toBeVisible()
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await canvas.getByRole('button', { name: 'Select Contact name', exact: true }).click()
          await logic.click()
          await visibility.click()
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
          await reference.click()
          await page.getByRole('option', { name: 'Long text', exact: true }).click()
          await comparison.click()
          await page.getByRole('option', { name: 'Equals', exact: true }).click()
          await compareValue.fill('Ada')
          await applyVisibility.click()
          await browserExpect(page.getByText('This rule would create a circular dependency.', { exact: true })).toBeVisible()
          expect(await revision()).toBe(beforeLogic + 1n)
          await pressHistoryButton(page, 'Undo')
          await browserExpect(draft).toBeVisible()
          const beforeCompoundRule = await revision()
          await canvas.getByRole('button', { name: 'Select Long text', exact: true }).click()
          await logic.click()
          await visibility.click()
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
          await reference.click()
          await page.getByRole('option', { name: 'Contact name', exact: true }).click()
          await compareValue.fill('Ada')
          const addCondition = page.getByRole('button', { name: 'Add condition', exact: true })
          await addCondition.press('Enter')
          const secondCondition = page.getByRole('group', { name: 'Condition 2', exact: true })
          const secondReference = secondCondition.getByRole('combobox', { name: 'Field to compare', exact: true })
          await browserExpect(secondReference).toBeFocused()
          await browserExpect(applyVisibility).toBeDisabled()
          await secondReference.press('Enter')
          await page.getByRole('option', { name: 'Contact name', exact: true }).click()
          await secondCondition.getByRole('textbox', { name: 'Compare with', exact: true }).fill('Zeynep')
          const matchConditions = page.getByRole('combobox', { name: 'Match conditions', exact: true })
          await browserExpect(matchConditions).toHaveText('All conditions')
          await matchConditions.click()
          await page.getByRole('option', { name: 'Any condition', exact: true }).click()
          expect(await revision()).toBe(beforeCompoundRule)
          await applyVisibility.click()
          await expect.poll(revision).toBe(beforeCompoundRule + 1n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const compoundInput = page.getByRole('textbox', { name: 'Contact name', exact: true })
          await compoundInput.fill('Other')
          await browserExpect(detailsInput).toHaveCount(0)
          await compoundInput.fill('Ada')
          await browserExpect(detailsInput).toBeVisible()
          await compoundInput.fill('Zeynep')
          await browserExpect(detailsInput).toBeVisible()
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await logic.click()
          await browserExpect(matchConditions).toHaveText('Any condition')
          await browserExpect(secondCondition.getByRole('textbox', { name: 'Compare with', exact: true })).toHaveValue('Zeynep')
          await page.getByRole('button', { name: 'Remove condition 2', exact: true }).press('Enter')
          await browserExpect(matchConditions).toHaveCount(0)
          await browserExpect(reference).toBeFocused()
          expect(await revision()).toBe(beforeCompoundRule + 1n)
          await page.getByRole('button', { name: 'Add group', exact: true }).press('Enter')
          const innerGroup = page.getByRole('group', { name: 'Group 2', exact: true })
          await browserExpect(innerGroup.getByRole('group', { name: 'Condition 1', exact: true })
            .getByRole('combobox', { name: 'Field to compare', exact: true })).toBeFocused()
          for (const [number, answer] of [[1, 'Ada'], [2, 'Blocked']] as const) {
            const innerCondition = innerGroup.getByRole('group', { name: `Condition ${number}`, exact: true })
            await innerCondition.getByRole('combobox', { name: 'Field to compare', exact: true }).click()
            await page.getByRole('option', { name: 'Contact name', exact: true }).click()
            await innerCondition.getByRole('textbox', { name: 'Compare with', exact: true }).fill(answer)
          }
          const innerMatch = innerGroup.getByRole('combobox', { name: 'Match conditions', exact: true })
          await browserExpect(innerMatch).toHaveText('All conditions')
          await innerMatch.click()
          await page.getByRole('option', { name: 'Any condition', exact: true }).click()
          await innerGroup.getByRole('switch', { name: 'Invert group result', exact: true }).press('Space')
          expect(await revision()).toBe(beforeCompoundRule + 1n)
          await applyVisibility.click()
          await expect.poll(revision).toBe(beforeCompoundRule + 2n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await compoundInput.fill('Ada')
          await browserExpect(detailsInput).toBeVisible()
          await compoundInput.fill('Blocked')
          await browserExpect(detailsInput).toHaveCount(0)
          await compoundInput.fill('Other')
          await browserExpect(detailsInput).toBeVisible()
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await logic.click()
          await browserExpect(innerMatch).toHaveText('Any condition')
          await browserExpect(innerGroup.getByRole('switch', { name: 'Invert group result', exact: true })).toBeChecked()
          await innerGroup.getByRole('button', { name: 'Remove condition 2', exact: true }).press('Enter')
          await browserExpect(innerGroup).toHaveCount(0)
          await browserExpect(secondCondition.getByRole('button', { name: 'Invert condition', exact: true })).toHaveAttribute('aria-pressed', 'true')
          const undoCompound = page.getByRole('button', { name: 'Undo', exact: true })
          await undoCompound.click()
          await expect.poll(revision).toBe(beforeCompoundRule + 3n)
          await undoCompound.click()
          await expect.poll(revision).toBe(beforeCompoundRule + 4n)
          const beforeConditionalRequired = await revision()
          await canvas.getByRole('button', { name: 'Select Long text', exact: true }).click()
          await logic.click()
          await page.getByRole('button', { name: 'Required', exact: true }).click()
          const requirement = page.getByRole('combobox', { name: 'Require this field', exact: true })
          await requirement.click()
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
          await reference.click()
          await page.getByRole('option', { name: 'Contact name', exact: true }).click()
          await compareValue.fill('Ada')
          await page.getByRole('button', { name: 'Apply requirement rule', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeConditionalRequired + 1n)
          await page.getByRole('tab', { name: 'General', exact: true }).click()
          const requiredToggle = page.getByRole('switch', { name: 'Required field', exact: true })
          await browserExpect(requiredToggle).toBeDisabled()
          await browserExpect(requiredToggle).toHaveAccessibleDescription('Controlled by a rule in Logic.')
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(detailsInput).not.toHaveAttribute('required', '')
          const ruleInput = page.getByRole('textbox', { name: 'Contact name', exact: true })
          await ruleInput.fill('Ada')
          await browserExpect(detailsInput).toHaveAttribute('required', '')
          await detailsInput.press('Tab')
          await browserExpect(detailsInput).toHaveAttribute('aria-invalid', 'true')
          await ruleInput.fill('Zeynep')
          await browserExpect(detailsInput).not.toHaveAttribute('required', '')
          await browserExpect(detailsInput).not.toHaveAttribute('aria-invalid', 'true')
          expect(await revision()).toBe(beforeConditionalRequired + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await pressHistoryButton(page, 'Undo')
          await browserExpect(draft).toBeVisible()
          await canvas.getByRole('button', { name: 'Select Long text', exact: true }).click()
          await logic.click()
          const beforeAccessRules = await revision()
          await visibility.click()
          await page.getByRole('option', { name: 'Hidden', exact: true }).click()
          await applyVisibility.click()
          await expect.poll(revision).toBe(beforeAccessRules + 1n)
          await browserExpect(visibility).toHaveText('Hidden')
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(detailsInput).toHaveCount(0)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await logic.click()
          await browserExpect(visibility).toHaveText('Hidden')
          await pressHistoryButton(page, 'Undo')
          await expect.poll(revision).toBe(beforeAccessRules + 2n)
          await page.getByRole('button', { name: 'Availability', exact: true }).click()
          await page.getByRole('combobox', { name: 'Enable this field', exact: true }).click()
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
          await reference.click()
          await page.getByRole('option', { name: 'Contact name', exact: true }).click()
          await comparison.click()
          await page.getByRole('option', { name: 'Does not equal', exact: true }).click()
          await compareValue.fill('Blocked')
          await page.getByRole('button', { name: 'Apply availability rule', exact: true }).click()
          await expect.poll(revision).toBe(beforeAccessRules + 3n)
          await page.getByRole('button', { name: 'Read-only', exact: true }).click()
          await page.getByRole('combobox', { name: 'Lock this field', exact: true }).click()
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
          await reference.click()
          await page.getByRole('option', { name: 'Contact name', exact: true }).click()
          await compareValue.fill('Locked')
          await page.getByRole('button', { name: 'Apply read-only rule', exact: true }).click()
          await expect.poll(revision).toBe(beforeAccessRules + 4n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(detailsInput).toBeEditable()
          await detailsInput.fill('Keep this answer')
          await ruleInput.fill('Locked')
          await browserExpect(detailsInput).toHaveAttribute('readonly', '')
          await browserExpect(detailsInput).toBeEnabled()
          await browserExpect(detailsInput).toHaveValue('Keep this answer')
          await ruleInput.fill('Blocked')
          await browserExpect(detailsInput).toBeDisabled()
          expect(await revision()).toBe(beforeAccessRules + 4n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await pressHistoryButton(page, 'Undo')
          await expect.poll(revision).toBe(beforeAccessRules + 5n)
          await pressHistoryButton(page, 'Undo')
          await expect.poll(revision).toBe(beforeAccessRules + 6n)
          await logic.click()
          const beforeExpressions = await revision()
          const visualTab = page.getByRole('tab', { name: 'Visual', exact: true })
          await page.getByRole('tab', { name: 'Expression', exact: true }).press('Enter')
          const expression = page.getByRole('textbox', { name: 'WFX expression', exact: true })
          await browserExpect(expression).toHaveValue('true')
          await expression.selectText()
          await page.getByRole('button', { name: 'Insert reference', exact: true }).click()
          const contactReference = page.getByRole('menuitem', { name: /Contact name/u })
          const insertedKey = await contactReference.locator('code').textContent()
          const referencedCard = page.locator('[data-node-id]').filter({ hasText: 'Contact name' })
          await contactReference.hover()
          await browserExpect(referencedCard).toHaveAttribute('data-referenced', '')
          await browserExpect(referencedCard).toHaveCSS('outline-style', 'dashed')
          const formIdReference = page.getByRole('menuitem', { name: '$form.id', exact: true })
          await formIdReference.hover()
          await browserExpect(referencedCard).not.toHaveAttribute('data-referenced', '')
          await formIdReference.press('c')
          await browserExpect(contactReference).toBeFocused()
          await browserExpect(referencedCard).toHaveAttribute('data-referenced', '')
          await contactReference.press('Escape')
          await browserExpect(referencedCard).not.toHaveAttribute('data-referenced', '')
          await expression.selectText()
          await page.getByRole('button', { name: 'Insert reference', exact: true }).press('Enter')
          await contactReference.hover()
          await browserExpect(referencedCard).toHaveAttribute('data-referenced', '')
          await contactReference.click()
          await browserExpect(referencedCard).not.toHaveAttribute('data-referenced', '')
          await browserExpect(canvas.getByRole('button', { name: 'Select Long text', exact: true })).toHaveAttribute('aria-pressed', 'true')
          await browserExpect(expression).toHaveValue(insertedKey ?? expect.unreachable())
          await browserExpect(expression).toBeFocused()
          await expression.fill('$for')
          await expression.press('End')
          await expression.press('Control+Space')
          await page.getByRole('menuitem', { name: '$form.locale', exact: true }).press('Enter')
          await browserExpect(expression).toHaveValue('$form.locale')
          if (mode === 'production') {
            await expression.fill('isF')
            await expression.press('End')
            await expression.press('Control+Space')
            await page.getByRole('menuitem', { name: /^isFilled/u }).press('Enter')
            await browserExpect(expression).toHaveValue('isFilled()')
            await expect.poll(() => expression.evaluate(control => control.selectionStart)).toBe('isFilled('.length)
          }
          expect(await revision()).toBe(beforeExpressions)
          await expression.fill('true and\n')
          await browserExpect(expression).toHaveAccessibleDescription('Check the expression at line 2, character 1.')
          await browserExpect(applyVisibility).toBeDisabled()
          await expression.fill('42')
          await applyVisibility.click()
          await browserExpect(expression).toHaveAccessibleDescription('Use accessible fields and an expression that returns true or false.')
          expect(await revision()).toBe(beforeExpressions)
          const combinedExpression = '(true or false) and false'
          await expression.fill(combinedExpression)
          const ink = page.locator('[data-wfx-ink]')
          const tokens = ink.locator('[data-wfx-highlight]')
          await browserExpect(tokens).toHaveText(combinedExpression)
          await browserExpect(tokens.locator('[data-wfx-token="keyword"]').getByText('and', { exact: true })).toBeVisible()
          await browserExpect(expression).toHaveCSS('color', 'rgba(0, 0, 0, 0)')
          await page.emulateMedia({ forcedColors: 'active' })
          await browserExpect(ink).toBeHidden()
          await browserExpect(expression).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)')
          await page.emulateMedia({ forcedColors: 'none' })
          await expression.fill('$form.locale == "tr"')
          const defaultInk = await ink.evaluate(layer => layer.ownerDocument.defaultView?.getComputedStyle(layer).color)
          const contextToken = tokens.locator('[data-wfx-token="meta"]')
          await browserExpect(contextToken).toHaveText('$form')
          await browserExpect(contextToken).not.toHaveCSS('color', defaultInk ?? '')
          await expression.fill('"<caption>" == "<caption>"')
          await browserExpect(tokens).toHaveText('"<caption>" == "<caption>"')
          await browserExpect(tokens.locator('caption')).toHaveCount(0)
          const scrollSource = 'true\n'.padEnd(18, '\n') + ' '.repeat(200) + 'and true'
          await expression.fill(scrollSource)
          await expression.press('Control+End')
          await expect.poll(() => expression.evaluate(control => control.scrollLeft)).toBeGreaterThan(0)
          await expect.poll(() => expression.evaluate(control => control.scrollTop)).toBeGreaterThan(0)
          await expect.poll(async () => {
            const positions = await expression.evaluate(control => [`${control.scrollLeft}px`, `${control.scrollTop}px`])
            const offsets = await ink.evaluate(layer => {
              const style = layer.ownerDocument.defaultView?.getComputedStyle(layer)
              return [style?.getPropertyValue('--wfx-scroll-x'), style?.getPropertyValue('--wfx-scroll-y')]
            })
            return offsets.join(',') === positions.join(',')
          }).toBe(true)
          await expression.fill(combinedExpression)
          await applyVisibility.click()
          await expect.poll(revision).toBe(beforeExpressions + 1n)
          await browserExpect(visualTab).toBeDisabled()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(detailsInput).toHaveCount(0)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await logic.click()
          await browserExpect(expression).toHaveValue(combinedExpression)
          await expression.fill('true')
          await applyVisibility.click()
          await expect.poll(revision).toBe(beforeExpressions + 2n)
          await visualTab.press('Enter')
          await browserExpect(visibility).toHaveText('Always')
          const undoExpression = page.getByRole('button', { name: 'Undo', exact: true })
          await browserExpect(undoExpression).toBeEnabled()
          await undoExpression.press('Enter')
          await expect.poll(revision).toBe(beforeExpressions + 3n)
          await browserExpect(undoExpression).toBeEnabled()
          await undoExpression.press('Enter')
          await expect.poll(revision).toBe(beforeExpressions + 4n)
          await canvas.getByRole('button', { name: 'Select Contact name', exact: true }).click()
          const resize = canvas.getByRole('slider', { name: 'Resize Contact name', exact: true })
          await browserExpect(resize).toHaveAttribute('aria-valuenow', '12')
          const beforeResize = await revision()
          await resize.press('ArrowLeft')
          await browserExpect(resize).toHaveAttribute('aria-valuenow', '11')
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeResize + 1n)
          const undoResize = page.getByRole('button', { name: 'Undo', exact: true })
          await undoResize.click()
          await browserExpect(resize).toHaveAttribute('aria-valuenow', '12')
          await browserExpect(draft).toBeVisible()
          const beforePointerResize = await revision()
          const gridBox = await canvas.locator('[data-wf-grid]').first().boundingBox()
          if (!gridBox) throw new Error('Expected the editor grid bounds')
          const resizeStart = await center(resize)
          await page.mouse.move(resizeStart.x, resizeStart.y)
          await page.mouse.down()
          await page.mouse.move(resizeStart.x - gridBox.width / 4, resizeStart.y, { steps: 6 })
          await browserExpect(resize).toHaveAttribute('aria-valuenow', '9')
          expect(await revision()).toBe(beforePointerResize)
          await page.keyboard.press('Escape')
          await page.mouse.up()
          await browserExpect(resize).toHaveAttribute('aria-valuenow', '12')
          expect(await revision()).toBe(beforePointerResize)
          await page.mouse.move(resizeStart.x, resizeStart.y)
          await page.mouse.down()
          await page.mouse.move(resizeStart.x - gridBox.width / 4, resizeStart.y, { steps: 6 })
          await browserExpect(resize).toHaveAttribute('aria-valuenow', '9')
          await page.mouse.up()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforePointerResize + 1n)
          await undoResize.click()
          await browserExpect(resize).toHaveAttribute('aria-valuenow', '12')
          await browserExpect(draft).toBeVisible()
          const paletteGrip = await center(page.getByRole('button', { name: 'Drag Number to the form', exact: true }))
          const firstCard = await center(canvas.locator('[data-node-id]').filter({ hasText: 'Contact name' }))
          const beforePaletteDrop = await revision()
          await page.mouse.move(paletteGrip.x, paletteGrip.y)
          await page.mouse.down()
          await page.mouse.move(firstCard.x, firstCard.y, { steps: 6 })
          await browserExpect(canvas.locator('[data-insert-before]').getByText('Contact name', { exact: true })).toBeVisible()
          await page.mouse.up()
          await browserExpect(canvas.locator('[data-node-id] label')).toHaveText(['Number', 'Contact name', 'Long text'])
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforePaletteDrop + 1n)
          await pressHistoryButton(page, 'Undo')
          await browserExpect(canvas.getByText('Number', { exact: true })).toHaveCount(0)
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
          await browserExpect(canvas.getByText('Number', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          await page.reload()
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()
          await browserExpect(canvas.getByText('Number', { exact: true })).toBeVisible()

          const contact = canvas.locator('[data-node-id]').filter({ hasText: 'Contact name' })
          const labels = canvas.locator('[data-node-id]').getByText(/^(Contact name|Long text|Number)$/, { exact: true })
          const originalOrder = ['Contact name', 'Long text', 'Number']
          const movedOrder = ['Long text', 'Contact name', 'Number']
          const handle = contact.getByRole('button', { name: 'Move Contact name', exact: true })
          const revisionBeforeMove = await revision()
          await handle.focus()
          await page.keyboard.press('Space')
          await page.keyboard.press('ArrowDown')
          await browserExpect(canvas.locator('[data-drop-target]').getByText('Long text', { exact: true })).toBeVisible()
          await page.keyboard.press('Escape')
          await browserExpect(handle).toBeFocused()
          await browserExpect(labels).toHaveText(originalOrder)
          expect(await revision()).toBe(revisionBeforeMove)

          await page.keyboard.press('Space')
          await page.keyboard.press('ArrowDown')
          await page.keyboard.press('Space')
          await browserExpect(labels).toHaveText(movedOrder)
          await browserExpect(handle).toBeFocused()
          await browserExpect(draft).toBeVisible()
          const afterKeyboard = await revision()
          expect(afterKeyboard).toBe(revisionBeforeMove + 1n)

          const grip = await center(handle)
          await page.mouse.move(grip.x, grip.y)
          await page.mouse.down()
          await page.mouse.move(10, 10, { steps: 6 })
          await page.mouse.up()
          await browserExpect(labels).toHaveText(movedOrder)
          expect(await revision()).toBe(afterKeyboard)

          const destination = await center(canvas.locator('[data-node-id]').filter({ hasText: 'Long text' }))
          await page.mouse.move(grip.x, grip.y)
          await page.mouse.down()
          await page.mouse.move(destination.x, destination.y, { steps: 6 })
          await browserExpect(canvas.locator('[data-drop-target]').getByText('Long text', { exact: true })).toBeVisible()
          await page.mouse.up()
          await browserExpect(labels).toHaveText(originalOrder)
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(afterKeyboard + 1n)
          await page.getByRole('button', { name: 'Undo', exact: true }).click()
          await browserExpect(labels).toHaveText(movedOrder)
          await browserExpect(draft).toBeVisible()
          await page.reload()
          await browserExpect(labels).toHaveText(movedOrder)

          await canvas.getByRole('button', { name: 'Select Number', exact: true }).click()
          const longName = 'İletişim '.repeat(22) + '🌱'
          await page.getByLabel('Field label').fill(longName)
          await page.getByRole('button', { name: 'Apply changes' }).click()
          await browserExpect(draft).toBeVisible()
          const beforeLongMove = await revision()
          await canvas.getByRole('button', { name: `Move ${longName}`, exact: true }).focus()
          await page.keyboard.press('Space')
          await page.keyboard.press('ArrowUp')
          await page.keyboard.press('Space')
          await browserExpect(canvas.locator('[data-node-id] label')).toHaveText(['Long text', longName, 'Contact name'])
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeLongMove + 1n)
          const undo = page.getByRole('button', { name: 'Undo', exact: true })
          await undo.click()
          await browserExpect(draft).toBeVisible()
          await undo.click()
          await browserExpect(labels).toHaveText(movedOrder)
          await browserExpect(draft).toBeVisible()

          await canvas.getByRole('button', { name: 'Select Number', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          const numberOptions = page.getByRole('tabpanel', { name: 'Field options', exact: true })
          await numberOptions.getByLabel('Minimum', { exact: true }).fill('10')
          await numberOptions.getByLabel('Maximum', { exact: true }).fill('4')
          const revisionBeforeOptions = await revision()
          await numberOptions.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(numberOptions.getByRole('alert')).toBeVisible()
          expect(await revision()).toBe(revisionBeforeOptions)
          await numberOptions.getByLabel('Maximum', { exact: true }).fill('20')
          await numberOptions.getByLabel('Unit', { exact: true }).fill('kg')
          await numberOptions.getByRole('switch', { name: 'Use thousands separators', exact: true }).click()
          await numberOptions.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(revisionBeforeOptions + 1n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const quantity = page.getByRole('spinbutton', { name: 'Number', exact: true })
          await browserExpect(quantity).toHaveAttribute('min', '10')
          await browserExpect(quantity).toHaveAttribute('max', '20')
          await browserExpect(quantity).toHaveAttribute('type', 'text')
          await browserExpect(quantity).toHaveAccessibleDescription('kg')
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await undo.click()
          await browserExpect(draft).toBeVisible()
          await browserExpect(canvas.getByText('kg', { exact: true })).toHaveCount(0)

          await contact.click({ position: { x: 7, y: 7 } })
          await browserExpect(page.getByLabel('Field label')).toHaveValue('Contact name')
          const selectionButton = contact.getByRole('button', { name: 'Select Contact name', exact: true })
          const copied = await selectionButton.evaluate((element, type) => {
            const { ClipboardEvent, DataTransfer } = globalThis as typeof globalThis & BrowserClipboard
            const data = new DataTransfer()
            const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data })
            element.dispatchEvent(event)
            return { used: event.defaultPrevented, text: data.getData('text/plain'), fragment: data.getData(type) }
          }, builderClipboardType)
          expect(copied).toMatchObject({ used: true, text: 'Contact name' })
          expect(copied.fragment).toContain('wrongform/nodes')
          const clipboard = { type: builderClipboardType, ...copied }
          const paste = (element: { dispatchEvent(event: unknown): boolean }, { type, fragment, text }: typeof clipboard) => {
            const { ClipboardEvent, DataTransfer } = globalThis as typeof globalThis & BrowserClipboard
            const data = new DataTransfer()
            data.setData(type, fragment)
            data.setData('text/plain', text)
            const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
            element.dispatchEvent(event)
            return event.defaultPrevented
          }
          const beforePaste = await revision()
          expect(await page.getByLabel('Field label').evaluate(paste, clipboard)).toBe(false)
          expect(await revision()).toBe(beforePaste)
          const receiver = await browserContext.newPage()
          try {
            await receiver.goto(`${origin}/admin/forms/${receivingForm}/builder`)
            const target = receiver.getByRole('region', { name: 'Form canvas' })
            await browserExpect(target).toBeVisible()
            expect(await target.evaluate(paste, clipboard)).toBe(true)
            await browserExpect(target.getByText('Contact name', { exact: true })).toBeVisible()
            await browserExpect(receiver.getByText('Draft saved', { exact: true })).toBeVisible()
            expect(await revision()).toBe(beforePaste)
          } finally { await receiver.close() }
          expect(await selectionButton.evaluate(paste, clipboard)).toBe(true)
          await browserExpect(canvas.locator('[data-node-id][data-selected]').getByText('Contact name', { exact: true })).toBeVisible()
          await browserExpect(canvas.locator('[data-node-id] label')).toHaveText([...movedOrder, 'Contact name'])
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforePaste + 1n)
          await undo.click()
          await browserExpect(labels).toHaveText(movedOrder)
          await browserExpect(draft).toBeVisible()
          await contact.click({ position: { x: 7, y: 7 } })
          await contact.getByRole('button', { name: 'Select Contact name', exact: true }).press('Control+d')
          const matchingLabels = page.locator('[data-node-id]').getByText('Contact name', { exact: true })
          await browserExpect(matchingLabels).toHaveCount(2)
          await browserExpect(draft).toBeVisible()
          await page.getByLabel('Field label').press('End')
          await page.getByLabel('Field label').press('Delete')
          await browserExpect(matchingLabels).toHaveCount(2)
          await canvas.getByRole('button', { name: 'Select Contact name', exact: true }).last().press('Delete')
          await browserExpect(matchingLabels).toHaveCount(1)
          await browserExpect(page.getByRole('heading', { name: 'Field settings' })).toBeFocused()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Undo', exact: true }).click()
          await browserExpect(matchingLabels).toHaveCount(2)
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Redo', exact: true }).click()
          await browserExpect(matchingLabels).toHaveCount(1)
          await browserExpect(draft).toBeVisible()
          await contact.click({ position: { x: 7, y: 7 } })
          await page.getByLabel('Placeholder text').fill('Your full name')
          await page.getByRole('button', { name: 'Apply changes' }).press('Enter')
          await page.getByRole('switch', { name: 'Required field' }).click()
          await page.getByRole('combobox', { name: 'Field width' }).click()
          await page.getByRole('option', { name: '6 of 12 columns', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          const beforePreview = await revision()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(page.getByRole('button', { name: 'Move Contact name', exact: true })).toHaveCount(0)
          await page.getByRole('button', { name: 'Phone', exact: true }).click()
          const testInput = page.getByRole('textbox', { name: 'Contact name' })
          await browserExpect(testInput).toBeEditable()
          await browserExpect(testInput).toHaveAttribute('placeholder', 'Your full name')
          await browserExpect(testInput).toHaveAttribute('required', '')
          await testInput.fill('Preview name')
          await page.getByRole('button', { name: 'Reset preview' }).click()
          await browserExpect(testInput).toHaveValue('')
          expect(await revision()).toBe(beforePreview)

          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add page', exact: true }).click()
          await browserExpect(page.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page')
          await browserExpect(draft).toBeVisible()
          const firstPageTab = page.getByRole('button', { name: 'Page 1', exact: true })
          const secondPageTab = page.getByRole('button', { name: 'Page 2', exact: true })
          const fieldCard = canvas.locator('[data-node-id]').filter({ hasText: 'Contact name' })
          const crossPageHandle = canvas.getByRole('button', { name: 'Move Contact name', exact: true })
          const targetTab = page.locator('[data-page-drop-target="true"]').getByRole('button', { name: 'Page 2', exact: true })
          const moveUndo = page.getByRole('button', { name: 'Undo', exact: true })
          await firstPageTab.click()
          const contactId = await fieldCard.getAttribute('data-node-id')
          const beforePageMove = await revision()
          const sourceGrip = await center(crossPageHandle)
          const targetPageCenter = await center(secondPageTab)
          await page.mouse.move(sourceGrip.x, sourceGrip.y)
          await page.mouse.down()
          await page.mouse.move(targetPageCenter.x, targetPageCenter.y, { steps: 12 })
          await browserExpect(targetTab).toBeVisible()
          await page.mouse.up()
          await browserExpect(secondPageTab).toHaveAttribute('aria-current', 'page')
          await browserExpect(fieldCard).toHaveAttribute('data-node-id', contactId ?? '')
          await browserExpect(fieldCard.getByRole('button', { name: 'Select Contact name', exact: true })).toBeFocused()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforePageMove + 1n)
          await moveUndo.click()
          await browserExpect(fieldCard).toHaveCount(0)
          await browserExpect(draft).toBeVisible()
          await firstPageTab.click()
          const beforeKeyboardPageMove = await revision()
          await crossPageHandle.press('Space')
          await crossPageHandle.press('ArrowUp')
          if (!await targetTab.count()) await crossPageHandle.press('ArrowRight')
          await browserExpect(targetTab).toBeVisible()
          await crossPageHandle.press('Space')
          await browserExpect(secondPageTab).toHaveAttribute('aria-current', 'page')
          await browserExpect(fieldCard).toHaveAttribute('data-node-id', contactId ?? '')
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeKeyboardPageMove + 1n)
          await moveUndo.click()
          await browserExpect(fieldCard).toHaveCount(0)
          await browserExpect(draft).toBeVisible()
          const beforePageSettings = await revision()
          const pageSettings = page.getByRole('button', { name: 'Page settings', exact: true })
          await pageSettings.click()
          const pageSettingsDialog = page.getByRole('dialog', { name: 'Page settings', exact: true })
          const titleInput = pageSettingsDialog.getByRole('textbox', { name: 'Page title', exact: true })
          const applyPageSettings = pageSettingsDialog.getByRole('button', { name: 'Apply page changes', exact: true })
          await browserExpect(titleInput).toBeFocused()
          await titleInput.fill('Availability')
          await pageSettingsDialog.getByRole('textbox', { name: 'Page description', exact: true }).fill('Tell us when you can start.')
          await applyPageSettings.click()
          await browserExpect(pageSettings).toBeFocused()
          await browserExpect(page.getByRole('button', { name: 'Availability', exact: true })).toHaveAttribute('aria-current', 'page')
          await browserExpect(canvas.getByRole('heading', { name: 'Availability', exact: true })).toBeVisible()
          await browserExpect(canvas.getByText('Tell us when you can start.', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforePageSettings + 2n)
          const beforePageReorder = await revision()
          const pageStrip = page.getByRole('navigation', { name: 'Form pages', exact: true })
          const moveAvailability = pageStrip.getByRole('button', { name: 'Move Availability', exact: true })
          const pageButtons = pageStrip.getByRole('button', { name: /^(Availability|Page [12])$/u })
          await moveAvailability.press('Space')
          await moveAvailability.press('ArrowLeft')
          await moveAvailability.press('Escape')
          await browserExpect(pageButtons).toHaveText(['Page 1', 'Availability'])
          expect(await revision()).toBe(beforePageReorder)
          await moveAvailability.press('Space')
          await moveAvailability.press('ArrowLeft')
          await moveAvailability.press('Space')
          await browserExpect(pageButtons).toHaveText(['Availability', 'Page 2'])
          await browserExpect(pageStrip.getByRole('button', { name: 'Availability', exact: true })).toHaveAttribute('aria-current', 'page')
          await browserExpect(moveAvailability).toBeFocused()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforePageReorder + 1n)
          const undoPageOrder = page.getByRole('button', { name: 'Undo', exact: true })
          await undoPageOrder.click()
          await browserExpect(pageButtons).toHaveText(['Page 1', 'Availability'])
          await browserExpect(draft).toBeVisible()
          const handlePosition = await center(moveAvailability)
          const pageTarget = await center(pageStrip.getByRole('button', { name: 'Page 1', exact: true }))
          await page.mouse.move(handlePosition.x, handlePosition.y)
          await page.mouse.down()
          await page.mouse.move(pageTarget.x, pageTarget.y, { steps: 12 })
          await browserExpect(pageStrip.locator('[data-page-drop-target="true"]').getByRole('button', { name: 'Page 1', exact: true })).toBeVisible()
          await page.mouse.up()
          await browserExpect(pageButtons).toHaveText(['Availability', 'Page 2'])
          await browserExpect(canvas.getByText('Tell us when you can start.', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          await undoPageOrder.click()
          await browserExpect(pageButtons).toHaveText(['Page 1', 'Availability'])
          await browserExpect(draft).toBeVisible()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const previewPanel = page.getByRole('tabpanel', { name: 'Preview', exact: true })
          await browserExpect(previewPanel.getByRole('combobox', { name: 'Form language' })).toHaveCount(0)
          await browserExpect(previewPanel.getByRole('heading', { name: 'Availability', exact: true })).toBeVisible()
          await browserExpect(previewPanel.getByText('Tell us when you can start.', { exact: true })).toBeVisible()
          await browserExpect(pageSettings).toHaveCount(0)
          await browserExpect(moveAvailability).toHaveCount(0)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          const pageUndo = page.getByRole('button', { name: 'Undo', exact: true })
          await pageUndo.click()
          await browserExpect(page.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page')
          await browserExpect(canvas.getByText('Tell us when you can start.', { exact: true })).toHaveCount(0)
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Redo', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await pageSettings.click()
          await browserExpect(titleInput).toHaveValue('Availability')
          await titleInput.clear()
          await pageSettingsDialog.getByRole('textbox', { name: 'Page description', exact: true }).clear()
          await applyPageSettings.click()
          await browserExpect(page.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page')
          await browserExpect(canvas.getByText('Tell us when you can start.', { exact: true })).toHaveCount(0)
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Add Number', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const publish = page.getByRole('button', { name: 'Publish', exact: true })
          const publishDialog = page.getByRole('dialog', { name: 'Publish form', exact: true })
          const publishVersion = publishDialog.getByRole('button', { name: 'Publish version', exact: true })
          const publishedVersions = () => pool.query(`
            SELECT version, notes FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 ORDER BY version
          `, [tenantId, formId])
          const keys: (string | undefined)[] = []
          let firstStatus: number | undefined
          const loseFirstReply = async (route: Route) => {
            keys.push(route.request().headers()['idempotency-key'])
            if (keys.length > 1) return route.continue()
            const delivered = await route.fetch()
            firstStatus = delivered.status()
            await route.abort('failed')
          }
          await page.route('**/publish', loseFirstReply)
          await publish.click()
          await publishDialog.getByLabel('Version notes (optional)').fill('Browser review')
          await publishVersion.click()
          await browserExpect(publishDialog.getByText('The publication response was interrupted. Try again.')).toBeVisible()
          expect(firstStatus).toBe(201)
          await publishVersion.click()
          await browserExpect(publishDialog.getByText('Version 1 published.', { exact: true })).toBeVisible()
          expect(keys).toEqual([expect.any(String), keys[0]])
          expect(await publishedVersions()).toEqual([{ version: 1, notes: 'Browser review' }])
          await publishDialog.getByRole('button', { name: 'Close panel' }).click()
          await page.unroute('**/publish', loseFirstReply)
          const flowSignal = AbortSignal.timeout(10_000)
          const flowBase = await remote.getDraft(flowSignal)
          if (!flowBase.success) throw new Error('Expected the saved draft for the flow preview')
          const flowSchema = flowBase.data.schema
          const startPage = flowSchema.pages[0]
          const contactField = startPage?.children.map(id => flowSchema.nodes[id])
            .find(node => node?.kind === 'field' && node.label?.en === 'Contact name')
          if (!startPage || contactField?.kind !== 'field') throw new Error('Expected the contact field on the first page')
          const flowChange = await remote.submit({
            txId: newId('tx'), source: 'user', baseRev: flowBase.data.rev, ops: [
              { opId: newId('op'), op: { kind: 'form.set', path: ['settings', 'wizard'],
                value: { progress: 'steps', validateOnNext: true, allowBack: true, summaryPage: false } } },
              { opId: newId('op'), op: { kind: 'node.set', nodeId: contactField.id, path: ['label', 'tr'], value: 'İlgili kişi' } },
              { opId: newId('op'), op: { kind: 'page.set', pageId: startPage.id, path: ['description', 'en'], value: 'Tell us who to contact.' } },
            ],
          }, flowSignal)
          expect(flowChange.data?.applied).toHaveLength(3)
          await page.reload()
          await page.getByRole('button', { name: 'Page 1', exact: true }).click()
          await pageSettings.press('Enter')
          await pageSettingsDialog.getByRole('tab', { name: 'Page flow', exact: true }).press('Enter')
          const pageVisibility = pageSettingsDialog.getByRole('textbox', { name: 'Show this page when', exact: true })
          const applyFlow = pageSettingsDialog.getByRole('button', { name: 'Apply page flow', exact: true })
          const beforePageFlow = await revision()
          await pageVisibility.fill('5')
          await applyFlow.press('Enter')
          await browserExpect(pageVisibility).toHaveAttribute('aria-invalid', 'true')
          expect(await revision()).toBe(beforePageFlow)
          const concurrentSignal = AbortSignal.timeout(10_000)
          const concurrentBase = await remote.getDraft(concurrentSignal)
          if (!concurrentBase.success) throw new Error('Expected the draft before a concurrent page change')
          const concurrentFlow = await remote.submit({
            txId: newId('tx'), source: 'user', baseRev: concurrentBase.data.rev, ops: [
              { opId: newId('op'), op: { kind: 'page.set', pageId: startPage.id, path: ['visible'], value: 'not false' } },
            ],
          }, concurrentSignal)
          expect(concurrentFlow.data?.applied).toHaveLength(1)
          await browserExpect(pageSettingsDialog.getByText('Someone updated this page flow while you were editing.')).toBeVisible()
          await browserExpect(applyFlow).toBeDisabled()
          await pageSettingsDialog.getByRole('button', { name: 'Load the saved flow', exact: true }).press('Enter')
          await browserExpect(pageVisibility).toHaveValue('not false')
          await pageVisibility.fill('true')
          const addBranch = pageSettingsDialog.getByRole('button', { name: 'Add branch', exact: true })
          await addBranch.evaluate(button => {
            // Focus must be ready even if the browser has not drawn another frame.
            if (!('click' in button) || typeof button.click !== 'function') throw new Error('Expected the Add branch button')
            const browser = globalThis as typeof globalThis & { requestAnimationFrame(callback: (time: number) => void): number }
            const requestFrame = browser.requestAnimationFrame
            browser.requestAnimationFrame = () => 0
            try { button.click() } finally { browser.requestAnimationFrame = requestFrame }
          })
          const firstBranch = pageSettingsDialog.getByRole('group', { name: 'Branch 1', exact: true })
          const firstBranchCondition = firstBranch.getByRole('textbox', { name: 'Branch condition', exact: true })
          await browserExpect(firstBranchCondition).toBeFocused()
          await firstBranchCondition.fill('false')
          const firstDestination = firstBranch.getByRole('combobox', { name: 'Continue to', exact: true })
          await firstDestination.press('Enter')
          const secondPageOption = page.getByRole('option', { name: 'Page 2', exact: true })
          await browserExpect(secondPageOption).toBeVisible()
          await secondPageOption.press('Enter')
          await browserExpect(firstDestination).toBeFocused()
          await addBranch.press('Enter')
          const secondBranch = pageSettingsDialog.getByRole('group', { name: 'Branch 2', exact: true })
          const secondBranchCondition = secondBranch.getByRole('textbox', { name: 'Branch condition', exact: true })
          await browserExpect(secondBranchCondition).toBeFocused()
          await secondBranchCondition.selectText()
          await secondBranchCondition.press('Control+Space')
          await page.getByRole('menuitem', { name: /Contact name/u }).press('Enter')
          await browserExpect(secondBranchCondition).toHaveValue(contactField.key)
          const buildCondition = secondBranch.getByRole('button', { name: 'Build condition', exact: true })
          await browserExpect(buildCondition).toHaveCount(0)
          await secondBranchCondition.fill('true')
          await buildCondition.press('Enter')
          const visualCondition = page.getByRole('dialog', { name: 'Branch 2', exact: true })
          const matchMode = visualCondition.getByRole('combobox', { name: 'When to match' })
          await matchMode.press('Enter')
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).press('Enter')
          await browserExpect(matchMode).toBeFocused()
          const branchField = visualCondition.getByRole('combobox', { name: 'Field to compare', exact: true })
          await branchField.press('Enter')
          await page.getByRole('option', { name: 'Contact name', exact: true }).press('Enter')
          const branchValue = visualCondition.getByRole('textbox', { name: 'Compare with', exact: true })
          await branchValue.fill('Skip')
          await visualCondition.getByRole('button', { name: 'Use condition', exact: true }).press('Enter')
          await browserExpect(visualCondition).toHaveCount(0)
          await browserExpect(buildCondition).toBeFocused()
          await browserExpect(secondBranchCondition).toHaveValue(`${contactField.key} == "Skip"`)
          expect(await revision()).toBe(beforePageFlow + 1n)
          await buildCondition.press('Enter')
          await browserExpect(branchField).toHaveText('Contact name')
          await browserExpect(branchValue).toHaveValue('Skip')
          await page.keyboard.press('Escape')
          await browserExpect(buildCondition).toBeFocused()
          await secondBranch.getByRole('button', { name: 'Move up', exact: true }).press('Enter')
          await browserExpect(firstBranch.getByRole('textbox', { name: 'Branch condition', exact: true })).toBeFocused()
          await browserExpect(firstBranch.getByRole('combobox', { name: 'Continue to', exact: true })).toHaveText('Submit the form')
          await browserExpect(secondBranch.getByRole('combobox', { name: 'Continue to', exact: true })).toHaveText('Page 2')
          await applyFlow.press('Enter')
          await browserExpect(pageSettingsDialog).toHaveCount(0)
          await expect.poll(revision).toBe(beforePageFlow + 3n)
          await pageUndo.press('Enter')
          await expect.poll(revision).toBe(beforePageFlow + 5n)
          const undoneFlow = await remote.getDraft(AbortSignal.timeout(10_000))
          expect(undoneFlow.data?.schema.pages[0]).toMatchObject({ visible: 'not false' })
          expect(undoneFlow.data?.schema.pages[0]?.next).toBeUndefined()
          await pressHistoryButton(page, 'Redo')
          await expect.poll(revision).toBe(beforePageFlow + 7n)
          const beforeLanguages = await revision()
          const openLanguages = page.getByRole('button', { name: 'Form settings', exact: true })
          await openLanguages.press('Enter')
          const languageDialog = page.getByRole('dialog', { name: 'Form settings', exact: true })
          await languageDialog.getByRole('tab', { name: 'Form languages', exact: true }).press('Enter')
          await browserExpect(languageDialog.getByRole('listitem').filter({ hasText: 'English' }).getByText('Default', { exact: true })).toBeVisible()
          const languageToAdd = languageDialog.getByRole('combobox', { name: 'Language to add' })
          await languageToAdd.press('Enter')
          await page.getByRole('option', { name: 'Other language', exact: true }).press('Enter')
          const customLanguage = languageDialog.getByRole('textbox', { name: 'Language code' })
          const addLanguage = languageDialog.getByRole('button', { name: 'Add language', exact: true })
          await customLanguage.fill('en_US')
          await addLanguage.click()
          await browserExpect(languageDialog.getByRole('alert')).toHaveText('Use a valid language code, such as fr-CA.')
          await customLanguage.fill('EN')
          await addLanguage.click()
          await browserExpect(languageDialog.getByRole('alert')).toHaveText('This language is already available.')
          expect(await revision()).toBe(beforeLanguages)
          await languageToAdd.press('Enter')
          await page.getByRole('option', { name: 'Türkçe', exact: true }).press('Enter')
          await addLanguage.click()
          await browserExpect(languageDialog.getByRole('listitem').filter({ hasText: 'Türkçe' })).toBeVisible()
          await expect.poll(revision).toBe(beforeLanguages + 1n)
          await languageDialog.getByRole('tab', { name: 'Translations', exact: true }).press('Enter')
          await browserExpect(languageDialog.getByRole('combobox', { name: 'Target language' })).toHaveText('Türkçe')
          await languageDialog.getByRole('switch', { name: 'Only missing translations' }).click()
          await browserExpect(languageDialog.getByRole('button', { name: /Contact name Field label/u })).toHaveCount(0)
          const placeholderTranslation = languageDialog.getByRole('button', { name: /Contact name Placeholder text/u })
          await placeholderTranslation.press('Enter')
          const translationSource = languageDialog.getByRole('textbox', { name: 'English', exact: true })
          const translationTarget = languageDialog.getByRole('textbox', { name: 'Türkçe', exact: true })
          await browserExpect(translationSource).toHaveValue('Your full name')
          await browserExpect(translationSource).toHaveAttribute('readonly', '')
          const sourceDesktop = await translationSource.boundingBox() ?? expect.unreachable()
          const targetDesktop = await translationTarget.boundingBox() ?? expect.unreachable()
          expect(targetDesktop.x).toBeGreaterThan(sourceDesktop.x + sourceDesktop.width)
          const originalViewport = page.viewportSize() ?? expect.unreachable()
          await page.setViewportSize({ width: 390, height: 844 })
          const sourcePhone = await translationSource.boundingBox() ?? expect.unreachable()
          const targetPhone = await translationTarget.boundingBox() ?? expect.unreachable()
          expect(targetPhone.y).toBeGreaterThan(sourcePhone.y + sourcePhone.height)
          expect(Math.abs(targetPhone.x - sourcePhone.x)).toBeLessThan(1)
          await page.setViewportSize(originalViewport)
          await translationTarget.fill('Adın ve soyadın')
          await languageDialog.getByRole('button', { name: 'Save translation', exact: true }).press('Enter')
          await browserExpect(placeholderTranslation).toHaveCount(0)
          await expect.poll(revision).toBe(beforeLanguages + 2n)
          await page.keyboard.press('Escape')
          await browserExpect(openLanguages).toBeFocused()
          const beforeFlow = await revision()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await page.getByRole('button', { name: 'Test form flow', exact: true }).click()
          const continueFlow = page.getByRole('button', { name: 'Continue', exact: true })
          const contactInput = page.getByRole('textbox', { name: 'Contact name' })
          const previewLanguage = page.getByRole('combobox', { name: 'Form language', exact: true })
          await browserExpect(previewLanguage).toHaveText('English')
          await contactInput.fill('Alex')
          await previewLanguage.press('Enter')
          await page.getByRole('option', { name: 'Türkçe', exact: true }).press('Enter')
          const turkishContact = page.locator('[lang="tr"]').getByRole('textbox', { name: 'İlgili kişi' })
          await browserExpect(turkishContact).toHaveValue('')
          await browserExpect(turkishContact).toHaveAttribute('placeholder', 'Adın ve soyadın')
          await browserExpect(page.locator('[lang="tr"]').getByText('Tell us who to contact.')).toBeVisible()
          await page.getByRole('button', { name: 'Devam et', exact: true }).click()
          await browserExpect(page.getByText('Bu alan zorunlu.', { exact: true })).toBeVisible()
          await previewLanguage.press('Enter')
          await page.getByRole('option', { name: 'English', exact: true }).press('Enter')
          await browserExpect(contactInput).toHaveValue('')
          await continueFlow.click()
          await browserExpect(page.getByText('This field is required.', { exact: true })).toBeVisible()
          await contactInput.fill('Alex')
          await continueFlow.click()
          await browserExpect(page.getByRole('spinbutton', { name: 'Number', exact: true })).toBeVisible()
          await page.getByRole('button', { name: 'Back one page', exact: true }).click()
          await browserExpect(contactInput).toHaveValue('Alex')
          await page.getByRole('button', { name: 'Phone', exact: true }).click()
          await browserExpect(contactInput).toHaveValue('Alex')
          await contactInput.fill('Skip')
          await continueFlow.click()
          await browserExpect(page.getByText('Test submission passed.', { exact: true })).toBeVisible()
          await browserExpect(page.getByRole('spinbutton', { name: 'Number', exact: true })).toHaveCount(0)
          await page.getByRole('button', { name: 'Reset preview', exact: true }).click()
          await browserExpect(contactInput).toHaveValue('')
          await page.getByRole('button', { name: 'Inspect pages', exact: true }).click()
          await browserExpect(page.getByRole('button', { name: 'Page 2', exact: true })).toBeVisible()
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          expect(await revision()).toBe(beforeFlow)

          await undo.click()
          await expect.poll(revision).toBe(beforeFlow + 1n)
          await undo.click()
          await expect.poll(revision).toBe(beforeFlow + 2n)
          const signal = AbortSignal.timeout(10_000)
          const remoteDraft = await remote.getDraft(signal)
          const issueNode = remoteDraft.data?.schema.pages[1]?.children[0]
          if (!issueNode || !remoteDraft.success) throw new Error('Expected the saved field on page two')
          expect(remoteDraft.data.schema.settings.locales).toEqual(['en'])
          expect(remoteDraft.data.schema.nodes[contactField.id]?.label?.tr).toBe('İlgili kişi')
          expect(remoteDraft.data.schema.nodes[contactField.id]).toMatchObject({ placeholder: { en: 'Your full name' } })
          expect(remoteDraft.data.schema.nodes[contactField.id]).not.toHaveProperty('placeholder.tr')
          await page.getByRole('button', { name: 'Page 1', exact: true }).click()
          await page.getByRole('button', { name: 'Check form', exact: true }).click()
          const check = page.getByRole('dialog', { name: 'Check form', exact: true })
          await browserExpect(check.getByText('No issues found.', { exact: true })).toBeVisible()
          expect(await revision()).toBe(BigInt(remoteDraft.data.rev))
          const remoteChange = await remote.submit({
            txId: newId('tx'), source: 'user', baseRev: remoteDraft.data.rev, ops: [{ opId: newId('op'),
              op: { kind: 'node.set', nodeId: issueNode, path: ['validations'], value: [{ id: 'core-validators/not-installed' }] },
            }],
          }, signal)
          expect(remoteChange.data?.applied).toHaveLength(1)
          await browserExpect(check.getByText('The draft changed. Check it again.', { exact: true })).toBeVisible()
          await check.getByRole('button', { name: 'Check again', exact: true }).click()
          await browserExpect(check.getByText('Validator is unavailable.', { exact: true })).toBeVisible()
          await check.getByRole('button', { name: 'Go to Number', exact: true }).click()
          await browserExpect(check).toHaveCount(0)
          await browserExpect(page.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page')
          const issueTarget = canvas.getByRole('button', { name: 'Select Number', exact: true })
          await browserExpect(issueTarget).toHaveAttribute('aria-pressed', 'true')
          await browserExpect(issueTarget).toBeFocused()
          expect(await revision()).toBe(BigInt(remoteDraft.data.rev + 1))
          await publish.click()
          await publishVersion.click()
          await browserExpect(publishDialog.getByText('Validator is unavailable.', { exact: true })).toBeVisible()
          await publishDialog.getByRole('button', { name: 'Go to Number', exact: true }).click()
          await browserExpect(issueTarget).toBeFocused()
          expect(await publishedVersions()).toEqual([{ version: 1, notes: 'Browser review' }])

          await page.getByRole('button', { name: 'Add Rating', exact: true }).press('Enter')
          await page.getByRole('button', { name: 'Add Scale', exact: true }).press('Enter')
          await page.getByRole('button', { name: 'Add Time', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          await canvas.getByRole('button', { name: 'Select Rating', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByRole('combobox', { name: 'Rating icon', exact: true }).click()
          await page.getByRole('option', { name: 'Hearts', exact: true }).click()
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await canvas.getByRole('button', { name: 'Select Time', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByLabel('Minimum', { exact: true }).fill('08:05')
          await page.getByLabel('Maximum', { exact: true }).fill('17:05')
          await page.getByRole('spinbutton', { name: 'Minute step', exact: true }).fill('15')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          const beforeTimePreview = await revision()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await page.getByRole('button', { name: 'Phone', exact: true }).click()
          const ratingGroup = page.getByRole('radiogroup', { name: 'Rating', exact: true })
          const rating = ratingGroup.getByRole('radio', { name: '3 ♥', exact: true })
          const ratingRows = await ratingGroup.getByRole('radio').evaluateAll(controls => controls.map(control => control.getBoundingClientRect().top))
          expect(ratingRows).toHaveLength(5)
          expect(new Set(ratingRows).size).toBe(1)
          await rating.press('Space')
          await browserExpect(rating).toHaveAttribute('aria-checked', 'true')
          await browserExpect(ratingGroup.locator('[data-score-filled="true"]')).toHaveCount(3)
          await page.keyboard.down('ArrowRight')
          try { await browserExpect(ratingGroup.getByRole('radio', { name: '4 ♥', exact: true })).toBeChecked() }
          finally { await page.keyboard.up('ArrowRight') }
          await browserExpect(ratingGroup.locator('[data-score-filled="true"]')).toHaveCount(4)
          const scale = page.getByRole('radiogroup', { name: 'Scale', exact: true })
          const zero = scale.getByRole('radio', { name: '0', exact: true })
          const scaleRows = await scale.getByRole('radio').evaluateAll(controls => controls.map(control => control.getBoundingClientRect().top))
          expect(scaleRows).toHaveLength(11)
          expect(scaleRows[0]).toBe(scaleRows[1])
          expect(scaleRows[10] ?? expect.unreachable()).toBeGreaterThan(scaleRows[1] ?? expect.unreachable())
          await zero.press('Space')
          await browserExpect(zero).toHaveAttribute('aria-checked', 'true')
          const time = page.getByLabel('Time', { exact: true })
          await browserExpect(time).toHaveAttribute('type', 'time')
          await browserExpect(time).toHaveAttribute('min', '08:05')
          await browserExpect(time).toHaveAttribute('max', '17:05')
          await browserExpect(time).toHaveAttribute('step', '900')
          await time.fill('13:05')
          await time.press('Tab')
          await browserExpect(time).toHaveValue('13:05')
          expect(await revision()).toBe(beforeTimePreview)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Amount of money', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeMoney = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByRole('textbox', { name: 'Currency code', exact: true }).fill('jpy')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await expect.poll(revision).toBe(beforeMoney + 1n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const money = page.getByRole('textbox', { name: 'Amount of money', exact: true })
          await browserExpect(money).toHaveAccessibleDescription('JPY')
          await browserExpect(money).toHaveAttribute('inputmode', 'decimal')
          await money.fill('1200.4')
          await money.press('Tab')
          await browserExpect(money).toHaveAttribute('aria-invalid', 'true')
          await browserExpect(money).toHaveValue('1200.4')
          await money.fill('1200')
          await money.press('Tab')
          await browserExpect(money).not.toHaveAttribute('aria-invalid', 'true')
          await browserExpect(money).toHaveValue('1,200')
          await money.focus()
          await browserExpect(money).toHaveValue('1200')
          expect(await revision()).toBe(beforeMoney + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          const currencies = page.getByRole('combobox', { name: 'Additional currencies', exact: true })
          await currencies.fill('TRY')
          await currencies.press('ArrowDown')
          await currencies.press('Enter')
          await browserExpect(page.getByRole('button', { name: 'Remove TRY', exact: true })).toBeVisible()
          await page.getByRole('textbox', { name: 'Minimum amount', exact: true }).fill('1000,25')
          await page.getByRole('textbox', { name: 'Maximum amount', exact: true }).fill('1600.50')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await expect.poll(revision).toBe(beforeMoney + 2n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const currency = page.getByRole('combobox', { name: 'Amount of money Currency', exact: true })
          await browserExpect(currency).toHaveText('JPY')
          await money.fill('1200')
          await currency.click()
          await page.getByRole('option', { name: 'TRY', exact: true }).click()
          await browserExpect(currency).toHaveText('TRY')
          await browserExpect(money).toHaveValue('1,200.00')
          await money.fill('1000.24')
          await money.press('Tab')
          await browserExpect(money).toHaveAttribute('aria-invalid', 'true')
          await money.fill('1000.25')
          await money.press('Tab')
          await browserExpect(money).not.toHaveAttribute('aria-invalid', 'true')
          await currency.click()
          await page.getByRole('option', { name: 'JPY', exact: true }).click()
          await browserExpect(currency).toHaveText('JPY')
          await browserExpect(money).toHaveValue('1000.25')
          await browserExpect(money).toHaveAttribute('aria-invalid', 'true')
          expect(await revision()).toBe(beforeMoney + 2n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Website URL', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeProtocols = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          const protocolGroup = page.getByRole('group', { name: 'Allowed protocols', exact: true })
          const secureProtocol = protocolGroup.getByRole('checkbox', { name: 'HTTPS', exact: true })
          const standardProtocol = protocolGroup.getByRole('checkbox', { name: 'HTTP', exact: true })
          await browserExpect(secureProtocol).toBeChecked()
          await browserExpect(standardProtocol).toBeChecked()
          await standardProtocol.press('Space')
          await secureProtocol.press('Space')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(page.getByRole('alert')).toBeVisible()
          expect(await revision()).toBe(beforeProtocols)
          await secureProtocol.press('Space')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeProtocols + 1n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const url = page.getByRole('textbox', { name: 'Website URL', exact: true })
          await browserExpect(url).toHaveAttribute('type', 'url')
          await url.fill('http://example.test')
          await url.press('Tab')
          await browserExpect(url).toHaveAttribute('aria-invalid', 'true')
          await browserExpect(page.getByText('Enter a valid value.', { exact: true })).toBeVisible()
          await url.fill('https://example.test')
          await url.press('Tab')
          await browserExpect(url).not.toHaveAttribute('aria-invalid', 'true')
          await browserExpect(url).toHaveValue('https://example.test')
          expect(await revision()).toBe(beforeProtocols + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Single choice', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeChoices = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          const choices = page.getByRole('group', { name: 'Choices', exact: true })
          await choices.getByRole('textbox', { name: 'Option 1', exact: true }).fill('Morning')
          await choices.getByRole('button', { name: 'Add option', exact: true }).click()
          const thirdChoice = choices.getByRole('textbox', { name: 'Option 3', exact: true })
          await browserExpect(thirdChoice).toBeFocused()
          await thirdChoice.fill('Evening')
          const focusedOnRemoval = await choices.getByRole('button', { name: 'Remove option 2', exact: true }).evaluate(button => {
            const view = button.ownerDocument.defaultView
            const fieldset = button.closest('fieldset')
            if (!view || !fieldset || !(button instanceof view.HTMLButtonElement)) return false
            return new Promise<boolean>(resolve => {
              const observer = new view.MutationObserver(() => {
                const remaining = fieldset.querySelectorAll('input[data-choice-label]')
                if (remaining.length !== 2) return
                observer.disconnect()
                view.clearTimeout(timeout)
                resolve(button.ownerDocument.activeElement === remaining[1])
              })
              const timeout = view.setTimeout(() => { observer.disconnect(); resolve(false) }, 1000)
              observer.observe(fieldset, { childList: true, subtree: true })
              button.click()
            })
          })
          expect(focusedOnRemoval).toBe(true)
          await page.getByRole('spinbutton', { name: 'Option columns', exact: true }).fill('2')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeChoices + 1n)
          const [storedChoices] = await pool.query(`
            SELECT n.value->'props'->'options' AS options
            FROM core.forms f CROSS JOIN LATERAL jsonb_each(f.draft_schema->'nodes') n
            WHERE f.tenant_id = $1 AND f.id = $2 AND n.value->>'type' = 'core-fields/radio'
          `, [tenantId, formId])
          expect(storedChoices?.options).toEqual([
            { value: 'option-1', label: { en: 'Morning', tr: 'Seçenek 1' } },
            { value: expect.stringMatching(/^option-/u), label: { en: 'Evening' } },
          ])
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await page.getByRole('button', { name: 'Desktop', exact: true }).click()
          const radio = page.getByRole('radiogroup', { name: 'Single choice', exact: true })
          await browserExpect(radio).toHaveCSS('display', 'grid')
          const morning = radio.getByRole('radio', { name: 'Morning', exact: true })
          const evening = radio.getByRole('radio', { name: 'Evening', exact: true })
          await morning.press('Space')
          await browserExpect(morning).toHaveAttribute('aria-checked', 'true')
          await page.keyboard.down('ArrowDown')
          try { await browserExpect(evening).toHaveAttribute('aria-checked', 'true') }
          finally { await page.keyboard.up('ArrowDown') }
          await page.getByRole('button', { name: 'Phone', exact: true }).click()
          await browserExpect(radio).toHaveCSS('display', 'flex')
          await browserExpect(evening).toHaveAttribute('aria-checked', 'true')
          expect(await revision()).toBe(beforeChoices + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          const beforeChoiceRule = await revision()
          const compareChoice = page.getByRole('combobox', { name: 'Compare with', exact: true })
          await canvas.getByRole('button', { name: 'Select Time', exact: true }).click()
          await logic.click()
          await visibility.click()
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
          await reference.click()
          await page.getByRole('option', { name: 'Single choice', exact: true }).click()
          await browserExpect(applyVisibility).toBeDisabled()
          await compareChoice.press('Space')
          await page.getByRole('option', { name: 'Morning', exact: true }).click()
          await applyVisibility.click()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeChoiceRule + 1n)
          await canvas.getByRole('button', { name: 'Select Single choice', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await choices.getByRole('textbox', { name: 'Option 1', exact: true }).fill('Early shift')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await canvas.getByRole('button', { name: 'Select Time', exact: true }).click()
          await logic.click()
          await browserExpect(compareChoice).toHaveText('Early shift')
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(time).toHaveCount(0)
          await radio.getByRole('radio', { name: 'Early shift', exact: true }).press('Space')
          await browserExpect(time).toBeVisible()
          expect(await revision()).toBe(beforeChoiceRule + 2n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await canvas.getByRole('button', { name: 'Select Single choice', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await choices.getByRole('button', { name: 'Remove option 1', exact: true }).click()
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await canvas.getByRole('button', { name: 'Select Time', exact: true }).click()
          await logic.click()
          await browserExpect(compareChoice).toHaveText('Removed option')
          await browserExpect(applyVisibility).toBeDisabled()
          expect(await revision()).toBe(beforeChoiceRule + 3n)
          await pressHistoryButton(page, 'Undo')
          await browserExpect(compareChoice).toHaveText('Early shift')
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Add Dropdown', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeDropdown = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await choices.getByRole('textbox', { name: 'Option 1', exact: true }).fill('Planning')
          await choices.getByRole('textbox', { name: 'Option 2', exact: true }).fill('Operations')
          const searchOptions = page.getByRole('switch', { name: 'Search options', exact: true })
          await searchOptions.click()
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeDropdown + 1n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const dropdown = page.getByRole('combobox', { name: 'Dropdown', exact: true })
          await dropdown.fill('plan')
          await browserExpect(page.getByRole('option', { name: 'Planning', exact: true })).toBeVisible()
          await browserExpect(page.getByRole('option', { name: 'Operations', exact: true })).toHaveCount(0)
          await dropdown.press('ArrowDown')
          await dropdown.press('Enter')
          await browserExpect(dropdown).toHaveValue('Planning')
          await page.getByRole('button', { name: 'Clear selection', exact: true }).click()
          await browserExpect(dropdown).toHaveValue('')
          await browserExpect(dropdown).toBeFocused()
          expect(await revision()).toBe(beforeDropdown + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await searchOptions.click()
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await dropdown.press('Space')
          const operationChoice = page.getByRole('option', { name: 'Operations', exact: true })
          await operationChoice.press('Space')
          await browserExpect(dropdown).toHaveText('Operations')
          expect(await revision()).toBe(beforeDropdown + 2n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Multiple choice', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeMultiple = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await choices.getByRole('button', { name: 'Add option', exact: true }).click()
          const logistics = choices.getByRole('textbox', { name: 'Option 3', exact: true })
          await browserExpect(logistics).toBeFocused()
          await logistics.fill('Logistics')
          await browserExpect(logistics).toHaveValue('Logistics')
          await page.getByRole('spinbutton', { name: 'Minimum selections', exact: true }).fill('2')
          await page.getByRole('spinbutton', { name: 'Maximum selections', exact: true }).fill('2')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          expect(await revision()).toBe(beforeMultiple + 1n)
          const [storedMultiple] = await pool.query(`
            SELECT n.value->'props' AS props
            FROM core.forms f CROSS JOIN LATERAL jsonb_each(f.draft_schema->'nodes') n
            WHERE f.tenant_id = $1 AND f.id = $2 AND n.value->>'type' = 'core-fields/checkboxes'
          `, [tenantId, formId])
          expect(storedMultiple?.props).toMatchObject({ minSelected: 2, maxSelected: 2, options: [
            { value: 'option-1' }, { value: 'option-2' }, { label: { en: 'Logistics' } },
          ] })
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const multipleChoice = page.getByRole('group', { name: 'Multiple choice', exact: true })
          const firstChoice = multipleChoice.getByRole('checkbox', { name: 'Option 1', exact: true })
          const secondChoice = multipleChoice.getByRole('checkbox', { name: 'Option 2', exact: true })
          const lastChoice = multipleChoice.getByRole('checkbox', { name: 'Logistics', exact: true })
          await browserExpect(multipleChoice).toContainText('Logistics')
          await firstChoice.press('Space')
          await browserExpect(firstChoice).toBeChecked()
          await lastChoice.press('Tab')
          await browserExpect(page.getByText('Choose at least 2 options.', { exact: true })).toBeVisible()
          await secondChoice.press('Space')
          await browserExpect(secondChoice).toBeChecked()
          await browserExpect(lastChoice).toBeDisabled()
          await firstChoice.press('Space')
          await browserExpect(lastChoice).toBeEnabled()
          await lastChoice.press('Space')
          await browserExpect(lastChoice).toBeChecked()
          expect(await revision()).toBe(beforeMultiple + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Multiple-choice dropdown', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeCompactChoices = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByRole('spinbutton', { name: 'Minimum selections', exact: true }).fill('2')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const compactChoices = page.getByRole('button', { name: 'Multiple-choice dropdown', exact: true })
          const firstCompactChoice = page.getByRole('menuitemcheckbox', { name: 'Option 1', exact: true })
          const secondCompactChoice = page.getByRole('menuitemcheckbox', { name: 'Option 2', exact: true })
          await compactChoices.press('Space')
          await firstCompactChoice.press('Space')
          await browserExpect(firstCompactChoice).toHaveAttribute('aria-checked', 'true')
          await firstCompactChoice.press('Escape')
          await browserExpect(compactChoices).toBeFocused()
          await browserExpect(compactChoices).toHaveAttribute('aria-invalid', 'true')
          await compactChoices.press('Enter')
          await secondCompactChoice.press('Space')
          await browserExpect(firstCompactChoice).toHaveAttribute('aria-checked', 'true')
          await browserExpect(secondCompactChoice).toHaveAttribute('aria-checked', 'true')
          await secondCompactChoice.press('Escape')
          await browserExpect(compactChoices).toBeFocused()
          await browserExpect(compactChoices).toHaveAccessibleDescription('Option 1 and Option 2')
          await browserExpect(compactChoices).not.toHaveAttribute('aria-invalid', 'true')
          expect(await revision()).toBe(beforeCompactChoices + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          const beforeMembership = await revision()
          await canvas.getByRole('button', { name: 'Select Website URL', exact: true }).click()
          await logic.click()
          await visibility.click()
          await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
          await reference.click()
          await page.getByRole('option', { name: 'Multiple-choice dropdown', exact: true }).click()
          await browserExpect(comparison).toHaveText('Includes option')
          await compareChoice.click()
          await page.getByRole('option', { name: 'Option 2', exact: true }).click()
          await applyVisibility.click()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(url).toHaveCount(0)
          await compactChoices.press('Space')
          await secondCompactChoice.press('Space')
          await secondCompactChoice.press('Escape')
          await browserExpect(url).toBeVisible()
          expect(await revision()).toBe(beforeMembership + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await logic.click()
          await browserExpect(compareChoice).toHaveText('Option 2')
          await comparison.click()
          await page.getByRole('option', { name: 'Excludes option', exact: true }).click()
          await applyVisibility.click()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(url).toBeVisible()
          await compactChoices.press('Space')
          await secondCompactChoice.press('Space')
          await secondCompactChoice.press('Escape')
          await browserExpect(url).toHaveCount(0)
          expect(await revision()).toBe(beforeMembership + 2n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Date', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeDate = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByRole('switch', { name: 'Disable weekends', exact: true }).click()
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await page.clock.setFixedTime(new Date('2024-02-15T12:00:00.000Z'))
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const date = page.getByRole('button', { name: 'Date', exact: true })
          await date.press('Space')
          const calendar = page.getByRole('dialog', { name: 'Choose a date', exact: true })
          const initialDay = calendar.getByRole('button', { name: 'Thursday, February 15, 2024', exact: true })
          await browserExpect(initialDay).toBeFocused()
          await browserExpect(calendar.getByRole('button', { name: 'Saturday, February 17, 2024', exact: true })).toBeDisabled()
          await initialDay.press('PageDown')
          const marchDay = calendar.getByRole('button', { name: 'Friday, March 15, 2024', exact: true })
          await browserExpect(marchDay).toBeFocused()
          await marchDay.press('PageUp')
          await browserExpect(initialDay).toBeFocused()
          await calendar.getByRole('button', { name: 'Thursday, February 29, 2024', exact: true }).press('Space')
          await browserExpect(date).toBeFocused()
          await browserExpect(date).toHaveText('Feb 29, 2024')
          await date.press('Enter')
          const selectedDate = calendar.getByRole('button', { name: 'Thursday, February 29, 2024', exact: true })
          await browserExpect(selectedDate).toBeFocused()
          const calendarYear = calendar.getByRole('spinbutton', { name: 'Year', exact: true })
          await calendarYear.fill('2025')
          await calendarYear.press('Enter')
          const followingYear = calendar.getByRole('button', { name: 'Friday, February 28, 2025', exact: true })
          await browserExpect(followingYear).toBeFocused()
          await followingYear.press('Escape')
          await browserExpect(date).toBeFocused()
          await browserExpect(date).toHaveText('Feb 29, 2024')
          await page.getByRole('button', { name: 'Clear date', exact: true }).click()
          await browserExpect(date).toBeFocused()
          await browserExpect(date).toHaveText('Choose a date')
          expect(await revision()).toBe(beforeDate + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          const [dateDefinition] = await pool.query(`
            SELECT n.value->>'key' AS key
            FROM core.forms f CROSS JOIN LATERAL jsonb_each(f.draft_schema->'nodes') n
            WHERE f.tenant_id = $1 AND f.id = $2 AND n.value->>'type' = 'core-fields/date'
          `, [tenantId, formId])
          if (typeof dateDefinition?.key !== 'string') expect.unreachable('Expected the start date key')
          await page.getByRole('button', { name: 'Add Date', exact: true }).press('Enter')
          await page.getByLabel('Field label').fill('End date')
          await page.getByLabel('Field label').press('Enter')
          await expect.poll(revision).toBe(beforeDate + 3n)
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          const earliest = page.getByRole('textbox', { name: 'Earliest date', exact: true })
          await earliest.fill('42')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(page.getByText('Enter a valid value for Earliest date.', { exact: true })).toBeVisible()
          expect(await revision()).toBe(beforeDate + 3n)
          await earliest.fill(dateDefinition.key)
          await page.getByRole('textbox', { name: 'Latest date', exact: true }).fill('$today')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await expect.poll(revision).toBe(beforeDate + 4n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const endBoundedDate = page.getByRole('button', { name: 'End date', exact: true })
          const earlyDay = calendar.getByRole('button', { name: 'Monday, February 12, 2024', exact: true })
          const lowerDay = calendar.getByRole('button', { name: 'Tuesday, February 13, 2024', exact: true })
          const middleDay = calendar.getByRole('button', { name: 'Wednesday, February 14, 2024', exact: true })
          const lateDay = calendar.getByRole('button', { name: 'Friday, February 16, 2024', exact: true })
          await date.press('Enter')
          await lowerDay.press('Enter')
          await browserExpect(date).toBeFocused()
          await endBoundedDate.press('Enter')
          await browserExpect(earlyDay).toBeDisabled()
          await browserExpect(lowerDay).toBeEnabled()
          await browserExpect(initialDay).toBeEnabled()
          await browserExpect(lateDay).toBeDisabled()
          await middleDay.press('Enter')
          await browserExpect(endBoundedDate).toBeFocused()
          await browserExpect(endBoundedDate).toHaveText('Feb 14, 2024')
          await date.press('Enter')
          await lateDay.press('Enter')
          await browserExpect(date).toBeFocused()
          await browserExpect(endBoundedDate).toHaveAttribute('aria-invalid', 'true')
          await browserExpect(endBoundedDate).toHaveText('Feb 14, 2024')
          await endBoundedDate.press('Enter')
          await browserExpect(initialDay).toBeDisabled()
          await browserExpect(lateDay).toBeDisabled()
          await initialDay.press('Escape')
          expect(await revision()).toBe(beforeDate + 4n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Date range', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeRange = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByRole('spinbutton', { name: 'Minimum days', exact: true }).fill('2')
          await page.getByRole('spinbutton', { name: 'Maximum days', exact: true }).fill('3')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await expect.poll(revision).toBe(beforeRange + 1n)
          const [rangeDefinition] = await pool.query(`
            SELECT n.value->'props' AS props
            FROM core.forms f CROSS JOIN LATERAL jsonb_each(f.draft_schema->'nodes') n
            WHERE f.tenant_id = $1 AND f.id = $2 AND n.value->>'type' = 'core-fields/daterange'
          `, [tenantId, formId])
          expect(rangeDefinition?.props).toEqual({ minDays: 2, maxDays: 3 })
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const dateRange = page.getByRole('button', { name: 'Date range', exact: true })
          await dateRange.press('Space')
          const rangeCalendar = page.getByRole('dialog', { name: 'Choose a date range', exact: true })
          const startRangeDay = rangeCalendar.getByRole('button', { name: 'Thursday, February 15, 2024', exact: true })
          const middleRangeDay = rangeCalendar.getByRole('button', { name: 'Friday, February 16, 2024', exact: true })
          const endRangeDay = rangeCalendar.getByRole('button', { name: 'Saturday, February 17, 2024', exact: true })
          await browserExpect(startRangeDay).toBeFocused()
          await startRangeDay.press('Space')
          await browserExpect(rangeCalendar.getByRole('status')).toHaveText('Choose the end date.')
          await startRangeDay.press('Escape')
          await browserExpect(dateRange).toBeFocused()
          await browserExpect(dateRange).toHaveText('Choose a date range')
          await dateRange.press('Space')
          await startRangeDay.press('ArrowRight')
          await middleRangeDay.press('ArrowRight')
          await browserExpect(endRangeDay).toBeFocused()
          await endRangeDay.press('Space')
          await endRangeDay.press('ArrowLeft')
          await middleRangeDay.press('ArrowLeft')
          await startRangeDay.press('Enter')
          await browserExpect(dateRange).toBeFocused()
          await browserExpect(dateRange).toHaveText(/Feb 15.*17, 2024/u)
          await browserExpect(dateRange).not.toHaveAttribute('aria-invalid', 'true')
          await dateRange.press('Space')
          await browserExpect(rangeCalendar.getByRole('gridcell').filter({
            has: page.getByRole('button', { name: 'Friday, February 16, 2024', exact: true }),
          })).toHaveAttribute('aria-selected', 'true')
          await startRangeDay.press('Space')
          await startRangeDay.press('ArrowRight')
          await middleRangeDay.press('Enter')
          await browserExpect(dateRange).toHaveAttribute('aria-invalid', 'true')
          await page.getByRole('button', { name: 'Clear date range', exact: true }).click()
          await browserExpect(dateRange).toBeFocused()
          await browserExpect(dateRange).toHaveText('Choose a date range')
          expect(await revision()).toBe(beforeRange + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Date and time', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeZonedTime = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          const timeZoneControl = page.getByRole('combobox', { name: 'Time zone', exact: true })
          await timeZoneControl.fill('New_York')
          await timeZoneControl.press('ArrowDown')
          await browserExpect(page.getByRole('option', { name: 'America/New_York', exact: true })).toHaveAttribute('aria-selected', 'true')
          await timeZoneControl.press('Enter')
          const applyTimeZone = page.getByRole('button', { name: 'Apply options', exact: true })
          await browserExpect(applyTimeZone).toBeEnabled()
          await applyTimeZone.click()
          await expect.poll(revision).toBe(beforeZonedTime + 1n)
          await page.clock.setFixedTime(new Date('2026-03-08T12:00:00.000Z'))
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const zonedTime = page.getByRole('group', { name: 'Date and time', exact: true })
          const dayControl = zonedTime.getByRole('button', { name: 'Date', exact: true })
          const minuteControl = zonedTime.getByLabel('Time', { exact: true })
          await browserExpect(dayControl).toBeVisible()
          await dayControl.press('Space')
          await calendar.getByRole('button', { name: 'Sunday, March 8, 2026', exact: true }).press('Enter')
          await browserExpect(dayControl).toBeFocused()
          await minuteControl.fill('02:30')
          const skippedTime = zonedTime.getByText('This time does not occur in the selected time zone. Choose another time.', { exact: true })
          await browserExpect(skippedTime).toBeVisible()
          await browserExpect(minuteControl).toHaveAttribute('aria-invalid', 'true')
          await minuteControl.fill('03:30')
          await browserExpect(skippedTime).toHaveCount(0)
          await browserExpect(zonedTime.getByText('Time zone America/New_York (UTC-04:00)', { exact: true })).toBeVisible()
          await page.clock.setFixedTime(new Date('2026-11-01T12:00:00.000Z'))
          await page.getByRole('button', { name: 'Reset preview', exact: true }).click()
          await dayControl.press('Space')
          await calendar.getByRole('button', { name: 'Sunday, November 1, 2026', exact: true }).press('Enter')
          await browserExpect(dayControl).toBeFocused()
          await minuteControl.fill('01:30')
          const offset = zonedTime.getByRole('combobox', { name: 'Repeated time', exact: true })
          await browserExpect(offset).toHaveText('Choose an occurrence')
          await offset.click()
          await page.getByRole('option', { name: 'Second 01:30 (UTC-05:00)', exact: true }).click()
          await browserExpect(offset).toHaveText('Second 01:30 (UTC-05:00)')
          await browserExpect(zonedTime.getByText('Time zone America/New_York (UTC-05:00)', { exact: true })).toBeVisible()
          expect(await revision()).toBe(beforeZonedTime + 1n)
          await page.clock.setFixedTime(new Date())
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Rich text', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeFormatting = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          const formatting = page.getByRole('group', { name: 'Formatting tools', exact: true })
          await formatting.getByRole('checkbox', { name: 'Italic', exact: true }).click()
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await expect.poll(revision).toBe(beforeFormatting + 1n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await browserExpect(page.getByRole('textbox', { name: 'Rich text', exact: true })).toBeVisible()
          const formattingBar = page.getByRole('toolbar', { name: 'Formatting', exact: true })
          await browserExpect(formattingBar.getByRole('button', { name: 'Bold', exact: true })).toBeVisible()
          await browserExpect(formattingBar.getByRole('button', { name: 'Italic', exact: true })).toHaveCount(0)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Email address', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeEmail = await revision()
          const [emailDefinition] = await pool.query(`
            SELECT n.value->'sensitive' AS sensitive
            FROM core.forms f CROSS JOIN LATERAL jsonb_each(f.draft_schema->'nodes') n
            WHERE f.tenant_id = $1 AND f.id = $2 AND n.value->>'type' = 'core-fields/email'
          `, [tenantId, formId])
          expect(emailDefinition?.sensitive).toBe(true)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const email = page.getByRole('textbox', { name: 'Email address', exact: true })
          await browserExpect(email).toHaveAttribute('type', 'email')
          await browserExpect(email).toHaveAttribute('autocomplete', 'email')
          await email.fill('not-an-email')
          await email.press('Tab')
          await browserExpect(email).toHaveAttribute('aria-invalid', 'true')
          await email.fill('Ada+forms@EXAMPLE.TEST')
          await email.press('Tab')
          await browserExpect(email).not.toHaveAttribute('aria-invalid', 'true')
          await browserExpect(email).toHaveValue('Ada+forms@example.test')
          expect(await revision()).toBe(beforeEmail)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Phone number', exact: true }).press('Enter')
          await expect.poll(revision).toBe(beforeEmail + 1n)
          const [phoneDefinition] = await pool.query(`
            SELECT n.value->'sensitive' AS sensitive
            FROM core.forms f CROSS JOIN LATERAL jsonb_each(f.draft_schema->'nodes') n
            WHERE f.tenant_id = $1 AND f.id = $2 AND n.value->>'type' = 'core-fields/phone'
          `, [tenantId, formId])
          expect(phoneDefinition?.sensitive).toBe(true)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const phone = page.getByRole('textbox', { name: 'Phone number', exact: true })
          await browserExpect(phone).toHaveAttribute('type', 'tel')
          await browserExpect(phone).toHaveAttribute('inputmode', 'tel')
          await browserExpect(phone).toHaveAttribute('autocomplete', 'tel')
          await browserExpect(phone).toHaveAccessibleDescription('Include + and the country code.')
          await phone.fill('2025550146')
          await phone.press('Tab')
          await browserExpect(phone).toHaveAttribute('aria-invalid', 'true')
          await phone.fill('+1 (202) 555-0146')
          await browserExpect(phone).toHaveValue('+1 (202) 555-0146')
          await phone.press('Tab')
          await browserExpect(phone).not.toHaveAttribute('aria-invalid', 'true')
          await browserExpect(phone).toHaveValue('+12025550146')
          expect(await revision()).toBe(beforeEmail + 1n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).press('Enter')
          const defaultCountry = page.getByRole('combobox', { name: 'Default country', exact: true })
          await defaultCountry.press('Enter')
          await page.getByRole('option', { name: /\+90 · TR$/u }).press('Enter')
          await browserExpect(defaultCountry).toBeFocused()
          const additionalCountries = page.getByRole('combobox', { name: 'Additional countries', exact: true })
          await additionalCountries.fill('· US')
          await additionalCountries.press('ArrowDown')
          await additionalCountries.press('Enter')
          await browserExpect(page.getByRole('button', { name: 'Remove US', exact: true })).toBeVisible()
          await page.getByRole('button', { name: 'Apply options', exact: true }).press('Enter')
          await expect.poll(revision).toBe(beforeEmail + 2n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const phoneCountry = page.getByRole('combobox', { name: 'Phone number Country', exact: true })
          await browserExpect(phoneCountry).toContainText('+90')
          await browserExpect(phone).toHaveAttribute('autocomplete', 'tel-national')
          await phone.fill('555')
          await phone.press('Tab')
          await browserExpect(phone).toHaveAttribute('aria-invalid', 'true')
          await phone.fill('0 (555) 000 00 00')
          await phone.press('Tab')
          await browserExpect(phone).toHaveValue('5550000000')
          await browserExpect(phone).not.toHaveAttribute('aria-invalid', 'true')
          await browserExpect(phone).toHaveAccessibleDescription('Country code +90')
          await phoneCountry.press('Enter')
          await page.getByRole('option', { name: 'United States +1', exact: true }).press('Enter')
          await browserExpect(phoneCountry).toBeFocused()
          await phone.fill('(202) 555-0146')
          await phone.press('Tab')
          await browserExpect(phone).toHaveValue('2025550146')
          await browserExpect(phone).toHaveAccessibleDescription('Country code +1')
          expect(await revision()).toBe(beforeEmail + 2n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Choice matrix', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeMatrix = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByRole('group', { name: 'Rows', exact: true }).getByRole('textbox', { name: 'Row 1', exact: true }).fill('Service')
          await page.getByRole('group', { name: 'Columns', exact: true }).getByRole('textbox', { name: 'Column 1', exact: true }).fill('Good')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await expect.poll(revision).toBe(beforeMatrix + 1n)
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const matrix = page.getByRole('group', { name: 'Choice matrix', exact: true })
          const serviceRating = matrix.getByRole('radiogroup', { name: 'Service', exact: true })
          const secondRating = matrix.getByRole('radiogroup', { name: 'Row 2', exact: true })
          const goodService = serviceRating.getByRole('radio', { name: 'Good', exact: true })
          const secondServiceOption = serviceRating.getByRole('radio', { name: 'Column 2', exact: true })
          await goodService.press('Space')
          await page.keyboard.down('ArrowRight')
          try { await browserExpect(secondServiceOption).toBeChecked() }
          finally { await page.keyboard.up('ArrowRight') }
          await secondRating.getByRole('radio', { name: 'Good', exact: true }).press('Space')
          await matrix.getByRole('button', { name: 'Clear answer for Service', exact: true }).press('Enter')
          await browserExpect(secondServiceOption).not.toBeChecked()
          await browserExpect(secondRating.getByRole('radio', { name: 'Good', exact: true })).toBeChecked()
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByRole('switch', { name: 'Multiple selections per row', exact: true }).click()
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await expect.poll(revision).toBe(beforeMatrix + 2n)
          const [matrixDefinition] = await pool.query(`
            SELECT n.value->'props' AS props
            FROM core.forms f CROSS JOIN LATERAL jsonb_each(f.draft_schema->'nodes') n
            WHERE f.tenant_id = $1 AND f.id = $2 AND n.value->>'type' = 'core-fields/matrix'
          `, [tenantId, formId])
          expect(matrixDefinition?.props).toMatchObject({
            multiple: true,
            rows: [expect.objectContaining({ value: 'row-1', label: expect.objectContaining({ en: 'Service' }) }), expect.anything()],
            columns: [expect.objectContaining({ value: 'column-1', label: expect.objectContaining({ en: 'Good' }) }), expect.anything()],
          })
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const matrixViewport = page.viewportSize() ?? expect.unreachable()
          await page.setViewportSize({ width: 390, height: 844 })
          const serviceChoices = matrix.getByRole('group', { name: 'Service', exact: true })
          const goodChoice = serviceChoices.getByRole('checkbox', { name: 'Good', exact: true })
          const secondMatrixChoice = serviceChoices.getByRole('checkbox', { name: 'Column 2', exact: true })
          await goodChoice.press('Space')
          await secondMatrixChoice.press('Space')
          await browserExpect(goodChoice).toBeChecked()
          await browserExpect(secondMatrixChoice).toBeChecked()
          expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
          expect(await revision()).toBe(beforeMatrix + 2n)
          await page.setViewportSize(matrixViewport)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Switch', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeToggle = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          await page.getByRole('textbox', { name: 'On label', exact: true }).fill('Updates on')
          await page.getByRole('textbox', { name: 'Off label', exact: true }).fill('Updates off')
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('tab', { name: 'General', exact: true }).click()
          await page.getByRole('switch', { name: 'Required field', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const toggle = page.getByRole('switch', { name: 'Switch', exact: true })
          const keepOff = page.getByRole('button', { name: 'Keep off', exact: true })
          await keepOff.press('Enter')
          await browserExpect(toggle).toBeFocused()
          await browserExpect(toggle).not.toBeChecked()
          await browserExpect(toggle).toHaveAccessibleDescription('Updates off')
          await browserExpect(keepOff).toHaveCount(0)
          await toggle.press('Space')
          await browserExpect(toggle).toBeChecked()
          await browserExpect(toggle).toHaveAccessibleDescription('Updates on')
          await toggle.press('Space')
          await browserExpect(toggle).not.toBeChecked()
          await toggle.press('Tab')
          await browserExpect(toggle).not.toHaveAttribute('aria-invalid', 'true')
          expect(await revision()).toBe(beforeToggle + 2n)
          await page.getByRole('tab', { name: 'Design', exact: true }).click()
          await page.getByRole('button', { name: 'Add Consent checkbox', exact: true }).press('Enter')
          await browserExpect(draft).toBeVisible()
          const beforeConsent = await revision()
          await page.getByRole('tab', { name: 'Field options', exact: true }).click()
          const terms = 'I accept [the terms](https://example.test/terms).'
          await page.getByRole('textbox', { name: 'Displayed text', exact: true }).fill(terms)
          await page.getByRole('button', { name: 'Apply options', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('tab', { name: 'General', exact: true }).click()
          await page.getByRole('switch', { name: 'Required field', exact: true }).click()
          await browserExpect(draft).toBeVisible()
          const [consentDefinition] = await pool.query(`
            SELECT n.value->'props'->'text' AS text
            FROM core.forms f CROSS JOIN LATERAL jsonb_each(f.draft_schema->'nodes') n
            WHERE f.tenant_id = $1 AND f.id = $2 AND n.value->>'type' = 'core-fields/checkbox'
          `, [tenantId, formId])
          expect(consentDefinition?.text).toEqual({ en: terms, tr: 'Onaylıyorum' })
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          const consent = page.getByRole('checkbox', { name: 'Consent checkbox', exact: true })
          const termsLink = page.getByRole('link', { name: 'the terms', exact: true })
          await browserExpect(termsLink).toHaveAttribute('href', 'https://example.test/terms')
          await consent.press('Space')
          await browserExpect(consent).toBeChecked()
          await consent.press('Tab')
          await browserExpect(termsLink).toBeFocused()
          await termsLink.press('Tab')
          await browserExpect(consent).not.toHaveAttribute('aria-invalid', 'true')
          await consent.press('Space')
          await browserExpect(consent).not.toBeChecked()
          await termsLink.press('Tab')
          await browserExpect(consent).toHaveAttribute('aria-invalid', 'true')
          expect(await revision()).toBe(beforeConsent + 2n)
          await page.reload()
          await page.getByRole('button', { name: 'Page 2', exact: true }).click()
          await browserExpect(canvas.getByText('Rating', { exact: true })).toBeVisible()
          await browserExpect(canvas.getByText('Scale', { exact: true })).toBeVisible()
          await browserExpect(canvas.getByRole('button', { name: 'Select Time', exact: true })).toBeVisible()

          await page.setViewportSize({ width: 1440, height: 640 })
          const inspectorPanel = page.getByRole('complementary', { name: 'Field settings', exact: true })
          const toolbar = page.locator('header').filter({ has: page.getByRole('tab', { name: 'Design', exact: true }) })
          const viewport = page.getByRole('main', { name: 'Form editor', exact: true }).locator('..')
          const scrolled = await viewport.evaluate(root => {
            root.scrollTop = root.scrollHeight
            return root.scrollTop
          })
          expect(scrolled).toBeGreaterThan(0)
          await browserExpect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeInViewport()
          await browserExpect(fieldTools).toBeInViewport({ ratio: 0.9 })
          await browserExpect(inspectorPanel).toBeInViewport({ ratio: 0.9 })
          const toolbarBottom = await toolbar.evaluate(node => node.getBoundingClientRect().bottom)
          const inspectorTop = await inspectorPanel.evaluate(node => node.getBoundingClientRect().top)
          expect(Math.abs(inspectorTop - toolbarBottom)).toBeLessThan(1)
          const paletteScroll = await fieldTools.evaluate(panel => {
            const viewport = panel.closest('main')?.parentElement
            const viewportBefore = viewport?.scrollTop ?? 0
            panel.scrollTop = panel.scrollHeight
            return { panel: panel.scrollTop, viewportBefore, viewportAfter: viewport?.scrollTop }
          })
          expect(paletteScroll.panel).toBeGreaterThan(0)
          expect(paletteScroll.viewportBefore).toBeGreaterThan(0)
          expect(paletteScroll.viewportAfter).toBe(paletteScroll.viewportBefore)
          await fieldTools.getByRole('tab', { name: 'Outline', exact: true }).click()
          const outlineRating = fieldTools.getByRole('button', { name: 'Rating', exact: true })
          await outlineRating.press('Enter')
          await browserExpect(outlineRating).toBeFocused()
          await browserExpect(outlineRating).toHaveAttribute('aria-pressed', 'true')
          const selectedRating = canvas.getByRole('button', { name: 'Select Rating', exact: true })
          await browserExpect(selectedRating).toBeInViewport()
          expect(await selectedRating.evaluate(node => node.getBoundingClientRect().top)).toBeGreaterThanOrEqual(toolbarBottom)

          await page.getByRole('button', { name: 'Page 1', exact: true }).click()
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()

          await page.setViewportSize({ width: 390, height: 844 })
          await browserExpect(resize).toHaveCount(0)
          const openTools = page.getByRole('button', { name: 'Editor tools', exact: true })
          await openTools.focus()
          await page.keyboard.press('/')
          const mobileSearch = page.getByRole('dialog').getByRole('searchbox', { name: 'Find a field type', exact: true })
          await browserExpect(mobileSearch).toBeFocused()
          await mobileSearch.fill('date and time')
          await browserExpect(page.getByRole('dialog').getByRole('button', { name: 'Add Time', exact: true })).toBeVisible()
          await page.keyboard.press('Escape')
          await browserExpect(openTools).toBeFocused()
          await openTools.press('Enter')
          await browserExpect(page.getByRole('dialog').getByRole('button', { name: 'Add Short text', exact: true })).toBeVisible()
          await browserExpect(page.getByRole('dialog').getByRole('button', { name: 'Drag Short text to the form', exact: true })).toHaveCount(0)
          await page.keyboard.press('Escape')
          await browserExpect(openTools).toBeFocused()
          await canvas.getByRole('button', { name: 'Select Contact name', exact: true }).press('Enter')
          const settings = page.getByRole('dialog')
          await browserExpect(settings.getByLabel('Field label')).toHaveValue('Contact name')
          await browserExpect(page.locator('[data-node-id][data-selected] [data-field-resize]')).toBeHidden()
          const fieldActions = settings.getByRole('button', { name: 'Field actions' })
          await fieldActions.press('Enter')
          await settings.getByRole('menuitem', { name: 'Duplicate field' }).press('Enter')
          await browserExpect(matchingLabels).toHaveCount(2)
          await browserExpect(settings.getByLabel('Field label')).toHaveValue('Contact name')
          await fieldActions.press('Enter')
          await settings.getByRole('menuitem', { name: 'Remove from draft' }).press('Enter')
          await browserExpect(matchingLabels).toHaveCount(1)
          await browserExpect(settings.getByRole('button', { name: 'Close panel' })).toBeFocused()
          await page.keyboard.press('Escape')
          await browserExpect(draft).toBeVisible()
          expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
          const compareSignal = AbortSignal.timeout(10_000)
          const beforeCompare = await remote.getDraft(compareSignal)
          if (!beforeCompare.success) throw new Error('Expected the draft to publish for comparison')
          const repaired = await remote.submit({
            txId: newId('tx'), source: 'user', baseRev: beforeCompare.data.rev,
            ops: [{ opId: newId('op'), op: { kind: 'node.unset', nodeId: issueNode, path: ['validations'] } }],
          }, compareSignal)
          expect(repaired.data?.applied).toHaveLength(1)
          const savedRevision = await revision()
          const secondRelease = await fetch(`${origin}/api/v1/forms/${formId}/publish`, {
            method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ notes: 'Second review', expectedDraftRev: Number(savedRevision) }),
          })
          const releaseBody = await secondRelease.text()
          expect(secondRelease.status, releaseBody).toBe(201)
          expect(JSON.parse(releaseBody)).toMatchObject({ pluginLock: { 'locale-en': localeDefaults.version } })
          await pool.query("UPDATE core.workspace_grants SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, grantId])
          await page.reload()
          await browserExpect(page.getByText('Read-only draft', { exact: true })).toBeVisible()
          await browserExpect(page.getByRole('button', { name: 'Page settings', exact: true })).toHaveCount(0)
          await browserExpect(page.getByRole('button', { name: 'Move Page 1', exact: true })).toHaveCount(0)
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()
          await browserExpect(page.getByRole('button', { name: 'Check form', exact: true })).toBeEnabled()
          await browserExpect(publish).toHaveCount(0)
          await browserExpect(handle).toHaveCount(0)
          await browserExpect(page.getByRole('button', { name: 'Add Short text', exact: true })).toHaveCount(0)
          await page.goto(`${origin}/admin/forms/${formId}`)
          await browserExpect(page.getByRole('heading', { name: 'Version history', exact: true })).toBeVisible()
          const versionTable = page.getByRole('table', { name: 'Version history' })
          await browserExpect(versionTable.getByRole('row').filter({ hasText: 'Version 1' }).getByText('Browser review', { exact: true })).toBeVisible()
          await browserExpect(versionTable.getByRole('row').filter({ hasText: 'Version 2' }).getByText('Current', { exact: true })).toBeVisible()
          const openCompare = page.getByRole('button', { name: 'Compare versions', exact: true })
          await openCompare.press('Enter')
          const compareDialog = page.getByRole('dialog', { name: 'Compare versions', exact: true })
          const after = compareDialog.getByRole('combobox', { name: 'After', exact: true })
          await browserExpect(compareDialog.getByRole('combobox', { name: 'Before', exact: true })).toHaveText('Version 1')
          await browserExpect(after).toHaveText('Version 2')
          const addedField = compareDialog.getByRole('listitem').filter({ has: page.getByText('Consent checkbox', { exact: true }) })
          await browserExpect(addedField.getByText('Added', { exact: true })).toBeVisible()
          await browserExpect(compareDialog.getByRole('heading', { name: 'Form settings', exact: true })).toBeVisible()
          await after.press('Enter')
          await page.getByRole('option', { name: 'Version 1', exact: true }).press('Enter')
          await browserExpect(compareDialog.getByText('There are no changes between these versions.', { exact: true })).toBeVisible()
          await page.keyboard.press('Escape')
          await browserExpect(openCompare).toBeFocused()
          expect(await revision()).toBe(savedRevision)
          expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
          await page.goto(`${origin}/admin/forms`)
          await browserExpect(formRow.getByRole('link', { name: 'View draft', exact: true })).toBeVisible()
          await browserExpect(formRow.getByRole('link', { name: 'Open editor', exact: true })).toHaveCount(0)
          expect(errors).toEqual([])
        } finally { await browser.close() }
      } finally {
        try { await vite?.close() } finally { await server.stop() }
      }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 120_000)
