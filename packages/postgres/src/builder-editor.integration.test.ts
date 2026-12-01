import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Locator, Route } from '@playwright/test'
import { builderClipboardType, createHttpBuilderTransport, parseRealtimeServerFrame } from '@wrongform/builder-core'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { createServer as createViteServer } from 'vite'
import type { ViteDevServer } from 'vite'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.4.0', trust: 'core' } as const
const functions = { id: 'core-functions', package: '@wrongform/plugin-core-functions', version: '0.1.0', trust: 'core' } as const

interface ClipboardTransfer {
  getData(type: string): string
  setData(type: string, value: string): void
}
interface BrowserClipboard {
  readonly DataTransfer: new () => ClipboardTransfer
  readonly ClipboardEvent: new (type: 'copy' | 'paste', options: {
    bubbles: boolean; cancelable: boolean; clipboardData: ClipboardTransfer
  }) => { readonly defaultPrevented: boolean }
}

async function localPort() {
  const listener = createServer().listen(0, '127.0.0.1')
  try {
    await once(listener, 'listening')
    const address = listener.address()
    if (!address || typeof address === 'string') throw new Error('Expected an available local TCP port')
    return address.port
  } finally { await listener[Symbol.asyncDispose]() }
}

async function center(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Expected a visible drag target')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function viteServer(backend: number, port: number, cacheDir: string) {
  const previous = process.env.WRONGFORM_DEV_API_PORT
  process.env.WRONGFORM_DEV_API_PORT = String(backend)
  try {
    return await createViteServer({ root: fileURLToPath(new URL('../../../apps/admin/', import.meta.url)), cacheDir, server: { port } })
  } finally {
    if (previous === undefined) delete process.env.WRONGFORM_DEV_API_PORT
    else process.env.WRONGFORM_DEV_API_PORT = previous
  }
}

const editorTest = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['production', 'vite'] as const)

