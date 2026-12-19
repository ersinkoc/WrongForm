import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'
import { verifyUpgradeDocuments } from './upgrade-document-probe.mjs'

const origin = 'http://wrongform-api:3000'
const userId = 'usr_00000000000000000000000001'
const tenantId = 'tnt_00000000000000000000000001'
const workspaceId = 'ws_00000000000000000000000001'
const field = 'upgrade_answer'
const firstValue = 'Response accepted before the upgrade'
const secondValue = 'Response accepted after the upgrade'
const title = 'Upgrade rehearsal form'

async function request(path, status, { token, method = 'GET', body, key, session } = {}) {
  const headers = { Accept: 'application/json', ...session }
  if (token) headers.Authorization = 'Bearer ' + token
  if (key) headers['Idempotency-Key'] = key
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(origin + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  const payload = response.status === 204 ? undefined : await response.json()
  assert.equal(response.status, status, `${method} ${path} returned HTTP ${response.status} (${payload?.code ?? 'unknown'})`)
  return payload
}

async function signIn(password) {
  const login = await fetch(origin + '/api/v1/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: 'upgrade-fixture@example.test', password }),
    redirect: 'error', signal: AbortSignal.timeout(10_000),
  })
  assert.equal(login.status, 200, 'The fixture account could not sign in')
  assert.equal((await login.json()).mfaRequired, false)
  const pairs = login.headers.getSetCookie().map(value => value.split(';', 1)[0])
  const hostSession = pairs.find(value => value.startsWith('__Host-wf_session='))
  const sessionPrefix = hostSession ? '__Host-' : ''
  const session = hostSession ?? pairs.find(value => value.startsWith('wf_session='))
  const csrf = pairs.find(value => value.startsWith(sessionPrefix + 'wf_csrf='))
  assert.ok(session?.split('=')[1] && csrf?.split('=')[1], 'Password sign-in did not issue both cookies')
  const headers = { Cookie: `${session}; ${csrf}`, Origin: origin,
    'X-Wf-Csrf': decodeURIComponent(csrf.slice(csrf.indexOf('=') + 1)) }
  await request('/api/v1/session/switch-tenant', 204, {
    method: 'POST', body: { tenantId }, session: headers,
  })
  return headers
}

async function assertManagementSession(session, formPath, formId) {
  const profile = await request('/api/v1/me', 200, { session })
  assert.equal(profile.user.id, userId)
  assert.equal(profile.activeTenantId, tenantId)
  const form = await request(formPath, 200, { session })
  assert.equal(form.id, formId)
}

async function submit(link, value, key) {
  const session = await request('/api/public/v1/sessions', 201, { method: 'POST', body: { link } })
  const { id } = session.bootstrap.session
  const page = session.bootstrap.form.schema.pages[0].id
  assert.ok(page && session.sessionToken)
  return request('/api/public/v1/sessions/' + id + '/submit', 200, {
    method: 'POST', token: session.sessionToken, key, body: { values: { [field]: value }, visitedPages: [page], clientDurationMs: 2000 },
  })
}

async function assertResponse(token, receipt, publication, value) {
  const response = await request('/api/v1/submissions/' + receipt.submissionId, 200, { token })
  assert.equal(response.id, receipt.submissionId)
  assert.equal(response.formId, publication.formId)
  assert.equal(response.versionId, publication.id)
  assert.equal(response.number, receipt.number)
  assert.equal(response.values[field], value)
}

export async function prepareUpgradeData() {
  const token = readFileSync('/run/upgrade-fixture/token', 'utf8')
  const password = readFileSync('/run/upgrade-fixture/password', 'utf8')
  const form = await request('/api/v1/forms', 201, {
    method: 'POST', token, body: { title, workspaceId, from: { blank: true } },
  })
  const formPath = '/api/v1/forms/' + form.id
  const { schema, rev } = await request(formPath + '/draft', 200, { token })
  const { rev: draftRev } = await request(formPath + '/ops', 200, {
    method: 'POST', token, body: { baseRev: rev, tx: { txId: 'upgrade-field', source: 'user', ops: [
      { opId: 'upgrade-insert', op: { kind: 'node.insert', parent: { page: schema.pages[0].id }, descendants: [], index: 0,
        node: { id: 'nd_01ARZ3NDEKTSV4RRFFQ69G5FAV', key: field, kind: 'field', type: 'core-fields/text', typeVersion: 1,
          props: {}, label: { en: 'Upgrade answer', tr: 'Yükseltme yanıtı' }, layout: { span: 12 }, logic: { required: true } } } },
    ] } },
  })
  const publication = await request(formPath + '/publish', 201, { method: 'POST', token, body: { expectedDraftRev: draftRev } })
  assert.equal(publication.formId, form.id)
  assert.match(publication.schemaHash, /^[0-9a-f]{64}$/u)

  const issued = await request(formPath + '/links', 201, {
    method: 'POST', token, body: { kind: 'expiring', closesAt: new Date(Date.now() + 1_800_000).toISOString(), maxSubmissions: 2 },
  })
  const link = { token: new URL(issued.url).pathname.split('/').at(-1) }
  assert.match(link.token, /^[A-Za-z0-9_-]{43}$/u)
  const first = await submit(link, firstValue, 'upgrade-before')
  assert.equal(first.number, 1)
  await assertResponse(token, first, publication, firstValue)
  const session = await signIn(password)
  await assertManagementSession(session, formPath, form.id)

  return async function verifyUpgradeData() {
    const current = await request(formPath, 200, { token })
    assert.equal(current.title, title)
    assert.equal(current.currentVersionId, publication.id)
    const retained = await request(formPath + '/versions/' + publication.id, 200, { token })
    assert.equal(retained.schemaHash, publication.schemaHash)
    await assertResponse(token, first, publication, firstValue)

    const second = await submit(link, secondValue, 'upgrade-after')
    assert.notEqual(second.submissionId, first.submissionId)
    assert.equal(second.number, first.number + 1)
    await assertResponse(token, second, publication, secondValue)
    await assertResponse(token, first, publication, firstValue)
    await assertManagementSession(session, formPath, form.id)
    const freshSession = await signIn(password)
    await assertManagementSession(freshSession, formPath, form.id)
    let documents
    if (process.env.WRONGFORM_PROBE_DOCUMENTS === 'true') {
      const { rev } = await request(formPath + '/draft', 200, { session: freshSession })
      const signal = AbortSignal.timeout(105_000)
      while (!existsSync('/tmp/upgrade-document-probes')) await setTimeout(100, undefined, { signal })
      documents = await verifyUpgradeDocuments({ origin, session: freshSession, formPath, draftRev: rev, submissionId: second.submissionId })
    }
    return { publicationRetained: true, originalResponseRetained: true, responseAcceptedAfterUpgrade: true,
      managementSessionRetained: true, passwordLoginAfterUpgrade: true,
      responseNumbers: [first.number, second.number], ...(documents && { documents }) }
  }
}
