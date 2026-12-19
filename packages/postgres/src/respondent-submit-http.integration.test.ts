import { createHash, createHmac, hkdfSync } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, EventProcessor, formSchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import {
  createDocumentRenderJob, createFormEmailRenderer, createLocalStorage, createHttpApp, createProtectedResponseValues,
  createRespondentReceiptDocumentRoutes, createRespondentDraftRoute, createRespondentEditRoutes, createRespondentSubmitRoute, createWorkflowTrackingRoute,
  createTrackingAuthorization, createWorkflowTrackingRecoveryRoute, identifyAccessLink, registerSubmissionReceiptDelivery, registerWorkflowTrackingRecovery, startRespondentSession,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { readPlainPostgresDump } from './test-postgres-dump.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const masterKey = Buffer.alloc(32, 219)
const pluginId = 'submit-fixture'
const editWindowHours = 2
const publicUrl = new URL('http://forms.example.test')
const receipt = v.object({ submissionId: v.string(), number: v.number(), confirmation: v.unknown(), receiptPdf: v.literal(true).exactOptional(), editToken: v.string().optional(), trackingToken: v.string().exactOptional() })

function latch() {
  let resolve = () => {}
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve: () => { resolve() } }
}

function requestBody(values: Readonly<Record<string, unknown>>, visitedPages: readonly string[], honeypot?: string) {
  return { values, visitedPages, clientDurationMs: 1, ...(honeypot !== undefined && { honeypot }) }
}

function submissionRequest(body: object, sessionId: string, token: string | null, key?: string) {
  return new Request(new URL('/api/public/v1/sessions/' + sessionId + '/submit', publicUrl), {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }),
      ...(key && { 'Idempotency-Key': key }) },
    body: JSON.stringify(body),
  })
}

