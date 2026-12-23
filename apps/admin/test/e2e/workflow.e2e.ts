import { receiveMessage } from './company-form.e2e.ts'
import { v } from '@oxog/vld'
import { expect } from '@playwright/test'
import type { APIRequestContext, APIResponse, Browser, Page } from '@playwright/test'

interface PurchaseWorkflowFixture {
  page: Page
  browser: Browser
  origin: string
  mailbox: string
  csrf: string
  workspaceId: string
  userId: string
  markStep: (label: string) => void
  withDocuments: boolean
}

const recipient = 'workflow-purchase-reviewer@example.test'
const timeout = { timeout: 20_000 }
const id = v.object({ id: v.string() })
const messages = v.object({ messages: v.array(v.object({ ID: v.string() })) })
const mail = v.object({ Text: v.string() })
const tasks = v.object({ items: v.array(v.object({ id: v.string(), title: v.object({ en: v.string() }) })) })
const runs = v.object({ runs: v.array(v.object({ id: v.string(), status: v.string() })) })
const timeline = v.object({ active: v.array(v.object({ stepId: v.string(), status: v.string() })) })
const tracking = v.object({ status: v.object({ en: v.string() }), correctionPending: v.boolean().exactOptional() })
const documents = v.object({ items: v.array(v.object({ id: v.string(), submissionId: v.string(), downloadable: v.boolean() })) })
const requestTitle = 'Purchase request fixture'
const reviewNote = 'Add the purchase reference.'

function matchRevision(response: APIResponse) {
  const etag = response.headers().etag
  if (!etag) throw new Error('Missing fixture revision')
  return { 'If-Match': etag }
}

class PurchaseTrackingError extends Error {}

export async function readPurchaseTracking(request: APIRequestContext, endpoint: URL, trackingToken: string) {
  const response = await request.get(endpoint.href, {
    headers: { Authorization: 'Bearer ' + trackingToken },
    maxRetries: 1,
    timeout: 10_000,
  }).catch(() => { throw new PurchaseTrackingError('tracking request failed') })
  if (response.status() !== 200) throw new PurchaseTrackingError(`tracking returned HTTP ${response.status()}`)
  const value = tracking.safeParse(await response.json().catch(() => undefined))
  if (!value.success) throw new PurchaseTrackingError('tracking response has an invalid format')
  return value.data
}

