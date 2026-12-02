import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Browser, Page, WebSocketRoute } from '@playwright/test'
import { createHttpBuilderTransport, parseRealtimeClientFrame } from '@wrongform/builder-core'
import type { BuilderDraft, FormSchema, NodeId, RealtimeClientMessage } from '@wrongform/builder-core'
import { runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { collabFixture } from './builder-collab-test-fixture.js'
import { withTestDatabase } from './test-database.js'

type Frame = Extract<RealtimeClientMessage, { t: 'tx' }>
type Transport = ReturnType<typeof createHttpBuilderTransport>

async function pauseBuilderTransactions(pages: readonly Page[]) {
  let matches: ((frame: Frame) => boolean) | undefined
  const queue: { frame: Frame; server: WebSocketRoute; data: string | Buffer }[] = []
  await Promise.all(pages.map(page => page.routeWebSocket('**/api/v1/realtime', socket => {
    const server = socket.connectToServer()
    socket.onMessage(data => {
      const parsed = matches && parseRealtimeClientFrame(data)
      if (parsed?.success && parsed.data.t === 'tx' && matches?.(parsed.data)) queue.push({ frame: parsed.data, server, data })
      else server.send(data)
    })
  })))
  return {
    hold(rule: (frame: Frame) => boolean) { matches = rule },
    pending: () => queue.map(item => item.frame),
    release() {
      matches = undefined
      for (const { server, data } of queue.splice(0)) server.send(data)
    },
  }
}

async function editor(browser: Browser, origin: string, cookie: string) {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 } })
  await context.addCookies(cookie.split('; ').map(pair => {
    const separator = pair.indexOf('=')
    return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: origin }
  }))
  return context.newPage()
}

async function draft(remote: Transport): Promise<BuilderDraft> {
  const result = await remote.getDraft(AbortSignal.timeout(10_000))
  if (!result.success) throw new Error('Expected the committed form draft')
  return result.data
}

function canvas(page: Page) { return page.getByRole('region', { name: 'Form canvas', exact: true }) }
function field(page: Page, title: string) {
  return canvas(page).getByRole('button', { name: 'Select ' + title, exact: true })
}
function label(page: Page) { return page.getByRole('textbox', { name: 'Field label', exact: true }) }
function fieldId(schema: FormSchema, title: string) {
  return Object.values(schema.nodes).find(node => node.label?.en === title)?.id ?? expect.unreachable('Expected ' + title)
}

async function addField(page: Page, kind: string, title: string, remote: Transport) {
  await page.getByRole('button', { name: 'Add ' + kind, exact: true }).press('Enter')
  await browserExpect(label(page)).toHaveValue(kind)
  await label(page).fill(title)
  await label(page).press('Enter')
  await expect.poll(async () => Object.values((await draft(remote)).schema.nodes).map(node => node.label?.en)).toContain(title)
}

async function requireConvergence(pages: readonly Page[], saved: BuilderDraft) {
  const order = saved.schema.pages[0]?.children ?? expect.unreachable('Expected the form page')
  expect(Object.keys(saved.schema.nodes)).toHaveLength(order.length)
  for (const page of pages) {
    await expect.poll(() => canvas(page).locator('[data-node-id]').evaluateAll(nodes =>
      nodes.map(node => node.getAttribute('data-node-id')))).toEqual(order)
    for (const id of order) {
      const title = saved.schema.nodes[id]?.label?.en ?? expect.unreachable('Expected a saved field label')
      await browserExpect(field(page, title)).toBeVisible()
    }
    await browserExpect(page.getByText('Draft saved', { exact: true })).toBeVisible()
  }
}

async function raceLabels(first: Page, second: Page, remote: Transport, gate: Awaited<ReturnType<typeof pauseBuilderTransactions>>, target: NodeId) {
  await Promise.all([field(first, 'Contact').click(), field(second, 'Contact').click()])
  const initial = await draft(remote)
  gate.hold(frame => frame.tx.source === 'user' && frame.tx.ops.some(({ op }) =>
    op.kind === 'node.set' && op.nodeId === target && op.path[0] === 'label'))
  try {
    await Promise.all([label(first).fill('Contact from first editor'), label(second).fill('Contact from second editor')])
    await Promise.all([label(first).press('Enter'), label(second).press('Enter')])
    await expect.poll(() => gate.pending().length).toBe(2)
    expect(gate.pending().map(frame => frame.baseRev)).toEqual([initial.rev, initial.rev])
  } finally { gate.release() }
  await expect.poll(async () => (await draft(remote)).rev).toBe(initial.rev + 2)
  const saved = await draft(remote)
  expect(['Contact from first editor', 'Contact from second editor']).toContain(saved.schema.nodes[target]?.label?.en)
  await requireConvergence([first, second], saved)
}