async function fixture(pool: Parameters<typeof seedRealtimeForm>[0], count: number, maxSubmissions: number | null, {
  printReceipt = false, mailReceipt = false, protectAnswer = false, protectEmail = false, receiptStorage, tenantValidator, configurePublication,
}: {
  readonly tenantValidator?: string
  readonly configurePublication?: (schema: ReturnType<typeof emptySchema>) => ReturnType<typeof emptySchema>
  readonly printReceipt?: boolean
  readonly mailReceipt?: boolean
  readonly protectAnswer?: boolean
  readonly protectEmail?: boolean
  readonly receiptStorage?: Parameters<typeof createRespondentReceiptDocumentRoutes>[0]['storage']
} = {}) {
  await runCoreMigrations(pool)
  const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
  const base = emptySchema('en')
  const ids = Array.from({ length: count }, () => newId('nd'))
  const defaultSchema = {
    ...base,
    settings: {
      ...base.settings, locales: ['en', 'tr'], saveAndResume: { ...base.settings.saveAndResume, enabled: true },
      ...((mailReceipt || protectEmail) && { notifications: { respondentReceipt: { enabled: true, includeAnswers: false, includePdf: mailReceipt } } }),
    },
    pages: base.pages.map(page => ({ ...page, children: ids })),
    nodes: Object.fromEntries(ids.map((id, index) => [id, {
      id, kind: 'field', type: pluginId + '/text', key: 'answer_' + index, typeVersion: 1, props: {},
      layout: { span: 12 }, logic: { required: true }, ...((protectAnswer || protectEmail) && { sensitive: true }),
      ...(protectEmail && { type: 'core-fields/email' }),
      ...(tenantValidator !== undefined && { validations: [{ id: 'tenant/eligibility', params: { prefix: 'Allowed ' } }] }),
    }])),
    submit: { editWindowHours,
      confirmation: { kind: 'message', title: { en: 'Response {{ $submission.number }}' }, body: { en: 'Thanks {{ answer_0 }}' },
        showEditLink: true, showPdfDownload: printReceipt } },
  }
  const schema = configurePublication ? configurePublication(formSchema.parse(defaultSchema)) : defaultSchema
  const versionId = newId('fv')
  await pool.query("INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status) VALUES ($1,'1.0.0','core','{}','installed')", [pluginId])
  await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, pluginId])
  if (protectEmail) {
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('core-fields','1.0.0','core','{}','installed','fixture-email')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'core-fields',true)", [tenantId])
  }
  await pool.query(`
    INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ($1,$2,$3,1,$4::jsonb,'fixture',$5::jsonb,0,'fixture')
  `, [versionId, tenantId, formId, schema, { [pluginId]: '1.0.0', ...(protectEmail && { 'core-fields': '1.0.0' }) }])
  if (tenantValidator !== undefined) {
    const validatorId = newId('tsc')
    const sourceHash = createHash('sha256').update(tenantValidator).digest('hex')
    const newerSource = 'export default () => false'
    const newerHash = createHash('sha256').update(newerSource).digest('hex')
    await pool.query(`
      INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
      SELECT $3, tenant_id, 'validator', 'eligibility', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, validatorId])
    await pool.query(`
      INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
      SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
      UNION ALL SELECT tenant_id, id, 2, $5, $6, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
    `, [tenantId, validatorId, tenantValidator, sourceHash, newerSource, newerHash])
    await pool.query(`
      UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2
    `, [tenantId, validatorId])
    await pool.query(`
      UPDATE core.form_versions SET script_lock = $3 WHERE tenant_id = $1 AND id = $2
    `, [tenantId, versionId, { 'tenant/eligibility': { id: validatorId, version: 1, sourceHash } }])
  }
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
  const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
    ?? expect.unreachable('Expected the fixture link')
  await pool.query('UPDATE core.access_links SET max_submissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, location.linkId, maxSubmissions])
  async function begin(resolved = location, expectedVersion = versionId) {
    const session = await startRespondentSession({
      database, location: resolved, expectedVersionId: expectedVersion, now: new Date(), requestedLocale: null, acceptLanguage: null,
    })
    return session.kind === 'started' ? session : expect.unreachable('Expected a started session')
  }

  const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
  const field = { name: 'text', kind: 'field', version: 1, exprType: 'string', propsSchema: v.strictObject({}), valueSchema: () => v.string() }
  kernel.registries.fields.registerForReload(pluginId, field)
  if (protectEmail) {
    const emailField = { ...field, name: 'email', valueSchema: () => v.email() }
    kernel.registries.fields.registerForReload('core-fields', emailField)
  }
  const subjectSecret = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.gdpr-subject.v1', 32))
  const emailDigest = (tenantId: string, value: string) => createHmac('sha256', subjectSecret).update(JSON.stringify([tenantId, value])).digest('hex')
  const protection = createProtectedResponseValues(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }])), emailDigest)
  const rejectedSpam = vi.fn()
  const warnDiscard = vi.fn()
  const pdf = Buffer.from('%PDF-1.7\nPrivate respondent fixture\n%%EOF\n')
  const render = vi.fn(async () => pdf)
  if (printReceipt || mailReceipt) {
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'pdf-chromium',true)", [tenantId])
    kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render })
  }
  const activeKernel = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) =>
    id === pluginId || id === 'core-fields' && candidate === 'fixture-email' || id === 'pdf-chromium' && candidate === 'fixture-pdf' }
  const appFor = (confirmationRedirectOrigins: readonly string[] = []) => createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests: kernel.requests, authenticate() { throw new Error('Public forms do not use a management session') } },
    rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: [
      createRespondentSubmitRoute({ database, kernel: activeKernel, publicUrl, masterKey, confirmationRedirectOrigins,
        documentsAvailable: printReceipt || mailReceipt,
        guard: input => input.honeypotEnabled && input.honeypotValue ? 'reject' : 'allow',
        rejectedSpam, failureLogger: { warn: warnDiscard }, protection }),
      createWorkflowTrackingRoute(database, masterKey),
      createWorkflowTrackingRoute(database, masterKey, undefined, 'header'),
      createWorkflowTrackingRecoveryRoute({ database, kernel, masterKey, transport: 'header' }),
      createWorkflowTrackingRecoveryRoute({ database, kernel, masterKey }), createRespondentDraftRoute({ database, requests: kernel.requests }),
      ...(tenantValidator !== undefined ? createRespondentEditRoutes(database, activeKernel, undefined, undefined, protection) : []),
      ...(receiptStorage ? createRespondentReceiptDocumentRoutes({ database, requests: kernel.requests, masterKey, publicUrl: publicUrl.href, storage: receiptStorage }) : [])],
  })
  const app = appFor()
  const first = await begin()
  const send = (body: object, key?: string, token: string | null = first.token, sessionId = first.session.id, target = app) =>
    target.fetch(submissionRequest(body, sessionId, token, key), '192.0.2.41')
  const saveDraft = (respondent: Awaited<ReturnType<typeof begin>>, answer: string) =>
    app.fetch(new Request(new URL('/api/public/v1/sessions/' + respondent.session.id + '/draft', publicUrl), {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + respondent.token },
      body: JSON.stringify({ values: { answer_0: answer }, pageId: null }),
    }))
  return { send, saveDraft, begin, app, appFor, kernel: activeKernel, database, tenantId, formId, first, versionId, schema, location, rejectedSpam, warnDiscard, render, emailDigest }
}

runInPostgres('applies confirmation redirect policy to new and replayed receipts without duplicating responses', async () => {
  await withTestDatabase(async ({ pool }) => {
    const partner = 'https://receipts.example.test:8443'
    const confirmation = { kind: 'redirect', url: JSON.stringify(partner + '/thanks') } as const
    const { send, begin, appFor, kernel, tenantId, formId } = await fixture(pool, 1, null, {
      protectAnswer: true,
      configurePublication: schema => ({ ...schema, submit: { ...schema.submit, rules: [
        { when: 'answer_0 == "local"', confirmation: { kind: 'redirect', url: '"/thanks"' } },
        { when: 'true', confirmation },
      ] } }),
    })
    try {
      await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', ['https://installed.example.test'])
      const readReceipt = async (response: Response) => {
        expect(response.status).toBe(200)
        return receipt.parse(await response.json())
      }
      const allowed = appFor([partner])
      const body = requestBody({ answer_0: 'Ada' }, [])
      const accepted = await readReceipt(await send(body, 'redirect-allowed', undefined, undefined, allowed))
      expect(accepted.confirmation).toEqual({ kind: 'redirect', url: partner + '/thanks' })
      expect(await readReceipt(await send(body, 'redirect-allowed', undefined, undefined, allowed))).toEqual(accepted)
      const replay = await readReceipt(await send(body, 'redirect-allowed'))
      expect(replay).toMatchObject({ submissionId: accepted.submissionId, number: accepted.number,
        confirmation: { kind: 'message', title: 'Response received' } })
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId]))
        .toEqual([{ id: accepted.submissionId }])

      const blocked = await begin()
      expect((await readReceipt(await send(body, 'redirect-blocked', blocked.token, blocked.session.id))).confirmation)
        .toMatchObject({ kind: 'message', title: 'Response 2', body: 'Thanks Ada' })
      const local = await begin()
      const localBody = requestBody({ answer_0: 'local' }, [])
      expect((await readReceipt(await send(localBody, 'redirect-local', local.token, local.session.id))).confirmation)
        .toEqual({ kind: 'redirect', url: 'https://installed.example.test/thanks' })
    } finally { await kernel.stop() }
  })
}, 20_000)

runInPostgres('enforces the organization monthly limit between concurrent forms and replays the accepted receipt', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, begin, database, kernel, tenantId, formId, versionId, first, location } = await fixture(pool, 1, null)
    try {
      const setLimit = (limit: number | null) => pool.query(
        'UPDATE core.plans SET limits = $1 WHERE id = $2', [{ submissionsPerMonth: limit }, 'realtime-test'],
      )
      const secondForm = newId('frm')
      const secondVersion = newId('fv')
      await pool.query(`
        INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
        SELECT $3, tenant_id, workspace_id, title, 'second-form', 'published', draft_schema, created_by
        FROM core.forms WHERE tenant_id = $1 AND id = $2
      `, [tenantId, formId, secondForm])
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        SELECT $3, tenant_id, $4, 1, schema, schema_hash, plugin_lock, draft_rev, published_by
        FROM core.form_versions WHERE tenant_id = $1 AND id = $2
      `, [tenantId, versionId, secondVersion, secondForm])
      await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, secondForm, secondVersion])
      const secondLocation = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'second-form' })
        ?? expect.unreachable('Expected the second form link')
      const second = await begin(secondLocation, secondVersion)
      const body = requestBody({ answer_0: 'Ada' }, [])
      const submit = (respondent: typeof first, key = 'monthly-quota') => send(body, key, respondent.token, respondent.session.id)
      const used = () => pool.query('SELECT accepted_count::int AS count FROM core.submission_monthly_usage WHERE tenant_id = $1', [tenantId])
      const quotaProblem = { code: 'quota.submissions', status: 402 }
      await setLimit(0)
      const refused = await submit(first)
      expect(refused.status).toBe(402)
      expect(await refused.json()).toMatchObject(quotaProblem)
      expect(await used()).toEqual([])

      await setLimit(1)
      const replies = await Promise.all([submit(first), submit(second)])
      expect(replies.map(response => response.status).sort()).toEqual([200, 402])
      const winner = replies[0]?.status === 200 ? first : second
      const loser = winner === first ? second : first
      const accepted = replies.find(response => response.status === 200) ?? expect.unreachable('Expected one accepted response')
      const saved = receipt.parse(await accepted.json())
      expect(await (await submit(winner)).json()).toEqual(saved)
      expect(await (await submit(winner, 'new-response')).json()).toMatchObject(quotaProblem)
      expect(await used()).toEqual([{ count: 1 }])
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([{ id: saved.submissionId }])
      expect(await pool.query("SELECT COUNT(*)::int AS count FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.created'", [tenantId]))
        .toEqual([{ count: 1 }])
      expect(await pool.query('SELECT SUM(used_count)::int AS count FROM core.access_links WHERE tenant_id = $1 AND id IN ($2, $3)',
        [tenantId, location.linkId, secondLocation.linkId])).toEqual([{ count: 1 }])

      await setLimit(null)
      expect((await submit(loser)).status).toBe(200)
      expect(await used()).toEqual([{ count: 2 }])
    } finally { await kernel.stop() }
  })
})

