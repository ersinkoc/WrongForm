import { v } from '@oxog/vld'
import { createRuntimeRegistry } from '@wrongform/renderer'
import type { FormSchema, RespondentBootstrap } from '@wrongform/sdk'
import { Input } from '@wrongform/ui'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { applyPublishedLocale, loadPublishedForm, PublishedFields } from './published-form.js'
import { createClockQueue, createQuestionTimer } from './time-limits.js'

const session = { id: 'rs_' + '1'.repeat(26), token: 'browser-session-proof', hasSavedDraft: false }
const [first, second] = ['pg_01', 'pg_02'] as const
const field = (id: `nd_${string}`, key: string, required = false) => ({ id, key, kind: 'field', type: 'sample/input', typeVersion: 1, props: {},
  layout: { span: 12 }, label: { en: key }, ...(required && { logic: { required: true } }) }) as const

function schemaOf(timing: FormSchema['settings']['timing'], limits: readonly (number | undefined)[] = [], mode: 'wizard' | 'single' = 'wizard'): FormSchema {
  return {
    schemaVersion: 1, variables: [], plugins: {},
    settings: { defaultLocale: 'en', locales: ['en'], mode, saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
      wizard: { progress: 'none', allowBack: true, validateOnNext: true, summaryPage: false },
      limits: { onePer: 'none' }, antiAbuse: { pow: 'off', honeypot: false, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false }, ...(timing && { timing }) },
    pages: mode === 'single' ? [{ id: first, children: ['nd_01', 'nd_02'] }]
      : [first, second].map((id, index) => ({ id, children: [`nd_0${index + 1}` as const], ...(limits[index] !== undefined && { timeLimitSeconds: limits[index] }) })),
    nodes: { nd_01: field('nd_01', 'first', true), nd_02: field('nd_02', 'second') },
    print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
    submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
  }
}

const cleanup: (() => void)[] = []
afterEach(() => { for (const undo of cleanup.splice(0)) undo(); vi.unstubAllGlobals() })

/** The form time runs on like on the server, whatever the browser asks. */
function formClock(ms: number) {
  const end = performance.now() + ms
  return () => ({ formMs: Math.max(0, Math.round(end - performance.now())), pageMs: null })
}

async function mount(schema: FormSchema, clock: (pageId: string | null) => { formMs: number | null; pageMs: number | null }, reply?: () => Response | undefined) {
  const now = new Date().toISOString()
  const bootstrap: RespondentBootstrap = {
    session: { id: session.id, nowAnchor: now, timezone: 'UTC', locale: 'en', expiresAt: new Date(Date.now() + 60_000).toISOString() },
    form: { id: 'frm_' + '1'.repeat(26), versionId: 'fv_' + '1'.repeat(26), version: 1, title: 'Exam', schema },
    registry: { plugins: [] }, theme: {}, messages: {}, verified: {}, initialValues: {}, lockedKeys: [], linkContext: { prefill: {}, url: {} },
  }
  const visits: (string | null)[] = []
  const submissions: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    const body = JSON.parse(String(init?.body))
    if (String(url).endsWith('/clock')) {
      visits.push(body.pageId)
      return Response.json(clock(body.pageId))
    }
    submissions.push(body)
    const rejected = reply?.()
    if (rejected) return rejected
    return Response.json({ submissionId: 'sub_' + '3'.repeat(26), number: 1,
      confirmation: { kind: 'message', title: 'Response received', body: 'Thank you', showPdfDownload: false, showEditLink: false } })
  }))
  const importMap = document.createElement('script')
  importMap.type = 'importmap'
  importMap.textContent = '{"imports":{},"integrity":{}}'
  document.head.append(importMap)
  const registry = await createRuntimeRegistry([{ pluginId: 'sample', setup(context) {
    context.fields.register({ name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
      propsSchema: v.strictObject({}), defaultProps: {}, valueSchema: () => v.string().nullable(), exprType: 'string', ai: { description: 'Text' } })
    context.fields.registerRenderer('input', ({ control, value, onChange }) => <Input {...control}
      value={typeof value === 'string' ? value : ''} onChange={event => onChange(event.currentTarget.value)} />)
  } }])
  const empty = { ...bootstrap, form: { ...bootstrap.form, schema: { ...schema, nodes: {}, pages: schema.pages.map(item => ({ ...item, children: [] })) } } }
  const form = applyPublishedLocale({ ...await loadPublishedForm(empty), registry }, bootstrap)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  cleanup.push(() => { root.unmount(); host.remove(); importMap.remove() })
  flushSync(() => root.render(<PublishedFields form={form} title="Exam" languageControl={null} session={session} onVerified={() => {}} />))
  return { visits, submissions }
}
const input = (name: string) => page.getByRole('textbox', { name })
const received = page.getByRole('heading', { name: 'Response received' })