export async function exercisePurchaseWorkflow({ page, browser, origin, mailbox, csrf, workspaceId, userId, markStep, withDocuments }: PurchaseWorkflowFixture) {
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
  const form = await write('post', '/api/v1/forms', { title: requestTitle, workspaceId })
  const formRecord = v.object({ id: v.string(), draftRev: v.number() }).parse(await form.json())
  const formPath = '/api/v1/forms/' + formRecord.id
  const draft = await get(formPath + '/draft')
  markStep('read the purchase form draft')
  const { schema } = v.object({ schema: v.object({ pages: v.tuple([id]).rest(id) }) }).parse(await draft.json())
  const firstPage = schema.pages[0].id
  markStep('add the purchase fields')
  const insertField = (opId: string, fieldId: string, key: string, label: string, type: string, index: number) => ({ opId, op: {
    kind: 'node.insert', parent: { page: firstPage }, descendants: [], index,
    node: { id: fieldId, key, kind: 'field', type: 'core-fields/' + type, sensitive: type === 'email',
      typeVersion: 1, props: {}, label: { en: label }, layout: { span: 12 } },
  } })
  const inserted = await write('post', formPath + '/ops', { baseRev: formRecord.draftRev, tx: {
    txId: 'purchase-input', source: 'user', ops: [
      insertField('purchase-amount', 'nd_01ARZ3NDEKTSV4RRFFQ69G5FAZ', 'amount', 'Amount', 'number', 0),
      insertField('purchase-email', 'nd_01ARZ3NDEKTSV4RRFFQ69G5FB0', 'contact_email', 'Email', 'email', 1),
      insertField('purchase-reference', 'nd_01ARZ3NDEKTSV4RRFFQ69G5FB1', 'purchase_ref', 'Purchase reference', 'text', 2),
      { opId: 'purchase-verify', op: { kind: 'form.set', path: ['settings', 'verification'],
        value: { email: { nodeKey: 'contact_email', requiredBeforeSubmit: withDocuments } } } },
    ],
  } })
  markStep('publish the purchase request form')
  await write('post', formPath + '/publish', { expectedDraftRev: v.object({ rev: v.number() }).parse(await inserted.json()).rev })

  const name = 'Purchase approval'
  const created = await write('post', formPath + '/workflows', { name })
  const workflow = formPath + '/workflows/' + id.parse(await created.json()).id
  const approval = { mode: 'any', requireComment: 'never', allowDelegate: false }
  const branches = ['st_manager', 'st_outside']
  const afterApproval = withDocuments ? 'st_document' : 'st_close'
  const businessSla = { dueIn: 'PT8H', onTimeout: 'none', businessHours: { timezone: 'UTC', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' } }
  const rejected = { on: '*', to: '$end', endOutcome: 'rejected' }
  const step = (stepId: string, type: string, title: string, config: Record<string, unknown>, transitions: object[]) =>
    ({ id: stepId, type: 'workflow-core-steps/' + type, name: { en: title }, config, transitions })
  markStep('save the purchase workflow')
  const updated = await write('put', workflow, { name, draft: {
    version: 1, start: 'st_amount', trigger: { kind: 'submission.created' }, settings: {
      allowCancel: true, tracking: { enabled: true, showSteps: 'all' },
    }, steps: {
      st_amount: step('st_amount', 'condition', 'Check the amount', {}, [
        { on: 'true', when: 'amount > 10000', to: 'st_parallel' }, { on: 'false', to: 'st_single' },
      ]),
      st_parallel: step('st_parallel', 'parallel', 'Review in parallel', { branches }, []),
      st_manager: step('st_manager', 'approval', 'Department manager', { ...approval, ...(withDocuments && { sla: businessSla }), assignees: [
        { kind: 'dataset', datasetKey: 'purchase_departments', keyExpr: '"finance"', column: 'manager' },
      ] }, [{ on: 'approved', to: 'st_join' }, { on: 'changes_requested', to: 'st_correction' }, rejected]),
      st_outside: step('st_outside', 'approval', 'Outside purchase reviewer', { ...approval, assignees: [
        { kind: 'email', email: recipient },
      ] }, [{ on: 'approved', to: 'st_join' }, rejected]),
      st_join: step('st_join', 'join', 'Wait for both decisions', { mode: 'all', branches }, [{ on: 'done', to: afterApproval }]),
      st_single: step('st_single', 'approval', 'Standard purchase review', { ...approval, assignees: [
        { kind: 'user', userId },
      ] }, [{ on: 'approved', to: afterApproval }, rejected]),
      st_correction: { ...step('st_correction', 'review', 'Correct purchase reference', { message: { en: reviewNote }, keys: ['purchase_ref'] },
        [{ on: 'resubmitted', to: 'st_manager' }]), public: true },
      ...(withDocuments && {
        st_document: step('st_document', 'generate-document', 'Archive the approved purchase', { attachToSubmission: true }, [
          { on: 'done', to: 'st_close' }, { on: 'failed', to: '$end', endOutcome: 'rejected' },
        ]),
      }),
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
      const requestCorrection = high && (withDocuments || amount === 10001)
      const verifyEmail = withDocuments || requestCorrection
      const { url } = v.object({ url: v.string() }).parse(await (await write('post', formPath + '/links', { kind: 'single_use' })).json())
      const token = new URL(url).pathname.split('/').at(-1)
      const session = await write('post', '/api/public/v1/sessions', { link: { token } })
      const { bootstrap, sessionToken } = v.object({ bootstrap: v.object({ session: id }), sessionToken: v.string() }).parse(await session.json())
      const sessionPath = '/api/public/v1/sessions/' + bootstrap.session.id
      const authorization = { Authorization: 'Bearer ' + sessionToken }
      const email = 'purchase-respondent-' + amount + '@example.test'
      if (verifyEmail) {
        markStep('verify the purchase respondent email for amount ' + amount)
        await write('post', sessionPath + '/verify/email/start', { value: email }, authorization)
        const verification = await receiveMessage(new URL(mailbox), email, 'Your form verification code')
        const code = verification.match(/\b[0-9]{6}\b/u)?.[0]
        if (!code) throw new Error('Missing respondent verification code')
        await write('post', sessionPath + '/verify/email/check', { code }, authorization)
      }
      const receipt = await write('post', sessionPath + '/submit', {
        values: { amount, ...(verifyEmail && { contact_email: email, purchase_ref: 'Pending reference' }) }, visitedPages: [firstPage], clientDurationMs: 2000,
      }, { ...authorization, 'Idempotency-Key': 'purchase-smoke-' + amount })
      const { submissionId, trackingToken } = v.object({ submissionId: v.string(), trackingToken: v.string() }).parse(await receipt.json())
      const responsePath = '/api/v1/submissions/' + submissionId
      const responseRuns = async () => runs.parse(await (await get(responsePath + '/workflow-runs')).json()).runs
      const runStates = async () => (await responseRuns()).map(run => run.status)
      const memberTasks = async () => tasks.parse(await (await get('/api/v1/tasks?mine=true&submissionId=' + submissionId)).json()).items
      const trackingEndpoint = new URL('/api/public/v1/response-status', origin)
      const trackingInfo = async () => {
        try { return await readPurchaseTracking(visitor.request, trackingEndpoint, trackingToken) }
        catch (failure) {
          if (failure instanceof PurchaseTrackingError) markStep(`read purchase tracking for amount ${amount}: ${failure.message}`)
          throw failure
        }
      }
      markStep('verify the assigned purchase task for amount ' + amount)
      const title = high ? 'Department manager' : 'Standard purchase review'
      await expect.poll(async () => (await memberTasks()).map(task => task.title.en), timeout).toEqual([title])
      expect((await trackingInfo()).status.en).toBe('New')
      let task = (await memberTasks())[0]
      if (requestCorrection && task) {
        markStep('request a purchase correction for amount ' + amount)
        const originalTask = task.id
        await write('post', '/api/v1/tasks/' + originalTask + '/complete', { decision: 'changes_requested', comment: reviewNote })
        const correction = await receiveMessage(new URL(mailbox), email, requestTitle + ' · Changes requested')
        const link = correction.match(/\/e\/review#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}/u)?.[0]
        if (!link) throw new Error('Missing purchase correction link')
        expect((await trackingInfo()).correctionPending).toBe(true)
        await visitor.goto(new URL('/s/status#' + trackingToken, origin).href)
        await expect(visitor.getByRole('region', { name: 'Changes requested', exact: true })).toBeVisible()
        markStep('open the purchase correction link for amount ' + amount)
        await visitor.goto(new URL(link, origin).href)
        const openEditor = visitor.getByRole('button', { name: 'Open editor', exact: true })
        await expect(openEditor).toBeEnabled(timeout)
        markStep('authorize the purchase correction for amount ' + amount)
        const [authorized] = await Promise.all([
          visitor.waitForResponse(response => response.url() === new URL('/api/public/v1/response-edit/authorize', origin).href &&
            response.request().method() === 'POST', timeout),
          openEditor.click(timeout),
        ])
        if (authorized.status() !== 200) markStep(`authorize the purchase correction for amount ${amount} (HTTP ${authorized.status()})`)
        expect(authorized.status()).toBe(200)
        markStep('load the purchase correction editor for amount ' + amount)
        await expect(visitor.getByText(reviewNote, { exact: true })).toBeVisible(timeout)
        const reference = visitor.getByRole('textbox', { name: 'Purchase reference', exact: true })
        const purchaseReference = 'Purchase ' + amount
        await expect(reference).toHaveValue('Pending reference')
        await reference.fill(purchaseReference)
        markStep('save the purchase correction for amount ' + amount)
        const [saved] = await Promise.all([
          visitor.waitForResponse(response => response.url() === new URL('/api/public/v1/response-edit', origin).href &&
            response.request().method() === 'PUT', timeout),
          visitor.getByRole('button', { name: 'Save changes', exact: true }).click(timeout),
        ])
        if (saved.status() !== 200) markStep(`save the purchase correction for amount ${amount} (HTTP ${saved.status()})`)
        expect(saved.status()).toBe(200)
        expect(await saved.headerValue('etag')).toBeTruthy()
        markStep('show the purchase correction receipt for amount ' + amount)
        await expect(visitor.getByRole('status')).toContainText(requestTitle, timeout)
        await expect(visitor.getByRole('heading', { name: 'Correction saved.', exact: true })).toBeFocused(timeout)
        markStep('verify the stored purchase reference for amount ' + amount)
        const details = v.object({ values: v.object({ purchase_ref: v.string() }) }).parse(await (await get(responsePath)).json())
        expect(details.values.purchase_ref).toBe(purchaseReference)
        markStep('verify the reassigned purchase task for amount ' + amount)
        await expect.poll(async () => {
          const assigned = await memberTasks()
          task = assigned.length === 1 ? assigned[0] : undefined
          return task?.id === originalTask ? undefined : task?.title.en
        }, timeout).toBe(title)
        markStep('verify the purchase correction is closed for amount ' + amount)
        expect((await trackingInfo()).correctionPending).toBeUndefined()
      }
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
        const link = mail.parse(await delivery.json()).Text.match(/\/a\/review\?d=approved#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}/u)?.[0]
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
        const approvalUrl = new URL(link, origin)
        const actionEndpoint = new URL('/api/public/v1/workflow-action', origin).href
        const headers = { Authorization: 'Bearer ' + approvalUrl.hash.slice(1) }
        const action = await visitor.request.get(actionEndpoint, { headers })
        markStep('read outside purchase action for amount ' + amount + ' (HTTP ' + action.status() + ')')
        expect(action.status()).toBe(200)
        expect(v.object({ title: v.object({ en: v.string() }) }).parse(await action.json()).title.en).toBe('Outside purchase reviewer')
        const shell = await visitor.goto(approvalUrl.href)
        markStep('open outside purchase page for amount ' + amount + ' (HTTP ' + shell?.status() + ')')
        await expect(visitor.getByRole('heading', { name: 'Outside purchase reviewer', exact: true })).toBeVisible()
        if (amount === 10001) {
          markStep('switch between approval links in the same tab')
          await visitor.getByRole('textbox', { name: 'Comment', exact: true }).fill('Unsubmitted fixture comment')
          await visitor.evaluate(() => { window.location.hash = 'X'.repeat(43) + '.' + 'Y'.repeat(43) })
          await expect(visitor.getByRole('status')).toHaveText('This approval link is unavailable.')
          await expect(visitor.getByRole('heading', { name: 'Outside purchase reviewer', exact: true })).toHaveCount(0)
          await visitor.goBack()
          await expect(visitor.getByRole('heading', { name: 'Outside purchase reviewer', exact: true })).toBeVisible()
          await expect(visitor.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue('')
        }
        markStep('verify opening the outside link left the purchase pending for amount ' + amount)
        expect(await awaitingOutsideDecision()).toEqual(pendingBranches)
        expect((await trackingInfo()).status.en).toBe('New')
        markStep('submit the outside purchase decision for amount ' + amount)
        await visitor.getByRole('button', { name: 'Submit decision', exact: true }).click()
        await expect(visitor.getByRole('status')).toHaveText('Decision submitted.')
        expect((await visitor.request.get(actionEndpoint, { headers })).status()).toBe(404)
      }

      markStep('wait for purchase workflow completion for amount ' + amount)
      await expect.poll(async () => {
        const states = await runStates()
        const completed = states.length === 1 && states[0] === 'completed'
        markStep('verify purchase workflow completion for amount ' + amount + ' (completed: ' + completed + ', runs: ' + states.length + ')')
        return completed
      }, timeout).toBe(true)
      markStep('check the closed tracking status for amount ' + amount)
      const closed = (await trackingInfo()).status.en === 'Closed'
      markStep('verify the closed tracking status for amount ' + amount + ' (closed: ' + closed + ')')
      expect(closed).toBe(true)
      markStep('check remaining purchase tasks for amount ' + amount)
      const remainingTasks = (await memberTasks()).length
      markStep('verify no remaining purchase tasks for amount ' + amount + ' (tasks: ' + remainingTasks + ')')
      expect(remainingTasks).toBe(0)
      if (withDocuments) {
        markStep('verify the private purchase PDF for amount ' + amount)
        const { items } = documents.parse(await (await get(responsePath + '/documents')).json())
        expect(items).toEqual([{ id: expect.any(String), submissionId, downloadable: true }])
        const document = items[0]
        if (!document) throw new Error('Missing archived purchase PDF')
        const documentPath = '/api/v1/documents/' + document.id
        const signed = v.object({ url: v.string() }).parse(await (await get(documentPath + '/url')).json())
        const anonymous = await visitor.request.get(new URL(signed.url, origin).href)
        expect(anonymous.status()).toBe(401)
        const pdf = await get(signed.url)
        expect(pdf.headers()['content-type']).toBe('application/pdf')
        expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-')
      }
      expect(await deliveries()).toHaveLength(received.size)
      await visitor.goto(new URL('/s/status#' + trackingToken, origin).href)
      await expect(visitor.getByText('Closed', { exact: true })).toBeVisible()
    }
  } finally { await visitor.close() }
}