runInPostgres('recomputes wizard routing and persists only fields from the session publication', async () => {
  await withTestDatabase(async ({ pool }) => {
    const firstPage = newId('pg')
    const onSitePage = newId('pg')
    const lastPage = newId('pg')
    type Field = Extract<ReturnType<typeof emptySchema>['nodes'][`nd_${string}`], { kind: 'field' }>
    function field(key: string, logic: Field['logic']): Field {
      return { id: newId('nd'), key, kind: 'field', type: `${pluginId}/text`, typeVersion: 1, props: {},
        layout: { span: 12 }, ...(logic && { logic }) }
    }
    const onSite = 'answer_0 == "on-site"'
    const attendance = field('answer_0', { required: true })
    const room = field('room', { required: true })
    const name = field('name', { required: true })
    const details = field('details', { visible: onSite, required: onSite })
    const hidden = field('private_note', { visible: 'false' })
    const disabled = field('read_only', { enabled: 'false' })
    const { send, kernel, tenantId, formId, versionId, location, schema } = await fixture(pool, 1, null, {
      configurePublication: base => ({
        ...base,
        settings: { ...base.settings, mode: 'wizard', wizard: { progress: 'steps', allowBack: true, validateOnNext: true, summaryPage: true } },
        nodes: Object.fromEntries([attendance, room, name, details, hidden, disabled].map(node => [node.id, node])),
        pages: [
          { id: firstPage, children: [attendance.id], next: [{ when: 'answer_0 == "remote"', goto: lastPage }] },
          { id: onSitePage, children: [room.id] },
          { id: lastPage, children: [name.id, details.id, hidden.id, disabled.id] },
        ],
      }),
    })
    try {
      const visited = [firstPage, lastPage]
      const wrongType = await send(requestBody({ answer_0: 42, name: 'Ada' }, visited))
      expect(wrongType.status).toBe(422)
      expect(await wrongType.json()).toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ path: ['answer_0'] })]) })
      const missingRoom = await send(requestBody({ answer_0: 'on-site', name: 'Ada', details: 'Morning' }, visited))
      expect(missingRoom.status).toBe(422)
      expect(await missingRoom.json()).toMatchObject({ issues: [{ code: 'core.required', path: ['room'] }] })
      const missingDetails = await send(requestBody({ answer_0: 'on-site', room: 'A', name: 'Ada' }, [firstPage, onSitePage, lastPage]))
      expect(missingDetails.status).toBe(422)
      expect(await missingDetails.json()).toMatchObject({ issues: [{ code: 'core.required', path: ['details'] }] })
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query('SELECT used_count FROM core.access_links WHERE id = $1', [location.linkId])).toEqual([{ used_count: 0 }])

      const replacement = newId('fv')
      const updated = { ...schema, pages: schema.pages.map(page => page.id === firstPage ? { ...page, next: [] } : page) }
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        SELECT $4, tenant_id, form_id, 2, $5::jsonb, 'replacement', plugin_lock, draft_rev, published_by
        FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND id = $3
      `, [tenantId, formId, versionId, replacement, updated])
      await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, replacement])

      const accepted = await send(requestBody({
        answer_0: 'remote', name: 'Ada', room: 'Unvisited', details: 'Not visible',
        private_note: 'Hidden', read_only: 'Disabled', unknown_field: 'Unknown',
      }, [firstPage, onSitePage, lastPage]), 'wizard-submission')
      expect(accepted.status, await accepted.clone().text()).toBe(200)
      const { submissionId } = receipt.parse(await accepted.json())
      expect(await pool.query('SELECT form_version_id, values FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
        .toEqual([{ form_version_id: versionId, values: { answer_0: 'remote', name: 'Ada' } }])
      expect(await pool.query("SELECT payload #> '{data,values}' AS values FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.created'", [tenantId]))
        .toEqual([{ values: { answer_0: 'remote', name: 'Ada' } }])
    } finally { await kernel.stop() }
  })
})

runInPostgres('validates submit and edit with the published organization validator', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, app, kernel, tenantId } = await fixture(pool, 1, null, {
      tenantValidator: 'export default ({ value, params }) => value.startsWith(params.prefix)',
    })
    try {
      const rejected = await send(requestBody({ answer_0: 'Private rejected value' }, []))
      expect(rejected.status).toBe(422)
      const error = await rejected.json()
      expect(error).toMatchObject({ issues: [{ code: 'tenant.validator_invalid', path: ['answer_0'] }] })
      expect(JSON.stringify(error)).not.toContain('Private rejected value')
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])

      const accepted = await send(requestBody({ answer_0: 'Allowed original' }, []))
      expect(accepted.status).toBe(200)
      const { editToken } = receipt.parse(await accepted.json())
      const url = new URL('/api/public/v1/edit/' + (editToken ?? expect.unreachable('Expected edit token')), publicUrl)
      const opened = await app.fetch(new Request(url))
      expect(opened.status).toBe(200)
      expect(opened.headers.get('cache-control')).toBe('no-store')
      expect(await opened.json()).toMatchObject({
        tenantValidatorScripts: [{ name: 'eligibility', source: 'export default ({ value, params }) => value.startsWith(params.prefix)' }],
      })
      const unauthorized = await app.fetch(new Request(new URL('/api/public/v1/edit/' + 'a'.repeat(43), publicUrl)))
      expect(unauthorized.status).toBe(401)
      expect(await unauthorized.text()).not.toContain('tenantValidatorScripts')
      const revision = opened.headers.get('etag') ?? expect.unreachable('Expected edit revision')
      const save = (answer: string) => app.fetch(new Request(url, {
        method: 'PUT', headers: { 'content-type': 'application/json', 'if-match': revision },
        body: JSON.stringify({ values: { answer_0: answer } }),
      }))
      expect((await save('Private rejected edit')).status).toBe(422)
      expect(await pool.query('SELECT values FROM core.submissions WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ values: { answer_0: 'Allowed original' } }])
      expect((await save('Allowed revised')).status).toBe(200)
      expect(await pool.query('SELECT values FROM core.submissions WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ values: { answer_0: 'Allowed revised' } }])
    } finally { await kernel.stop() }
  })
})

runInPostgres('returns a generic unavailable error for an invalid organization validator result', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, kernel, tenantId } = await fixture(pool, 1, null, {
      tenantValidator: 'export default () => "Private script output"',
    })
    try {
      const rejected = await send(requestBody({ answer_0: 'Private response' }, []))
      expect(rejected.status).toBe(503)
      const error = await rejected.text()
      expect(error).toContain('plugin.unavailable')
      expect(error).not.toContain('Private script output')
      expect(error).not.toContain('Private response')
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
    } finally { await kernel.stop() }
  })
})

runInPostgres('replays the accepted HTTP receipt after the link reaches its limit, without another event or edit secret in storage', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, kernel, tenantId, location, rejectedSpam, warnDiscard } = await fixture(pool, 1, 1)
    try {
      const body = requestBody({ answer_0: 'Ada' }, [])
      expect((await send(body, undefined, null)).status).toBe(401)
      const invalid = await send(requestBody({}, []))
      expect(invalid.status).toBe(422)
      expect(await invalid.json()).toMatchObject({ issues: [{ code: 'core.required', path: ['answer_0'] }] })
      expect(warnDiscard).not.toHaveBeenCalled()
      const discardInput = { ...body, honeypot: 'filled' }
      const discarded = await send(discardInput, 'spam-key')
      expect(discarded.status).toBe(200)
      const discardedReceipt = receipt.parse(await discarded.json())
      expect(rejectedSpam).toHaveBeenCalledOnce()
      expect(warnDiscard.mock.calls).toEqual([[{
        requestId: discarded.headers.get('x-request-id'), operationId: 'submitRespondentForm',
      }, 'Respondent submission discarded']])
      warnDiscard.mockImplementationOnce(() => { throw new Error('Writer failed') })
      const withFailedWriter = await send(discardInput, 'spam-key')
      expect(withFailedWriter.status).toBe(200)
      expect(await withFailedWriter.json()).toEqual({ ...discardedReceipt, submissionId: expect.any(String) })
      expect(rejectedSpam).toHaveBeenCalledTimes(2)
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
      const [initial, repeated] = await Promise.all([send(body, 'submitted'), send(body, 'submitted')])
      expect(initial.status).toBe(200)
      expect(repeated.status).toBe(200)
      const accepted = receipt.parse(await initial.json())
      expect(accepted).toMatchObject({ number: 1, confirmation: { kind: 'message', title: 'Response 1', body: 'Thanks Ada' } })
      expect(accepted.editToken).toMatch(/^[a-zA-Z0-9_-]{43}$/u)
      expect(await repeated.json()).toEqual(accepted)
      expect(warnDiscard).toHaveBeenCalledTimes(2)
      expect((await send(body, 'submitted')).status).toBe(200)
      expect((await send(requestBody({ answer_0: 'Different' }, []), 'submitted')).status).toBe(409)
      expect((await send(body, 'unclaimed')).status).toBe(410)
      expect(await pool.query('SELECT id, edit_token_hash FROM core.submissions WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ id: accepted.submissionId, edit_token_hash: digestOpaqueToken(accepted.editToken ?? '') }])
      expect(await pool.query('SELECT used_count FROM core.access_links WHERE id = $1', [location.linkId])).toEqual([{ used_count: 1 }])
      expect(await pool.query("SELECT id FROM core.outbox WHERE type = 'submission.created'")).toHaveLength(1)
      const stored = await pool.query("SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = 'submission.create'", [tenantId])
      expect(await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(stored).toHaveLength(1)
      expect(JSON.stringify(stored)).not.toContain(accepted.editToken)
    } finally { await kernel.stop() }
  })
})

runInPostgres('encrypts the repeat receipt for a sensitive publication and keeps the original response', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, kernel, tenantId } = await fixture(pool, 1, null, { protectAnswer: true })
    try {
      const body = requestBody({ answer_0: 'Private confirmation value' }, [])
      const first = await send(body, 'protected')
      expect(first.status).toBe(200)
      const accepted = receipt.parse(await first.json())
      expect(accepted.confirmation).toMatchObject({ body: 'Thanks Private confirmation value' })
      const entries = () => pool.query("SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = 'submission.create'", [tenantId])
      const firstStored = await entries()
      expect(firstStored).toMatchObject([{ response: { keyVersion: 1, ciphertext: expect.any(String) } }])
      expect(JSON.stringify(firstStored)).not.toContain('Private confirmation value')
      expect(JSON.stringify(firstStored)).not.toContain(accepted.submissionId)
      expect(await (await send(body, 'protected')).json()).toEqual(accepted)
      expect(await entries()).toEqual(firstStored)
      expect((await send(requestBody({ answer_0: 'Different' }, []), 'protected')).status).toBe(409)
    } finally { await kernel.stop() }
  })
})

runInPostgres('seals a protected email on the public submit route and delivers the private receipt', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    const { send, kernel, tenantId, emailDigest } = await fixture(pool, 1, null, { protectEmail: true })
    try {
      const address = 'protected-answer@example.test'
      const accepted = await send(requestBody({ answer_0: address }, []), 'sealed-email')
      expect(accepted.status, await accepted.clone().text()).toBe(200)
      const { submissionId } = receipt.parse(await accepted.json())
      const [row] = await pool.query(`SELECT "values", encrypted_values, key_version, protected_email_hashes, respondent_email, receipt_recipient
        FROM core.submissions WHERE tenant_id = $1 AND id = $2`, [tenantId, submissionId])
      expect(row).toMatchObject({ values: {}, key_version: 1, protected_email_hashes: [emailDigest(tenantId, address)], respondent_email: null })
      expect(row?.encrypted_values).toBeInstanceOf(Uint8Array)
      expect(row?.receipt_recipient).toBeInstanceOf(Uint8Array)
      const [event] = await pool.query(`SELECT payload FROM core.outbox
        WHERE tenant_id = $1 AND type = 'submission.created' AND payload #>> '{subject,id}' = $2`, [tenantId, submissionId])
      expect(event).toMatchObject({ payload: { data: { values: { answer_0: '[encrypted]' } } } })
      const mail = vi.fn()
      const { consumers, outbox } = kernel.events
      const consumer = registerSubmissionReceiptDelivery({ consumers, masterKey, render: await createFormEmailRenderer(),
        async send(_delivery, message) { mail(message) } })
      const processor = new EventProcessor(outbox ?? expect.unreachable('Expected an outbox'), consumers)
      await expect(processor.consume(consumer.id, event?.payload)).resolves.toBe('consumed')
      expect(mail).toHaveBeenCalledOnce()
      expect(mail.mock.calls[0]?.[0]).toMatchObject({ to: address })
      if (process.env.WRONGFORM_PGDUMP_TESTS === '1') {
        const dump = await readPlainPostgresDump(url)
        expect(dump).toContain('COPY core.submissions')
        expect(dump).toContain('COPY core.outbox')
        expect(dump).toContain(submissionId)
        expect(dump).not.toContain(address)
      }
    } finally { await kernel.stop() }
  })
})