async function approveWhileDeleting(first: Page, second: Page, remote: Transport,
  gate: Awaited<ReturnType<typeof pauseBuilderTransactions>>, contact: NodeId, obsolete: NodeId) {
  const initial = await draft(remote)
  await first.getByRole('button', { name: 'Edit with AI', exact: true }).click()
  const dialog = first.getByRole('dialog', { name: 'Edit with AI', exact: true })
  await dialog.getByRole('textbox', { name: 'What would you like to change?' }).fill(`Rename ${contact} and ${obsolete}`)
  await dialog.getByRole('button', { name: 'Prepare proposal', exact: true }).click()
  const review = dialog.getByRole('region', { name: 'Review suggestion' })
  await browserExpect(review.getByText('Reviewed contact', { exact: true })).toBeVisible()
  expect((await draft(remote)).rev).toBe(initial.rev)

  gate.hold(frame => frame.tx.source === 'ai')
  try {
    await review.getByRole('button', { name: 'Apply all changes', exact: true }).click()
    await expect.poll(() => gate.pending().length).toBe(1)
    expect(gate.pending()[0]?.baseRev).toBe(initial.rev)
    await field(second, 'Obsolete').click()
    await field(second, 'Obsolete').press('Delete')
    await expect.poll(async () => (await draft(remote)).schema.nodes[obsolete]).toBeUndefined()
    expect((await draft(remote)).rev).toBe(initial.rev + 1)
  } finally { gate.release() }
  const rejected = review.getByRole('checkbox', { name: /Obsolete/u })
  await browserExpect(rejected).toHaveAccessibleDescription(/field or page for this change is missing/u)
  expect((await draft(remote)).rev).toBe(initial.rev + 1)
  await rejected.press('Space')
  await review.getByRole('button', { name: 'Apply selected changes', exact: true }).click()
  await browserExpect(dialog).not.toBeVisible()
  const saved = await draft(remote)
  expect(saved.rev).toBe(initial.rev + 2)
  expect(saved.schema.nodes[contact]?.label?.en).toBe('Reviewed contact')
  expect(saved.schema.nodes[obsolete]).toBeUndefined()
  await requireConvergence([first, second], saved)
}

const mode = process.env.WRONGFORM_COLLAB_AI_E2E
const full = mode === 'full'
const runs = full ? 10 : 1
const runMs = full ? 120_000 : 1_000

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1' && (full || mode === 'quick'))
  .each(Array.from({ length: runs }, (_, index) => index + 1))('converges and publishes across two editors and AI (run %s)', async run => {
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-collab-e2e-'))
    try {
      await withTestDatabase(async ({ pool, url }) => {
        await runCoreMigrations(pool)
        const fixture = await collabFixture(directory, pool, url)
        try {
          const browser = await chromium.launch()
          try {
            const pages = await Promise.all([editor(browser, fixture.origin, fixture.cookie), editor(browser, fixture.origin, fixture.otherCookie)])
            const [first, second] = pages
            const errors: string[] = []
            for (const page of pages) page.on('pageerror', error => errors.push(error.message))
            const gate = await pauseBuilderTransactions(pages)
            const path = `${fixture.origin}/admin/forms/${fixture.formId}/builder`
            const remote = createHttpBuilderTransport({ tenantId: fixture.tenantId, formId: fixture.formId, csrfToken: () => fixture.csrfToken,
              fetch(input, init) {
                const headers = new Headers(init?.headers)
                headers.set('Cookie', fixture.cookie)
                return fetch(new URL(String(input), fixture.origin), { ...init, headers })
              } })
            await Promise.all(pages.map(page => page.goto(path)))
            for (const page of pages) await browserExpect(canvas(page)).toBeVisible()
            await browserExpect(first.getByLabel('People in this form')).toBeVisible()
            const started = performance.now()
            async function pace(fraction: number) {
              await pause(Math.max(0, started + runMs * fraction - performance.now()))
            }

            await addField(first, 'Short text', 'Contact', remote)
            await addField(second, 'Short text', 'Obsolete', remote)
            await addField(first, 'Number', 'Quantity', remote)
            const seeded = await draft(remote)
            const contact = fieldId(seeded.schema, 'Contact')
            const obsolete = fieldId(seeded.schema, 'Obsolete')
            const quantity = fieldId(seeded.schema, 'Quantity')
            await requireConvergence(pages, seeded)

            await pace(.2)
            await raceLabels(first, second, remote, gate, contact)
            await pace(.4)
            const beforeMove = await draft(remote)
            await field(second, 'Quantity').click()
            await field(second, 'Quantity').press('Alt+ArrowUp')
            await expect.poll(async () => (await draft(remote)).rev).toBe(beforeMove.rev + 1)
            const moved = await draft(remote)
            expect(moved.schema.pages[0]?.children).toEqual([contact, quantity, obsolete])
            await requireConvergence(pages, moved)

            await pace(.6)
            await approveWhileDeleting(first, second, remote, gate, contact, obsolete)
            await pace(.8)
            await addField(second, 'Email address', 'Contact email', remote)

            await pace(1)
            const final = await draft(remote)
            await requireConvergence(pages, final)
            expect(performance.now() - started).toBeGreaterThanOrEqual(runMs - 5)
            await first.getByRole('button', { name: 'Publish', exact: true }).click()
            const publication = first.getByRole('dialog', { name: 'Publish form', exact: true })
            await publication.getByRole('button', { name: 'Publish version', exact: true }).click()
            await browserExpect(publication.getByText('Version 1 published.', { exact: true })).toBeVisible()
            const versions = await pool.query('SELECT version, draft_rev::text AS rev, schema FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2',
              [fixture.tenantId, fixture.formId])
            expect(versions).toEqual([{ version: 1, rev: String(final.rev), schema: final.schema }])
            expect(await pool.query("SELECT COUNT(*)::int AS applied FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 AND source = 'ai'",
              [fixture.tenantId, fixture.formId])).toEqual([{ applied: 1 }])
            await publication.getByRole('button', { name: 'Close panel', exact: true }).click()
            await requireConvergence(pages, final)
            expect(errors).toEqual([])
            if (full) process.stdout.write(`Builder collaboration run ${run}/${runs} passed.\n`)
          } finally { await browser.close() }
        } finally { await fixture.stop() }
      })
    } finally { await rm(directory, { force: true, recursive: true }) }
  }, 165_000)