test('shows the server time, announces the warning in text and ignores a changed computer clock', async () => {
  const { visits } = await mount(schemaOf({ limitSeconds: 600, warnAt: [120] }), formClock(89_000))
  const timer = page.getByRole('timer', { name: 'Time left for the form' })
  await expect.poll(() => timer.element().textContent).toMatch(/^1:2\d$/u)
  await expect.element(page.getByRole('status')).toHaveTextContent('120 seconds or less left for the form.')
  const real = Date.now.bind(Date)
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() - 3_600_000)
  try {
    await new Promise(resolve => setTimeout(resolve, 600))
    expect(timer.element().textContent).toMatch(/^1:2\d$/u)
  } finally { spy.mockRestore() }
  expect(visits.at(-1)).toBe(first)
})

test('rechecks the required answers when the form time ends', async () => {
  let rejections = 1
  const { submissions } = await mount(schemaOf({ limitSeconds: 600 }), formClock(1_500), () => rejections-- > 0
    ? Response.json({ code: 'validation.failed', issues: [{ code: 'core.required', message: 'This field is required.', path: ['first'] }] }, { status: 422 }) : undefined)
  await expect.element(page.getByText(/^Time is up\. Your answers are sent as they are\./u)).toBeVisible()
  await expect.element(input('first')).toHaveAttribute('aria-invalid', 'true')
  expect(submissions).toHaveLength(1)
  await input('first').fill('Late answer')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect.element(received).toBeVisible()
  expect(submissions).toHaveLength(2)
  expect(submissions[1]).toMatchObject({ values: { first: 'Late answer' } })
  expect(submissions[1]).not.toHaveProperty('questionMs')
})

test.each(['wizard', 'single'] as const)('sends a complete form by itself when the time ends (%s)', async mode => {
  const { submissions } = await mount(schemaOf({ limitSeconds: 600, trackQuestions: true }, [], mode), formClock(2_500))
  await input('first').fill('In time')
  await expect.element(received).toBeVisible()
  expect(submissions).toEqual([expect.objectContaining({ values: expect.objectContaining({ first: 'In time' }), questionMs: { nd_01: expect.any(Number) } })])
  await expect.element(page.getByRole('timer')).not.toBeInTheDocument()
})

test('closes the form when late responses are rejected', async () => {
  const { submissions } = await mount(schemaOf({ limitSeconds: 600, onTimeout: 'block' }), () => ({ formMs: 0, pageMs: null }))
  await expect.element(page.getByRole('alert')).toHaveTextContent('Time is up. This form no longer accepts your response.')
  await expect.element(input('first')).not.toBeInTheDocument()
  expect(submissions).toEqual([])
})

test('leaves a page when its time ends, keeps it closed and reopens it only for a missing required answer', async () => {
  const { visits } = await mount(schemaOf(undefined, [30]), pageId => ({ formMs: null, pageMs: pageId === first ? 1_000 : null }))
  await expect.element(page.getByRole('timer', { name: 'Time left for this page' })).toBeVisible()
  await expect.element(input('second')).toBeVisible()
  await expect.element(page.getByRole('button', { name: 'Back' })).not.toBeInTheDocument()
  await page.getByRole('button', { name: 'Send response' }).click()
  await expect.element(input('first')).toBeVisible()
  await new Promise(resolve => setTimeout(resolve, 1_300))
  await expect.element(input('first')).toBeVisible()
  await input('first').fill('Completed')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Send response' }).click()
  await expect.element(received).toBeVisible()
  expect(visits.filter((visit, index) => visit !== null && visit !== visits[index - 1])).toEqual([first, second, first, second])
})

test('still checks the page on "next" in a form with page limits', async () => {
  await mount(schemaOf(undefined, [30]), () => ({ formMs: null, pageMs: 25_000 }))
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect.element(input('first')).toHaveAttribute('aria-invalid', 'true')
  await expect.element(input('second')).not.toBeInTheDocument()
})

test('reports every page in order after the connection returns', async () => {
  const sent: (string | null)[] = []
  let online = false
  const synced = vi.fn()
  const queue = createClockQueue(async visited => {
    if (!online) throw new TypeError('offline')
    sent.push(visited)
    return { formMs: 1, pageMs: null }
  }, synced, 20)
  queue.visit(first)
  queue.visit(second)
  online = true
  await queue.flush()
  expect(sent).toEqual([first, second])
  expect(synced.mock.calls).toEqual([[second, { formMs: 1, pageMs: null }]])
  queue.stop()
})

test('times a question until the next one and pauses in a hidden tab', () => {
  let now = 0
  const schema = schemaOf({ trackQuestions: true })
  const timer = createQuestionTimer({ ...schema, pages: [...schema.pages, { id: 'pg_03', children: ['nd_01', 'nd_02'] }] }, () => now)
  const focus = (id: 'nd_01' | 'nd_02') => timer.observe({ node: schema.nodes[id], focused: true } as Parameters<typeof timer.observe>[0])
  timer.openPage(first)
  now = 1_000
  timer.openPage('pg_03')
  now = 5_000
  focus('nd_02')
  now = 6_000
  timer.visibility(false)
  now = 60_000
  timer.visibility(true)
  now = 61_000
  focus('nd_01')
  now = 61_500
  expect(timer.read()).toEqual({ nd_01: 1_500, nd_02: 2_000 })
})