runInPostgres('prints a receipt once for the accepted respondent session and rejects changed responses or sessions', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, begin, kernel, database, tenantId, first, render } = await fixture(pool, 1, null, { printReceipt: true })
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-respondent-pdf-'))
    try {
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      const worker = createDocumentRenderJob({ database, kernel, storage, publicUrl: publicUrl.href })
      const body = requestBody({ answer_0: 'Original receipt' }, [])
      expect((await send({ ...body, honeypot: 'filled' }, 'spam')).status).toBe(200)
      expect(await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
      const accepted = await send(body, 'with-pdf')
      expect(accepted.status).toBe(200)
      const { submissionId } = receipt.parse(await accepted.json())
      expect((await send(body, 'with-pdf')).status).toBe(200)
      const jobs = await pool.query(`SELECT id, submission_id, requested_by_kind, requested_by, revision, status
        FROM core.document_render_jobs WHERE tenant_id = $1`, [tenantId])
      expect(jobs).toHaveLength(1)
      expect(jobs[0]).toMatchObject({ submission_id: submissionId, requested_by_kind: 'respondent', requested_by: first.session.id, revision: '1', status: 'queued' })
      expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.document_render_requested'", [tenantId])).toHaveLength(1)
      const documentId = v.string().parse(jobs[0]?.id)
      await worker.handle({ tenantId, documentId }, new AbortController().signal)
      expect(await pool.query('SELECT status FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2', [tenantId, documentId])).toEqual([{ status: 'ready' }])
      expect(await pool.query('SELECT submission_id FROM core.documents WHERE tenant_id = $1', [tenantId])).toEqual([{ submission_id: submissionId }])
      expect(render).toHaveBeenCalledOnce()

      const changed = receipt.parse(await (await send(body, 'changed')).json())
      const unrelated = receipt.parse(await (await send(body, 'unrelated')).json())
      const expired = receipt.parse(await (await send(body, 'expired')).json())
      const other = await begin()
      await pool.query(`UPDATE core.document_render_jobs SET requested_by = $3 WHERE tenant_id = $1 AND submission_id = $2`,
        [tenantId, unrelated.submissionId, other.session.id])
      const [unrelatedJob] = await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2', [tenantId, unrelated.submissionId])
      await worker.handle({ tenantId, documentId: unrelatedJob?.id }, new AbortController().signal)
      await pool.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'pdf-chromium'", [tenantId])
      const unrendered = await send(body, 'renderer-unavailable')
      expect(unrendered.status).toBe(200)
      const unrenderedReceipt = receipt.parse(await unrendered.json())
      expect(unrenderedReceipt.receiptPdf).toBeUndefined()
      expect(await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2',
        [tenantId, unrenderedReceipt.submissionId])).toEqual([])
      await pool.query('UPDATE core.submissions SET revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, changed.submissionId])
      const [changedJob] = await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2', [tenantId, changed.submissionId])
      await worker.handle({ tenantId, documentId: changedJob?.id }, new AbortController().signal)
      await pool.query('UPDATE core.respondent_sessions SET expires_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, first.session.id])
      const [expiredJob] = await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2', [tenantId, expired.submissionId])
      await worker.handle({ tenantId, documentId: expiredJob?.id }, new AbortController().signal)
      expect(await pool.query("SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND status = 'failed' ORDER BY id", [tenantId]))
        .toEqual([changedJob, unrelatedJob, expiredJob])
      expect(render).toHaveBeenCalledOnce()
    } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})