editorTest('opens, edits and reloads a real form in the %s workspace builder', async mode => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-builder-editor-'))
  try {
    const plugins = mode === 'production' ? [fields, functions] : [fields]
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    await Promise.all(plugins.map(plugin =>
      symlink(fileURLToPath(new URL(`../../../plugins/${plugin.id}/`, import.meta.url)), join(directory, 'node_modules', plugin.package), 'junction'),
    ))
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
      const port = await localPort()
      const frontPort = mode === 'vite' ? await localPort() : port
      const origin = `http://127.0.0.1:${frontPort}`
      const queue = new PostgresJobQueue(url, () => {})
      const server = await startConfiguredServer({
        directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url), realtime: postgresRealtimeSubscriber(url),
        closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} }, corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])),
        config: { publicUrl: origin, mode: 'api', database: { url }, storage: { default: 'local' }, masterKey: masterKey.toString('base64'), plugins },
        http: {
          hostname: '127.0.0.1', port,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)),
        },
      })
      let vite: ViteDevServer | undefined
      try {
        if (mode === 'vite') {
          vite = await viteServer(port, frontPort, join(directory, 'vite-cache'))
          await vite.listen()
        }
        await pool.query(`
          INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
          SELECT $1, id, true FROM unnest($2::text[]) AS plugin(id)
        `, [tenantId, plugins.map(plugin => plugin.id)])
        await pool.query("UPDATE core.roles SET permissions = '{}' WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        const grantId = newId('wsg')
        await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
          SELECT $3, tenant_id, workspace_id, 'role', $4, ARRAY['forms:read','forms:edit','forms:publish'] FROM core.forms WHERE tenant_id = $1 AND id = $2`,
        [tenantId, formId, grantId, roleId])
        const browser = await chromium.launch()
        try {
          const browserContext = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 } })
          const page = await browserContext.newPage()
          const errors: string[] = []
          const events: string[] = []
          page.on('pageerror', error => errors.push(error.message))
          page.on('websocket', socket => {
            if (!socket.url().endsWith('/api/v1/realtime')) return
            socket.on('framereceived', ({ payload }) => {
              const frame = parseRealtimeServerFrame(payload)
              if (frame.success) events.push(frame.data.t)
            })
          })
          await page.context().addCookies(cookie.split('; ').map(pair => {
            const separator = pair.indexOf('=')
            return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: origin }
          }))
          await page.goto(`${origin}/admin/forms`)
          const formRow = page.getByRole('row').filter({ hasText: 'Realtime form' })
          await browserExpect(formRow.getByRole('link', { name: 'Realtime form', exact: true })).toHaveAttribute('href', `/admin/forms/${formId}`)
          await formRow.getByRole('link', { name: 'Open editor', exact: true }).press('Enter')
          const canvas = page.getByRole('region', { name: 'Form canvas' })
          const draft = page.getByRole('status').filter({ hasText: 'Draft saved' })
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
          await page.getByLabel('Field label').fill('Contact name')
          await page.getByRole('button', { name: 'Apply changes' }).press('Enter')
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()
          await page.getByRole('button', { name: 'Add Long text', exact: true }).press('Enter')
          await browserExpect(canvas.getByText('Long text', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          expect(events).toContain('ack')
          await page.getByRole('button', { name: 'Undo', exact: true }).press('Enter')
          await browserExpect(canvas.getByText('Long text', { exact: true })).toHaveCount(0)
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Redo', exact: true }).press('Enter')
          await browserExpect(canvas.getByText('Long text', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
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
          await applyVisibility.click()
          await browserExpect(draft).toBeVisible()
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
          await page.getByRole('button', { name: 'Undo', exact: true }).press('Enter')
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
          await page.getByRole('button', { name: 'Undo', exact: true }).press('Enter')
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
          const remote = createHttpBuilderTransport({ formId, tenantId, csrfToken: () => csrfToken,
            fetch: (url, init) => {
              const headers = new Headers(init?.headers)
              headers.set('Cookie', cookie)
              return fetch(new URL(String(url), origin), { ...init, headers })
            },
          })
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
              { opId: newId('op'), op: { kind: 'page.set', pageId: startPage.id, path: ['next'],
                value: [{ when: `${contactField.key} == "Skip"`, goto: '$submit' }] } },
            ],
          }, flowSignal)
          expect(flowChange.data?.applied).toHaveLength(2)
          const beforeFlow = await revision()
          await page.reload()
          await page.getByRole('tab', { name: 'Preview', exact: true }).click()
          await page.getByRole('button', { name: 'Test form flow', exact: true }).click()
          const continueFlow = page.getByRole('button', { name: 'Continue', exact: true })
          await continueFlow.click()
          await browserExpect(page.getByText('This field is required.', { exact: true })).toBeVisible()
          const contactInput = page.getByRole('textbox', { name: 'Contact name' })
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

          const signal = AbortSignal.timeout(10_000)
          const remoteDraft = await remote.getDraft(signal)
          const issueNode = remoteDraft.data?.schema.pages[1]?.children[0]
          if (!issueNode || !remoteDraft.success) throw new Error('Expected the saved field on page two')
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
          const rating = page.getByRole('radiogroup', { name: 'Rating', exact: true }).getByRole('radio', { name: '3 ♥', exact: true })
          await rating.press('Space')
          await browserExpect(rating).toHaveAttribute('aria-checked', 'true')
          const zero = page.getByRole('radiogroup', { name: 'Scale', exact: true }).getByRole('radio', { name: '0', exact: true })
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
          await page.reload()
          await page.getByRole('button', { name: 'Page 2', exact: true }).click()
          await browserExpect(canvas.getByText('Rating', { exact: true })).toBeVisible()
          await browserExpect(canvas.getByText('Scale', { exact: true })).toBeVisible()
          await browserExpect(canvas.getByText('Time', { exact: true })).toBeVisible()

          await page.getByRole('button', { name: 'Page 1', exact: true }).click()
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()

          await page.setViewportSize({ width: 390, height: 844 })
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
          const versionRow = page.getByRole('table', { name: 'Version history' }).getByRole('row').filter({ hasText: 'Version 1' })
          await browserExpect(versionRow.getByText('Current', { exact: true })).toBeVisible()
          await browserExpect(versionRow.getByText('Browser review', { exact: true })).toBeVisible()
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
}, 60_000)
