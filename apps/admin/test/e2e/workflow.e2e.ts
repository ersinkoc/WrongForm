import { v } from '@oxog/vld'
import { expect } from '@playwright/test'
import type { APIResponse, Browser, Page } from '@playwright/test'

interface PurchaseWorkflowFixture {
  page: Page
  browser: Browser
  origin: string
  mailbox: string
  csrf: string
  workspaceId: string
  userId: string
  markStep: (label: string) => void
}

const recipient = 'workflow-purchase-reviewer@example.test'
const timeout = { timeout: 20_000 }
const id = v.object({ id: v.string() })
const messages = v.object({ messages: v.array(v.object({ ID: v.string() })) })
const mail = v.object({ Text: v.string() })
const tasks = v.object({ items: v.array(v.object({ id: v.string(), title: v.object({ en: v.string() }) })) })
const runs = v.object({ runs: v.array(v.object({ id: v.string(), status: v.string() })) })
const timeline = v.object({ active: v.array(v.object({ stepId: v.string(), status: v.string() })) })
const tracking = v.object({ status: v.object({ en: v.string() }) })

function matchRevision(response: APIResponse) {
  const etag = response.headers().etag
  if (!etag) throw new Error('Missing fixture revision')
  return { 'If-Match': etag }
}

export async function exercisePurchaseWorkflow({ page, browser, origin, mailbox, csrf, workspaceId, userId, markStep }: PurchaseWorkflowFixture) {
  const request = page.request
  const get = async (path: string) => {
    const response = await request.get(new URL(path, origin).href)
    expect(response.status(), path).toBe(200)
    return response
  }
  const write = async (method: 'post' | 'put', path: string, data: unknown, headers: Record<string, string> = {}) => {
    const response = await request[method](new URL(path, origin).href, { data, headers: { 'X-WF-CSRF': csrf, ...headers } })
    expect(response.ok(), `Purchase workflow ${method} returned ${response.status()}`).toBe(true)
    return response
  }

  markStep('create the purchasing dataset')
  const dataset = await write('post', '/api/v1/datasets', {
    key: 'purchase_departments', name: 'Purchase departments', rowKeyColumn: 'department',
    columns: [
      { key: 'department', label: 'Department', type: 'string' },
      { key: 'manager', label: 'Manager', type: 'string' },
    ],
  })
  const { id: datasetId } = id.parse(await dataset.json())
  markStep('import the purchasing manager directory')
  await write('put', '/api/v1/datasets/' + datasetId + '/rows?mode=replace',
    'department,manager\nfinance,' + userId, { ...matchRevision(dataset), 'Content-Type': 'text/csv' })

  markStep('create the purchase request form')
  const form = await write('post', '/api/v1/forms', { title: 'Purchase request fixture', workspaceId })
  const formRecord = v.object({ id: v.string(), draftRev: v.number() }).parse(await form.json())
  const formPath = '/api/v1/forms/' + formRecord.id
  const draft = await get(formPath + '/draft')
  markStep('read the purchase form draft')
  const { schema } = v.object({ schema: v.object({ pages: v.tuple([id]).rest(id) }) }).parse(await draft.json())
  const firstPage = schema.pages[0].id
  markStep('add the purchase amount field')
  const inserted = await write('post', formPath + '/ops', { baseRev: formRecord.draftRev, tx: {
    txId: 'purchase-input', source: 'user', ops: [{ opId: 'purchase-amount', op: {
      kind: 'node.insert', parent: { page: firstPage }, descendants: [], index: 0,
      node: { id: 'nd_01ARZ3NDEKTSV4RRFFQ69G5FAZ', key: 'amount', kind: 'field', type: 'core-fields/number',
        typeVersion: 1, props: {}, label: { en: 'Amount' }, layout: { span: 12 } },
    } }],
  } })
  markStep('publish the purchase request form')
  await write('post', formPath + '/publish', { expectedDraftRev: v.object({ rev: v.number() }).parse(await inserted.json()).rev })

  const name = 'Purchase approval'
  const created = await write('post', formPath + '/workflows', { name })
  const workflow = formPath + '/workflows/' + id.parse(await created.json()).id
  const approval = { mode: 'any', requireComment: 'never', allowDelegate: false }
  const branches = ['st_manager', 'st_outside']
  const rejected = { on: '*', to: '$end', endOutcome: 'rejected' }
  const step = (stepId: string, type: string, title: string, config: Record<string, unknown>, transitions: object[]) =>
    ({ id: stepId, type: 'workflow-core-steps/' + type, name: { en: title }, config, transitions })
  markStep('save the purchase workflow')
  const updated = await write('put', workflow, { name, draft: {
    version: 1, start: 'st_amount', trigger: { kind: 'submission.created' }, settings: {
      allowCancel: true, tracking: { enabled: true, showSteps: 'none' },
    }, steps: {
      st_amount: step('st_amount', 'condition', 'Check the amount', {}, [
        { on: 'true', when: 'amount > 10000', to: 'st_parallel' }, { on: 'false', to: 'st_single' },
      ]),
      st_parallel: step('st_parallel', 'parallel', 'Review in parallel', { branches }, []),
      st_manager: step('st_manager', 'approval', 'Department manager', { ...approval, assignees: [
        { kind: 'dataset', datasetKey: 'purchase_departments', keyExpr: '"finance"', column: 'manager' },
      ] }, [{ on: 'approved', to: 'st_join' }, rejected]),
      st_outside: step('st_outside', 'approval', 'Outside purchase reviewer', { ...approval, assignees: [
        { kind: 'email', email: recipient },
      ] }, [{ on: 'approved', to: 'st_join' }, rejected]),
      st_join: step('st_join', 'join', 'Wait for both decisions', { mode: 'all', branches }, [{ on: 'done', to: 'st_close' }]),
      st_single: step('st_single', 'approval', 'Standard purchase review', { ...approval, assignees: [
        { kind: 'user', userId },
      ] }, [{ on: 'approved', to: 'st_close' }, rejected]),
      st_close: step('st_close', 'set-status', 'Close the purchase request', { status: 'closed' }, [{ on: 'done', to: '$end' }]),
    },
  } }, matchRevision(created))
  markStep('publish the purchase workflow')
  await write('post', workflow + '/publish', {}, matchRevision(updated))

  const visitor = await browser.newPage({ locale: 'en-US' })
  const search = new URL('/api/v1/search', mailbox)
  search.searchParams.set('query', 'to:' + recipient)
  const deliveries = async () => {
    const response = await fetch(search, { signal: AbortSignal.timeout(3_000) })
    expect(response.status).toBe(200)
    return messages.parse(await response.json()).messages
  }
  const received = new Set<string>()
  try {
    for (const amount of [10000, 10001, 50, 18000, 9999, 30000, 5000, 13000, 9990, 12000]) {
      markStep('submit the purchase request for amount ' + amount)
      const high = amount > 10000
      const { url } = v.object({ url: v.string() }).parse(await (await write('post', formPath + '/links', { kind: 'single_use' })).json())
      const token = new URL(url).pathname.split('/').at(-1)
      const session = await write('post', '/api/public/v1/sessions', { link: { token } })
      const { bootstrap, sessionToken } = v.object({ bootstrap: v.object({ session: id }), sessionToken: v.string() }).parse(await session.json())
      const receipt = await write('post', '/api/public/v1/sessions/' + bootstrap.session.id + '/submit', {
        values: { amount }, visitedPages: [firstPage], clientDurationMs: 2000,
      }, { Authorization: 'Bearer ' + sessionToken, 'Idempotency-Key': 'purchase-smoke-' + amount })
      const { submissionId, trackingToken } = v.object({ submissionId: v.string(), trackingToken: v.string() }).parse(await receipt.json())
      const responsePath = '/api/v1/submissions/' + submissionId
      const responseRuns = async () => runs.parse(await (await get(responsePath + '/workflow-runs')).json()).runs
      const runStates = async () => (await responseRuns()).map(run => run.status)
      const memberTasks = async () => tasks.parse(await (await get('/api/v1/tasks?mine=true&submissionId=' + submissionId)).json()).items
      const publicStatus = async () => {
        const response = await visitor.request.get(new URL('/api/public/v1/tracking/' + trackingToken, origin).href)
        expect(response.status()).toBe(200)
        return tracking.parse(await response.json()).status.en
      }
      markStep('verify the assigned purchase task for amount ' + amount)
      const title = high ? 'Department manager' : 'Standard purchase review'
      await expect.poll(async () => (await memberTasks()).map(task => task.title.en), timeout).toEqual([title])
      expect(await publicStatus()).toBe('New')
      const task = (await memberTasks())[0]
      if (!task) throw new Error('Missing purchase approval task')
      await write('post', '/api/v1/tasks/' + task.id + '/complete', { decision: 'approved' })

      if (high) {
        const pending = async () => (await deliveries()).filter(message => !received.has(message.ID))
        markStep('wait for outside purchase email for amount ' + amount)
        await expect.poll(async () => (await pending()).length, timeout).toBe(1)
        const message = (await pending())[0]
        if (!message) throw new Error('Missing outside purchase approval email')
        received.add(message.ID)
        markStep('read outside purchase email for amount ' + amount)
        const delivery = await fetch(new URL('/api/v1/message/' + encodeURIComponent(message.ID), mailbox), { signal: AbortSignal.timeout(3_000) })
        expect(delivery.status).toBe(200)
        const link = mail.parse(await delivery.json()).Text.match(/\/a\/[A-Za-z0-9_-]{43}\?d=approved/u)?.[0]
        if (!link) throw new Error('Missing action link in purchase approval email')
        markStep('wait for both purchase branches to settle for amount ' + amount)
        const run = (await responseRuns())[0]
        if (!run) throw new Error('Missing purchase workflow run')
        const awaitingOutsideDecision = async () => {
          const detail = await get('/api/v1/workflow-runs/' + run.id)
          return timeline.parse(await detail.json()).active.map(entry => entry.stepId + ':' + entry.status).sort()
        }
        const pendingBranches = ['st_join:waiting', 'st_outside:waiting']
        await expect.poll(awaitingOutsideDecision, timeout).toEqual(pendingBranches)
        const actionToken = new URL(link, origin).pathname.split('/').at(-1)
        const action = await visitor.request.get(new URL('/api/public/v1/actions/' + actionToken, origin).href)
        markStep('read outside purchase action for amount ' + amount + ' (HTTP ' + action.status() + ')')
        expect(action.status()).toBe(200)
        expect(v.object({ title: v.object({ en: v.string() }) }).parse(await action.json()).title.en).toBe('Outside purchase reviewer')
        const shell = await visitor.goto(new URL(link, origin).href)
        markStep('open outside purchase page for amount ' + amount + ' (HTTP ' + shell?.status() + ')')
        await expect(visitor.getByRole('heading', { name: 'Outside purchase reviewer', exact: true })).toBeVisible()
        markStep('verify opening the outside link left the purchase pending for amount ' + amount)
        expect(await awaitingOutsideDecision()).toEqual(pendingBranches)
        expect(await publicStatus()).toBe('New')
        markStep('submit the outside purchase decision for amount ' + amount)
        await visitor.getByRole('button', { name: 'Submit decision', exact: true }).click()
        await expect(visitor.getByRole('status')).toHaveText('Decision submitted.')
        expect((await visitor.request.get(new URL('/api/public/v1/actions/' + actionToken, origin).href)).status()).toBe(404)
      }

      markStep('verify final purchase status for amount ' + amount)
      await expect.poll(runStates, timeout).toEqual(['completed'])
      expect(await publicStatus()).toBe('Closed')
      expect(await memberTasks()).toEqual([])
      expect(await deliveries()).toHaveLength(received.size)
      await visitor.goto(new URL('/s/' + trackingToken, origin).href)
      await expect(visitor.getByText('Closed', { exact: true })).toBeVisible()
    }
  } finally { await visitor.close() }
}