runInPostgres('releases a ready PDF only to the same respondent session with a live signature', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-respondent-pdf-download-'))
    const storage = { name: 'local', driver: createLocalStorage(directory) }
    const { send, begin, app, kernel, database, tenantId, first } = await fixture(pool, 1, null, { printReceipt: true, receiptStorage: storage })
    try {
      const accepted = await send(requestBody({ answer_0: 'Private receipt' }, []), 'download')
      expect(accepted.status).toBe(200)
      const result = receipt.parse(await accepted.json())
      expect(result.receiptPdf).toBe(true)
      await pool.query(`UPDATE core.tenant_creation_requests SET response = response - 'receiptPdf'
        WHERE tenant_id = $1 AND operation = 'submission.create'`, [tenantId])
      const replay = await send(requestBody({ answer_0: 'Private receipt' }, []), 'download')
      expect(await replay.json()).toEqual(result)
      const status = (session: string) => `/api/public/v1/sessions/${session}/receipts/${result.submissionId}/document`
      const request = (path: string, token: string | null = first.token, headers?: Record<string, string>) => app.fetch(new Request(new URL(path, publicUrl), {
        headers: { ...(token && { Authorization: 'Bearer ' + token }), ...headers },
      }), '192.0.2.41')
      const own = status(first.session.id)
      expect((await request(own, null)).status).toBe(401)
      expect(await (await request(own)).json()).toEqual({ status: 'queued' })
      const elsewhere = await begin()
      expect((await request(status(elsewhere.session.id), elsewhere.token)).status).toBe(404)
      const [job] = await pool.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2', [tenantId, result.submissionId])
      const worker = createDocumentRenderJob({ database, kernel, storage, publicUrl: publicUrl.href })
      const documentId = v.string().parse(job?.id)
      await worker.handle({ tenantId, documentId }, new AbortController().signal)
      const grant = await request(own)
      expect(grant.status).toBe(200)
      expect(grant.headers.get('cache-control')).toBe('no-store')
      const ready = v.object({ status: v.literal('ready'), url: v.string(), expiresAt: v.iso.datetime(), filename: v.string() }).parse(await grant.json())
      const lifetime = Date.parse(ready.expiresAt) - Date.now()
      expect(lifetime).toBeGreaterThan(3_595_000)
      expect(lifetime).toBeLessThanOrEqual(3_600_000)
      const download = new URL(ready.url, publicUrl)
      expect(download.pathname).toBe(own + '/download')
      expect((await request(ready.url, null)).status).toBe(401)
      expect((await request(status(elsewhere.session.id) + '/download' + download.search, elsewhere.token)).status).toBe(404)
      const pdf = await request(ready.url)
      expect(pdf.status).toBe(200)
      expect(pdf.headers.get('content-type')).toBe('application/pdf')
      expect(pdf.headers.get('content-disposition')).toContain('attachment;')
      expect(await pdf.text()).toContain('Private respondent fixture')
      const issued = await request(own, first.token, { 'X-WF-Receipt-Transport': 'header' })
      const privateGrant = new URL(v.object({ url: v.string() }).parse(await issued.json()).url, publicUrl)
      expect(privateGrant.pathname).toBe(own + '/download')
      expect(privateGrant.search).toBe('')
      expect(privateGrant.hash).toMatch(/^#exp=\d+&sig=/u)
      const proof = { 'X-WF-Receipt-Grant': privateGrant.hash.slice(1) }
      expect((await request(privateGrant.pathname)).status).toBe(404)
      expect((await request(privateGrant.pathname, null, proof)).status).toBe(401)
      expect((await request(status(elsewhere.session.id) + '/download', elsewhere.token, proof)).status).toBe(404)
      expect((await request(ready.url, first.token, proof)).status).toBe(404)
      expect((await request(privateGrant.pathname, first.token, { 'X-WF-Receipt-Grant': proof['X-WF-Receipt-Grant'] + '&sig=duplicate' })).status).toBe(404)
      const partial = await request(privateGrant.pathname, first.token, { ...proof, Range: 'bytes=0-4' })
      expect(partial.status).toBe(206)
      expect(await partial.text()).toBe('%PDF-')
      expect((await request(own + '/download?exp=1&sig=' + encodeURIComponent(download.searchParams.get('sig') ?? ''))).status).toBe(404)
      expect((await request(ready.url + '&sig=duplicate')).status).toBe(404)
      await pool.query('UPDATE core.documents SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, documentId])
      expect((await request(ready.url)).status).toBe(404)
      expect((await request(privateGrant.pathname, first.token, proof)).status).toBe(404)
      expect((await request(own)).status).toBe(404)
    } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})

runInPostgres('queues a receipt without API renderer access and serves it within the assigned session and workspace', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: target }) => {
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-receipt-'))
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      const { kernel, database: assigned, tenantId, formId, first } = await fixture(target, 1, null, { printReceipt: true })
      try {
        await runCoreMigrations(source)
        const workspace = (await target.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId]))[0]
        const workspaceId = v.string().parse(workspace?.workspace_id)
        await source.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned','Assigned','{}')")
        await source.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status,db_target)
          VALUES ($1,'assigned','Assigned','assigned','active','dedicated:receipt-fixture')`, [tenantId])
        await source.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspaceId, tenantId])
        await source.query('INSERT INTO core.respondent_session_locations (session_id,tenant_id) VALUES ($1,$2)', [first.session.id, tenantId])
        await source.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
          VALUES ($1,'1.0.0','core','{}','installed',NULL), ('pdf-chromium','0.1.0','core','{}','installed','fixture-pdf')`, [pluginId])
        await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true), ($1,'pdf-chromium',true)",
          [tenantId, pluginId])
        await target.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'pdf-chromium'", [tenantId])
        await target.query("UPDATE core.tenants SET settings = settings || jsonb_build_object('pdfa', true) WHERE id = $1", [tenantId])
        const database = identityDatabase(source, ['tenancy'])
        const content: Pick<TenantContentRouter, 'read' | 'write'> = {
          read: (id, _, run) => assigned.withTenant(id, run, { snapshot: true }),
          write: (id, _, run) => assigned.withTenant(id, run),
        }
        const options = { database, requests: kernel.requests, masterKey, publicUrl: publicUrl.href, storage, content }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate() { throw new Error('Public forms do not use a management session') } },
          rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: [
            ...createRespondentReceiptDocumentRoutes(options),
            createRespondentSubmitRoute({ database, kernel, publicUrl, masterKey, documentsAvailable: true, pdfWorkerRendering: true, content, guard: () => 'allow' }),
          ],
        })
        const submit = () => app.fetch(new Request(new URL(`/api/public/v1/sessions/${first.session.id}/submit`, publicUrl), {
          method: 'POST', headers: { authorization: 'Bearer ' + first.token, 'content-type': 'application/json', 'idempotency-key': 'assigned-receipt' },
          body: JSON.stringify(requestBody({ answer_0: 'Private receipt' }, [])),
        }))
        const submitWithoutRenderer = async () => {
          const apiRenderer = vi.spyOn(kernel.registries.pdfRenderers, 'get').mockReturnValue(undefined)
          try { return await submit() } finally { apiRenderer.mockRestore() }
        }
        const accepted = await submitWithoutRenderer()
        expect(accepted.status).toBe(200)
        const result = receipt.parse(await accepted.json())
        expect(result.receiptPdf).toBe(true)
        expect(await (await submitWithoutRenderer()).json()).toMatchObject(result)
        const { submissionId } = result
        expect(await source.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1', [tenantId])).toEqual([])
        const status = `/api/public/v1/sessions/${first.session.id}/receipts/${submissionId}/document`
        const request = (path: string, token: string | null = first.token, headers?: Record<string, string>) => app.fetch(new Request(new URL(path, publicUrl), {
          headers: { ...(token && { Authorization: 'Bearer ' + token }), ...headers },
        }))
        expect(await (await request(status)).json()).toEqual({ status: 'queued' })
        const [job] = await target.query('SELECT id, pdfa FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2', [tenantId, submissionId])
        expect(job?.pdfa).toBe(false)
        const documentId = v.string().parse(job?.id)
        const worker = createDocumentRenderJob({ database: assigned, kernel, storage, publicUrl: publicUrl.href,
          assignment: { primary: database, tenantId, reference: 'receipt-fixture' } })
        await worker.handle({ tenantId, documentId }, new AbortController().signal)
        const { url } = v.object({ status: v.literal('ready'), url: v.string() }).parse(
          await (await request(status, first.token, { 'X-WF-Receipt-Transport': 'header' })).json())
        const download = new URL(url, publicUrl)
        expect(download.pathname).toBe(status + '/download')
        expect(download.search).toBe('')
        const proof = { 'X-WF-Receipt-Grant': download.hash.slice(1) }
        const getPdf = (token: string | null = first.token) => request(download.pathname, token, proof)
        expect((await getPdf(null)).status).toBe(401)
        expect(await (await getPdf()).text()).toContain('Private respondent fixture')
        await source.query('UPDATE core.workspaces SET archived_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, workspaceId])
        expect((await getPdf()).status).toBe(404)
        await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenantId, workspaceId])
        await target.query('UPDATE core.documents SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, documentId])
        expect((await getPdf()).status).toBe(404)
        await target.query('UPDATE core.documents SET revoked_at = NULL WHERE tenant_id = $1 AND id = $2', [tenantId, documentId])
        const expiredAt = new Date(Date.now() - 60_000)
        await target.query(`UPDATE core.respondent_sessions SET started_at = $3::timestamptz - interval '1 minute', expires_at = $3
          WHERE tenant_id = $1 AND id = $2`, [tenantId, first.session.id, expiredAt])
        expect((await getPdf()).status).toBe(404)
      } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
    })
  })
})

runInPostgres('sends a private receipt PDF once after rendering and sends a plain receipt when rendering fails', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-respondent-pdf-email-'))
    const storage = { name: 'local', driver: createLocalStorage(directory) }
    const { send, app, kernel, database, tenantId, formId, first, render } = await fixture(pool, 1, null, { mailReceipt: true, receiptStorage: storage })
    try {
      const mailbox = 'verified@example.test'
      const workflowId = newId('wfl')
      const definition = { settings: { tracking: { enabled: true } } }
      await pool.query(`INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Tracking',$4::jsonb)`,
        [workflowId, tenantId, formId, definition])
      await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
        VALUES ($1,$2,1,$3::jsonb,'fixture')`, [tenantId, workflowId, definition])
      await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, workflowId])
      await pool.query('UPDATE core.respondent_sessions SET verified = $3::jsonb WHERE tenant_id = $1 AND id = $2',
        [tenantId, first.session.id, { email: mailbox }])
      const { consumers, outbox } = kernel.events
      const deliver = vi.fn<Parameters<typeof registerSubmissionReceiptDelivery>[0]['send']>(async () => {})
      const consumer = registerSubmissionReceiptDelivery({ consumers, send: deliver, render: await createFormEmailRenderer(), storage, tracking: { masterKey, publicUrl: publicUrl.href } })
      const processor = new EventProcessor(outbox ?? expect.unreachable('Expected an outbox'), consumers)
      const worker = createDocumentRenderJob({ database, kernel, storage, publicUrl: publicUrl.href })
      const event = async (type: 'submission.created' | 'core.notify_receipt_pdf_requested' | 'core.workflow.tracking_email_requested', submissionId: string) => {
        const [row] = await pool.query("SELECT id, payload FROM core.outbox WHERE tenant_id = $1 AND type = $2 AND payload#>>'{subject,id}' = $3",
          [tenantId, type, submissionId])
        return row ?? expect.unreachable('Expected a committed receipt event')
      }
      const body = requestBody({ answer_0: 'Private email receipt' }, [])
      async function submit(key: string) {
        const response = await send(body, key)
        expect(response.status).toBe(200)
        const accepted = receipt.parse(await response.json())
        expect(accepted.receiptPdf).toBeUndefined()
        const original = await event('submission.created', accepted.submissionId)
        const [job] = await pool.query('SELECT id, receipt_public, receipt_email_event_id FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2',
          [tenantId, accepted.submissionId])
        expect(job).toMatchObject({ receipt_public: false, receipt_email_event_id: original.id })
        expect(await processor.consume(consumer.id, original.payload)).toBe('consumed')
        const publicStatus = await app.fetch(new Request(new URL(`/api/public/v1/sessions/${first.session.id}/receipts/${accepted.submissionId}/document`, publicUrl),
          { headers: { Authorization: 'Bearer ' + first.token } }))
        expect(publicStatus.status).toBe(404)
        const trackingToken = accepted.trackingToken ?? expect.unreachable('Expected the receipt tracking token')
        expect(JSON.stringify(original.payload)).not.toContain(trackingToken)
        return { documentId: v.string().parse(job?.id), submissionId: accepted.submissionId, eventId: original.id, trackingToken }
      }

      const accepted = await submit('with-email-pdf')
      expect(deliver).not.toHaveBeenCalled()
      await worker.handle({ tenantId, documentId: accepted.documentId }, new AbortController().signal)
      const ready = await event('core.notify_receipt_pdf_requested', accepted.submissionId)
      expect(ready.payload).toMatchObject({ causationId: accepted.eventId, data: { documentId: accepted.documentId } })
      const deliveryConsumer = 'core.send-submission-receipt-pdf'
      expect(await processor.consume(deliveryConsumer, ready.payload)).toBe('consumed')
      expect(await processor.consume(deliveryConsumer, ready.payload)).toBe('duplicate')
      expect(deliver).toHaveBeenCalledOnce()
      const message = deliver.mock.calls[0]?.[1]
      expect(message).toMatchObject({ to: mailbox, template: 'form-receipt',
        attachments: [{ pdf: { filename: expect.stringMatching(/\.pdf$/u) } }] })
      expect(Buffer.from(message?.attachments?.[0]?.pdf?.bytes ?? []).toString()).toContain('Private respondent fixture')
      const emailTrackingToken = message?.content?.text.match(/\/s\/status#([A-Za-z0-9_-]{43}\.[0-9]{1,15}\.[A-Za-z0-9_-]{43})/u)?.[1]
        ?? expect.unreachable('Expected an expiring tracking proof in the receipt email')
      const locator = accepted.trackingToken.slice(0, 43)
      expect(emailTrackingToken.startsWith(locator + '.')).toBe(true)
      expect(emailTrackingToken).not.toBe(accepted.trackingToken)
      const statusUrl = new URL('/api/public/v1/response-status', publicUrl)
      const bearer = (value: string) => ({ Authorization: 'Bearer ' + value })
      const trackingStatus = async (value: string) => (await app.fetch(new Request(statusUrl, { headers: bearer(value) }))).status
      expect(await trackingStatus(accepted.trackingToken)).toBe(200)
      expect(await trackingStatus(emailTrackingToken)).toBe(200)
      expect((await app.fetch(new Request(new URL('/api/public/v1/tracking/' + emailTrackingToken, publicUrl)))).status).toBe(200)
      expect((await app.fetch(new Request(new URL('?token=' + emailTrackingToken, statusUrl)))).status).toBe(404)
      expect(await trackingStatus(locator)).toBe(404)
      const expired = createTrackingAuthorization(masterKey).email(locator, new Date(Date.now() - 11 * 60_000))
      expect(await trackingStatus(expired)).toBe(404)
      const renewal = vi.fn<Parameters<typeof registerWorkflowTrackingRecovery>[0]['send']>().mockResolvedValue(undefined)
      const recoveryConsumer = registerWorkflowTrackingRecovery({ consumers, masterKey, send: renewal,
        publicUrl: publicUrl.href, render: await createFormEmailRenderer() })
      const refresh = (token: string) => app.fetch(new Request(new URL('/api/public/v1/response-status/refresh', publicUrl), {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...bearer(token) }, body: '{}',
      }))
      expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.tracking_email_requested'", [tenantId])).toEqual([])
      expect((await refresh(expired)).status).toBe(204)
      expect((await refresh(locator)).status).toBe(204)
      const recoveryEvent = await event('core.workflow.tracking_email_requested', accepted.submissionId)
      expect(await processor.consume(recoveryConsumer.id, recoveryEvent.payload)).toBe('consumed')
      expect(await processor.consume(recoveryConsumer.id, recoveryEvent.payload)).toBe('duplicate')
      const recoveryMessage = renewal.mock.calls[0]?.[1]
      expect(recoveryMessage).toMatchObject({ to: mailbox, template: 'workflow-tracking', data: {} })
      expect(recoveryMessage?.attachments).toBeUndefined()
      expect(recoveryMessage?.content?.text).not.toContain('Private email receipt')
      const fresh = recoveryMessage?.content?.text.match(/\/s\/status#([A-Za-z0-9_-]{43}\.[0-9]{1,15}\.[A-Za-z0-9_-]{43})/u)?.[1]
        ?? expect.unreachable('Expected the renewed email proof')
      expect(await trackingStatus(fresh)).toBe(200)
      const trackingUrl = new URL('/s/status#' + emailTrackingToken, publicUrl).href
      expect(message?.content?.html.replaceAll('&#x2F;', '/')).toContain(`href="${trackingUrl}"`)
      expect(message?.content?.text).toContain(trackingUrl)
      expect(message?.data).toEqual({})

      const stale = await submit('stale-email-pdf')
      await pool.query('UPDATE core.submissions SET revision = revision + 1 WHERE tenant_id = $1 AND id = $2', [tenantId, stale.submissionId])
      await worker.handle({ tenantId, documentId: stale.documentId }, new AbortController().signal)
      const failed = await event('core.notify_receipt_pdf_requested', stale.submissionId)
      expect(await processor.consume(deliveryConsumer, failed.payload)).toBe('consumed')
      expect(deliver).toHaveBeenCalledTimes(2)
      expect(deliver.mock.calls[1]?.[1]).toMatchObject({ to: mailbox, template: 'form-receipt' })
      expect(deliver.mock.calls[1]?.[1].attachments).toBeUndefined()
      const changedMailbox = await submit('verified-address-changed')
      await worker.handle({ tenantId, documentId: changedMailbox.documentId }, new AbortController().signal)
      const pendingMail = await event('core.notify_receipt_pdf_requested', changedMailbox.submissionId)
      await pool.query('UPDATE core.respondent_sessions SET verified = $3::jsonb WHERE tenant_id = $1 AND id = $2',
        [tenantId, first.session.id, { email: 'another@example.test' }])
      expect(await processor.consume(deliveryConsumer, pendingMail.payload)).toBe('consumed')
      expect(deliver).toHaveBeenCalledTimes(3)
      expect(deliver.mock.calls[2]?.[1]).toMatchObject({ to: mailbox, template: 'form-receipt' })
      expect(deliver.mock.calls[2]?.[1].attachments).toBeUndefined()
      expect(render).toHaveBeenCalledTimes(2)
    } finally { await kernel.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})

runInPostgres('accepts a 100-field response in under 300 ms at p95', { tags: ['respondent-timing'], timeout: 45_000 }, async () => {
  const submissionFields = 100
  const limitMs = 300
  const rounds = 15
  await withTestDatabase(async ({ pool }) => {
    const { app, begin, first, send, kernel, tenantId, formId } = await fixture(pool, submissionFields, null)
    try {
      const body = requestBody(Object.fromEntries(Array.from({ length: submissionFields }, (_, index) => ['answer_' + index, 'Value ' + index])), [])
      const clients = [first, await begin(), await begin(), await begin()].map((respondent, index) => ({
        respondent, index, ip: `192.0.2.${41 + index}`,
      }))
      const sendFor = ({ respondent, ip }: typeof clients[number], key: string) =>
        app.fetch(submissionRequest(body, respondent.session.id, respondent.token, key), ip)
      for (const client of clients) {
        const warmup = await sendFor(client, `warmup-${client.index}`)
        expect(warmup.status).toBe(200)
        await warmup.body?.cancel()
      }
      const latency: number[] = []
      for (let round = 0; round < rounds; round++) {
        for (const client of clients) {
          const key = `attempt-${round}-${client.index}`
          const start = performance.now()
          const response = await sendFor(client, key)
          latency.push(performance.now() - start)
          expect(response.status, key).toBe(200)
          await response.body?.cancel()
        }
      }
      const [stored] = await pool.query('SELECT count(*)::int AS count FROM core.submissions WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])
      expect(stored?.count).toBe(latency.length + clients.length)
      const p95 = latency.toSorted((left, right) => left - right)[Math.ceil(latency.length * 0.95) - 1]
        ?? expect.unreachable('Missing submission samples')
      const evidence = { headSha: process.env.GITHUB_SHA, ciRunId: process.env.GITHUB_RUN_ID && Number(process.env.GITHUB_RUN_ID),
        respondents: clients.length, warmupSubmissions: clients.length, acceptedSubmissions: stored?.count,
        submissionFields, samples: latency.length, samplesMs: latency, submissionP95Ms: p95, limitMs }
      const output = process.env.WRONGFORM_SUBMISSION_LATENCY_REPORT
      if (output) await writeFile(output, JSON.stringify(evidence, null, 2) + '\n')
      process.stdout.write(JSON.stringify(evidence) + '\n')
      for (let index = rounds + 1; index < 20; index++) expect((await send(body, 'warmup-0')).status).toBe(200)
      const limited = await send(body, 'warmup-0')
      expect(limited.status).toBe(429)
      expect(limited.headers.get('RateLimit-Limit')).toBe('20')
      expect(limited.headers.get('Retry-After')).toMatch(/^\d+$/u)
      expect(p95).toBeLessThan(limitMs)
    } finally { await kernel.stop() }
  })
})

runInPostgres('releases the session lock during validation and refuses a changed session at commit', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, kernel, first, tenantId } = await fixture(pool, 1, null)
    const started = latch()
    const release = latch()
    kernel.hooks.on({ id: pluginId, trust: 'core' }, 'submission.beforeValidate', async () => {
      started.resolve()
      await release.promise
    })
    let request: Promise<Response> | undefined
    try {
      request = send(requestBody({ answer_0: 'Ada' }, []), 'session-changed')
      await Promise.race([started.promise, request.then(() => { throw new Error('Expected the validation hook first') })])
      await pool.query("UPDATE core.respondent_sessions SET locale = 'tr' WHERE tenant_id = $1 AND id = $2", [tenantId, first.session.id])
      release.resolve()
      const response = await request
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'conflict.submission_stale' })
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
    } finally {
      release.resolve()
      await request?.catch(() => undefined)
      await kernel.stop()
    }
  })
})

runInPostgres('removes only the committed response draft and refuses late autosaves of that draft', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, saveDraft, begin, kernel, first, tenantId } = await fixture(pool, 1, null)
    try {
      const other = await begin()
      expect((await saveDraft(first, 'old answer')).status).toBe(204)
      expect((await saveDraft(other, 'separate draft')).status).toBe(204)
      const answer = requestBody({ answer_0: 'submitted' }, [])
      const discarded = await send({ ...answer, honeypot: 'filled' }, 'discarded-draft')
      expect(discarded.status).toBe(200)
      expect(await pool.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId])).toHaveLength(2)
      const accepted = await send(answer, 'retire-current-draft')
      expect(accepted.status).toBe(200)
      expect(await pool.query('SELECT session_id, values FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ session_id: other.session.id, values: { answer_0: 'separate draft' } }])
      const late = await saveDraft(first, 'late old answer')
      expect(late.status).toBe(409)
      expect(await late.json()).toMatchObject({ code: 'conflict.respondent_submitted' })
      expect((await send(answer, 'retire-current-draft')).status).toBe(200)
      expect(await pool.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ session_id: other.session.id }])
    } finally { await kernel.stop() }
  })
})


runInPostgres('issues opt-in tracking on the receipt without storing the raw public link', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, app, formId, tenantId, kernel } = await fixture(pool, 1, null)
    try {
      const body = requestBody({ answer_0: 'Private response' }, [])
      const first = receipt.parse(await (await send(body, 'no-tracking')).json())
      expect(first.trackingToken).toBeUndefined()
      const id = newId('wfl')
      const steps = {
        st_public: { name: { en: 'Public review' }, public: true },
        st_private: { name: { en: 'Internal decision' }, public: false },
        st_waiting: { name: { en: 'Public wait' }, public: true },
      }
      const definition = { settings: { tracking: { enabled: true, showSteps: 'all' } }, steps }
      await pool.query(`INSERT INTO core.workflows (id, tenant_id, form_id, name, draft) VALUES ($1,$2,$3,'Tracking',$4::jsonb)`,
        [id, tenantId, formId, definition])
      await pool.query(`INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by)
        VALUES ($1,$2,1,$3::jsonb,'fixture')`, [tenantId, id, definition])
      await pool.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenantId, id])
      const result = await send(body, 'tracking')
      expect(result.status).toBe(200)
      const tracked = receipt.parse(await result.json())
      const token = tracked.trackingToken ?? expect.unreachable('Expected the public tracking credential')
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/u)
      const locator = token.slice(0, 43)
      expect(receipt.parse(await (await send(body, 'tracking')).json()).trackingToken).toBe(token)
      expect(await pool.query('SELECT tracking_token_hash AS digest FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, tracked.submissionId]))
        .toEqual([{ digest: digestOpaqueToken(locator) }])
      const stored = await pool.query("SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND response ->> 'submissionId' = $2", [tenantId, tracked.submissionId])
      expect(stored[0]?.response).toMatchObject({ tracked: true })
      expect(JSON.stringify(stored)).not.toContain(token)
      const track = () => app.fetch(new Request(new URL('/api/public/v1/tracking/' + token, publicUrl)))
      const opened = await track()
      expect(opened.status).toBe(200)
      expect((await app.fetch(new Request(new URL('/api/public/v1/tracking/' + locator, publicUrl)))).status).toBe(200)
      expect(opened.headers.get('cache-control')).toBe('no-store')
      expect(await opened.json()).toEqual({ number: 2, status: expect.objectContaining({ en: 'New' }), submittedAt: expect.any(String) })
      const at = '2026-03-16T12:15:00Z'
      const state = { history: [
        { stepId: 'st_public', at, actor: { id: 'secret-user' }, outcome: 'done', data: { privateNote: 'Do not publish' } },
        { stepId: 'st_private', at, actor: { id: 'secret-user' }, outcome: 'done' },
      ], tokens: [{ stepId: 'st_waiting', enteredAt: '2026-03-16T13:15:00Z', status: 'waiting' }] }
      await pool.query(`INSERT INTO core.workflow_runs (id, tenant_id, workflow_id, workflow_version, submission_id, trigger_key, status, state)
        VALUES ($1,$2,$3,1,$4,'tracking-fixture','waiting',$5::jsonb)`, [newId('wfr'), tenantId, id, tracked.submissionId, state])
      const timeline: unknown = await (await track()).json()
      expect(timeline).toMatchObject({ steps: [
        { name: { en: 'Public review' }, at, status: 'completed' },
        { name: { en: 'Public wait' }, at: '2026-03-16T13:15:00Z', status: 'waiting' },
      ] })
      expect(JSON.stringify(timeline)).not.toMatch(/secret-user|Internal decision|privateNote/u)
      await pool.query("UPDATE core.submissions SET status = 'in_review' WHERE tenant_id = $1 AND id = $2", [tenantId, tracked.submissionId])
      expect(await (await track()).json()).toMatchObject({ status: { en: 'In review' } })
      await pool.query("UPDATE core.workflows SET status = 'archived' WHERE tenant_id = $1 AND id = $2", [tenantId, id])
      expect((await track()).status).toBe(404)
      await pool.query("UPDATE core.workflows SET status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, id])
      await pool.query('UPDATE core.submissions SET anonymized_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, tracked.submissionId])
      expect((await track()).status).toBe(404)
    } finally { await kernel.stop() }
  })
})

runInPostgres('uses an immutable organization function during live submission and confirmation', async () => {
  await withTestDatabase(async ({ pool }) => {
    const { send, kernel, tenantId, formId, first } = await fixture(pool, 1, null)
    try {
      const script = newId('tsc')
      const sources = ['export default ([name]) => "Old " + name', 'export default ([name]) => "New " + name',
        'export default () => { throw new Error("private fixture") }']
      const hashes = sources.map(source => createHash('sha256').update(source).digest('hex'))
      await pool.query(`
        INSERT INTO core.tenant_scripts (id,tenant_id,kind,name,created_by)
        SELECT $1, tenant_id, 'function', 'greeting', created_by FROM core.forms WHERE tenant_id = $2 AND id = $3
      `, [script, tenantId, formId])
      for (const [index, source] of sources.entries()) {
        await pool.query(`
          INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
          SELECT tenant_id, id, $3, $4, $5, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
        `, [tenantId, script, index + 1, source, hashes[index] ?? expect.unreachable('Expected a source hash')])
      }
      await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, script])
      const lock = (sourceHash: string, version = 1) => ({ 'tenant.greeting': { id: script, version, sourceHash } })
      await pool.query(`
        UPDATE core.form_versions SET script_lock = $3::jsonb,
          schema = jsonb_set(schema, '{submit,confirmation,body,en}', to_jsonb($4::text))
        WHERE tenant_id = $1 AND id = $2
      `, [tenantId, first.form.versionId, lock(hashes[0] ?? expect.unreachable('Expected the original source hash')), 'Thanks {{ tenant.greeting(answer_0) }}'])
      const accepted = await send(requestBody({ answer_0: 'Ada' }, []), 'script-pinned-receipt')
      expect(accepted.status, await accepted.clone().text()).toBe(200)
      expect(await accepted.json()).toMatchObject({ confirmation: { kind: 'message', body: 'Thanks Old Ada' } })
      await pool.query('UPDATE core.form_versions SET script_lock = $3::jsonb WHERE tenant_id = $1 AND id = $2',
        [tenantId, first.form.versionId, lock(hashes[2] ?? expect.unreachable('Expected the failing version hash'), 3)])
      const failing = await send(requestBody({ answer_0: 'Ada' }, []), 'script-execution-failed')
      expect(failing.status).toBe(503)
      await pool.query('UPDATE core.form_versions SET script_lock = $3::jsonb WHERE tenant_id = $1 AND id = $2',
        [tenantId, first.form.versionId, lock('0'.repeat(64))])
      const unavailable = await send(requestBody({ answer_0: 'Ada' }, []), 'script-missing-hash')
      expect(unavailable.status).toBe(503)
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toHaveLength(1)
    } finally { await kernel.stop() }
  })
})
