import { randomBytes } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations, SecretKeyRing, systemRolePermissions } from '@wrongform/kernel'
import { createGoogleSheetsRoutes, createHttpApp, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://sheets-fixture.example.test'
const path = '/api/v1/tenant/google-sheets'
const spreadsheetId = 'fixture-sheet'
const scope = 'https://www.googleapis.com/auth/drive.file'

async function consentProof(response: Response, code: string) {
  expect(response.status).toBe(200)
  const { authorizationUrl } = v.object({ authorizationUrl: v.string() }).parse(await response.json())
  const state = new URL(authorizationUrl).searchParams.get('state') ?? expect.unreachable('Expected OAuth state')
  const proof = response.headers.get('set-cookie')?.split(';')[0] ?? expect.unreachable('Expected consent cookie')
  expect(proof).toMatch(/^__Host-wf_sheets_connect=/u)
  return { callback: '/oauth/callback?' + new URLSearchParams({ code, state }), proof }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('binds Google Sheets consent to its manager and browser, then rotates the encrypted grant',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = randomBytes(32)
      const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
      await pool.query("UPDATE core.roles SET permissions = permissions || ARRAY['tenant:manage','submissions:read','submissions:export'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, secretKeys, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant secret store')
        const authorization = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
        let exchanges = 0
        let pauseInspection: (() => Promise<void>) | undefined
        const settings = { kernel, secrets, secretKeys, publicOrigin: origin }
        const routes = createGoogleSheetsRoutes({ ...settings, credentials: {
          clientId: 'fixture-client', clientSecret: 'fixture-client-secret', net: {
            async fetch(input, init) {
              const url = new URL(String(input))
              if (url.hostname === 'oauth2.googleapis.com') {
                const body = new URLSearchParams(String(init?.body))
                const initial = body.get('grant_type') === 'authorization_code'
                if (initial) {
                  exchanges++
                  expect(body.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/u)
                } else expect(body.get('refresh_token')).toMatch(/^fixture-(original|rotated)-refresh$/u)
                return Response.json({ access_token: 'fixture-access', token_type: 'Bearer', expires_in: 3600, scope,
                  refresh_token: initial ? 'fixture-original-refresh' : 'fixture-rotated-refresh' })
              }
              if (url.pathname === '/v4/spreadsheets/unavailable-sheet') return new Response(null, { status: 403 })
              expect(url.origin + url.pathname).toBe('https://sheets.googleapis.com/v4/spreadsheets/' + spreadsheetId)
              expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-access')
              await pauseInspection?.()
              return Response.json({ spreadsheetId, properties: { title: 'Fixture' },
                sheets: [{ properties: { sheetId: 1, title: 'Responses', sheetType: 'GRID', gridProperties: { rowCount: 20, columnCount: 5 } } },
                  { properties: { sheetId: 2, title: 'Small tab', sheetType: 'GRID', gridProperties: { rowCount: 20, columnCount: 2 } } }] })
            },
          } } })
        const sessions = createIdentitySessions(database, { masterKey })
        const [{ user_id: userId } = {}] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1', [tenantId])
        if (typeof userId !== 'string') expect.unreachable('Expected the organization manager')
        const otherSession = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(otherSession, tenantId)
        const otherTenant = newId('tnt')
        const otherRole = newId('rol')
        await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-test', 'Other', 'active', 'realtime-test')", [otherTenant])
        await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'manager', 'Manager', ARRAY['tenant:manage'])", [otherRole, otherTenant])
        await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')", [newId('mem'), otherTenant, userId, otherRole])
        const withRoutes = (testRoutes: typeof routes) => createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ ...authorization, sessions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }), routes: testRoutes,
        })
        const app = withRoutes(routes)
        const disabled = withRoutes(createGoogleSheetsRoutes(settings))
        expect((await disabled.fetch(new Request(origin + path, { headers: { Cookie: cookie } }))).status).toBe(404)
        const request = (suffix: string, browserCookie = cookie, init?: RequestInit) =>
          app.fetch(new Request(origin + path + suffix, { ...init, headers: { Cookie: browserCookie, ...init?.headers } }))

        const begin = async (target = spreadsheetId) => {
          const started = await request('/authorize', cookie, { method: 'POST',
            headers: { 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ spreadsheetId: target }) })
          const { callback, proof } = await consentProof(started, 'fixture-code')
          return { callback, browser: cookie + '; ' + proof, proof }
        }
        expect((await request('', '')).status).toBe(401)
        expect((await request('/authorize', cookie, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ spreadsheetId }) })).status).toBe(403)
        const expired = await begin()
        await pool.query("UPDATE core.google_sheets_oauth_states SET expires_at = statement_timestamp() - interval '1 minute' WHERE tenant_id = $1", [tenantId])
        expect((await request(expired.callback, expired.browser)).status).toBe(422)

        const superseded = await begin()
        const current = await begin()
        expect((await request(superseded.callback, superseded.browser)).status).toBe(422)
        expect((await request(current.callback)).status).toBe(422)
        const otherCookie = sessionCookies(otherSession).map(value => value.split(';', 1)[0]).join('; ') + '; ' + current.proof
        expect((await request(current.callback, otherCookie)).status).toBe(422)
        const token = cookie.split(';', 1)[0]?.split('=')[1] ?? expect.unreachable('Expected a manager session cookie')
        const manager = { token, csrfToken }
        await sessions.switchTenant(manager, otherTenant)
        expect((await request(current.callback, current.browser)).status).toBe(422)
        expect(await (await request('')).json()).toEqual({ connected: false, spreadsheetId: null })
        await sessions.switchTenant(manager, tenantId)
        expect((await request(current.callback, current.browser, { method: 'HEAD' })).status).toBe(405)
        const navigationHeaders = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'cross-site' }
        const placeholder = '/oauth/callback?' + new URLSearchParams({ state: randomBytes(32).toString('base64url'), code: 'fixture-placeholder' })
        const otherContexts: readonly Record<string, string>[] = [
          { ...navigationHeaders, 'Sec-Fetch-Dest': 'iframe' },
          { ...navigationHeaders, 'Sec-Fetch-Mode': 'cors' },
          { 'Sec-Fetch-Site': 'same-site' },
        ]
        for (const headers of otherContexts) {
          const refused = await request(placeholder, cookie, { headers })
          expect(refused.status).toBe(403)
          expect(await refused.json()).toMatchObject({ code: 'auth.forbidden' })
          expect(refused.headers.getSetCookie()).toEqual([])
        }
        expect(await pool.query('SELECT consumed_at FROM core.google_sheets_oauth_states WHERE tenant_id = $1', [tenantId]))
          .toEqual([{ consumed_at: null }])
        expect(exchanges).toBe(0)
        const complete = () => request(current.callback, current.browser, { headers: navigationHeaders })
        const responses = await Promise.all([complete(), complete()])
        expect(responses.map(response => response.status).sort()).toEqual([303, 422])
        expect(exchanges).toBe(1)
        const redirect = responses.find(response => response.status === 303)
        expect(redirect?.headers.get('location')).toBe('/admin/settings/plugins')
        expect(await redirect?.text()).toBe('')
        expect(await (await request('')).json()).toEqual({ connected: true, spreadsheetId })
        expect(await (await request('/tabs')).json()).toEqual({ spreadsheetId, title: 'Fixture',
          tabs: [{ sheetId: 1, title: 'Responses', rowCount: 20, columnCount: 5 }, { sheetId: 2, title: 'Small tab', rowCount: 20, columnCount: 2 }] })

        const address = { tenantId, owner: 'sheets-google', name: 'connection' }
        expect(await secrets.get(address)).toContain('fixture-rotated-refresh')
        const encrypted = await pool.query(`
          SELECT position(convert_to('fixture-rotated-refresh', 'UTF8') IN ciphertext) = 0 AS encrypted
          FROM core.secrets WHERE tenant_id = $1 AND owner = 'sheets-google'
        `, [tenantId])
        expect(encrypted).toEqual([{ encrypted: true }])

        const cancelled = await begin()
        const denied = cancelled.callback.replace('code=fixture-code', 'error=access_denied')
        const denial = await request(denied, cancelled.browser)
        expect(denial.status).toBe(303)
        expect(denial.headers.get('location')).toBe('/admin/settings/plugins?sheets=cancelled')
        expect((await request(cancelled.callback, cancelled.browser)).status).toBe(422)
        expect(await (await request('')).json()).toEqual({ connected: true, spreadsheetId })

        const replacement = await begin('unavailable-sheet')
        const inaccessible = await request(replacement.callback, replacement.browser)
        expect(inaccessible.status).toBe(303)
        expect(inaccessible.headers.get('location')).toBe('/admin/settings/plugins?sheets=unavailable')
        expect(await (await request('')).json()).toEqual({ connected: true, spreadsheetId })
        expect(await secrets.get(address)).toContain('fixture-rotated-refresh')

        const mappingPath = `/api/v1/forms/${formId}/google-sheets`
        const mappingRequest = (init?: RequestInit) => app.fetch(new Request(origin + mappingPath, {
          ...init, headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json', ...init?.headers },
        }))
        const save = (etag: string, input: object) => mappingRequest({ method: 'PUT', headers: { 'If-Match': etag }, body: JSON.stringify(input) })
        const draftMapping = await mappingRequest()
        expect(draftMapping.status).toBe(200)
        expect(await draftMapping.json()).toMatchObject({ publicationId: null, fields: [], mapping: null, active: false })
        const pageId = newId('pg')
        const fieldId = newId('nd')
        const secondFieldId = newId('nd')
        const sensitiveId = newId('nd')
        const publish = async (version: number) => {
          const publicationId = newId('fv')
          const field = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } }
          const publication = { ...emptySchema('en'), pages: [{ id: pageId, children: [fieldId, secondFieldId, sensitiveId] }],
            nodes: {
              [fieldId]: { ...field, id: fieldId, key: 'name', label: { en: 'Name' } },
              [secondFieldId]: { ...field, id: secondFieldId, key: 'department', label: { en: 'Department' } },
              [sensitiveId]: { ...field, id: sensitiveId, key: 'private', sensitive: true },
            } }
          await pool.query(`
            INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
            VALUES ($1, $2, $3, $4, $5, 'fixture', '{}', 0, $6)
          `, [publicationId, tenantId, formId, version, publication, userId])
          await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, publicationId])
          return publicationId
        }
        const publicationId = await publish(1)
        const opened = await mappingRequest()
        expect(await opened.json()).toMatchObject({ publicationId, spreadsheetId, active: false, fields: [
          { id: fieldId, label: { en: 'Name' } }, { id: secondFieldId, label: { en: 'Department' } },
        ] })
        const etag = opened.headers.get('etag') ?? expect.unreachable('Expected the mapping ETag')
        const mapping = { enabled: true, sheetId: 1, fieldIds: [secondFieldId, fieldId] }
        expect((await save(etag, { ...mapping, fieldIds: [sensitiveId] })).status).toBe(422)
        expect((await save(etag, { ...mapping, fieldIds: [fieldId, fieldId] })).status).toBe(422)
        expect((await save(etag, { ...mapping, sheetId: 99 })).status).toBe(422)
        expect((await save(etag, { ...mapping, sheetId: 2 })).status).toBe(422)
        const enabled = await save(etag, mapping)
        expect(enabled.status).toBe(200)
        expect(await enabled.json()).toMatchObject({ active: true, mapping: { ...mapping, publicationId, spreadsheetId } })
        const rechecked = await save(enabled.headers.get('etag') ?? '', mapping)
        expect(rechecked.status).toBe(200)
        expect(rechecked.headers.get('etag')).toBe(enabled.headers.get('etag'))
        expect((await save(etag, { enabled: false })).status).toBe(409)

        await sessions.switchTenant(manager, otherTenant)
        expect((await mappingRequest()).status).toBe(404)
        await sessions.switchTenant(manager, tenantId)
        const checkpoint = new EventEmitter()
        const inspection = once(checkpoint, 'inspection')
        const released = once(checkpoint, 'released')
        pauseInspection = async () => {
          checkpoint.emit('inspection')
          await released
        }
        const updateInFlight = save(enabled.headers.get('etag') ?? '', { ...mapping, fieldIds: [fieldId] })
        const nextPublication = await Promise.race([
          inspection.then(() => publish(2)).finally(() => { checkpoint.emit('released') }),
          updateInFlight.then(async response => {
            throw new Error('Expected Google verification before saving, received ' + response.status)
          }),
        ])
        expect((await updateInFlight).status).toBe(409)
        pauseInspection = undefined
        const stale = await mappingRequest()
        expect(await stale.json()).toMatchObject({ publicationId: nextPublication, active: false, mapping: { publicationId } })
        const paused = await save(stale.headers.get('etag') ?? '', { enabled: false })
        expect(await paused.json()).toMatchObject({ active: false, mapping: { enabled: false, fieldIds: mapping.fieldIds } })

        await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'submissions:export') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await mappingRequest()).status).toBe(403)

        const revoked = await begin()
        await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await request(revoked.callback, revoked.browser)).status).toBe(403)
        expect((await request('')).status).toBe(403)
        expect((await request('/tabs')).status).toBe(403)
        expect(exchanges).toBe(2)
      } finally { await kernel.stop() }
    })
  })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces Google Sheets permissions for every default role in two organizations',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = randomBytes(32)
      const database = identityDatabase(pool, ['jobs', 'outbox', 'migrations', 'plugins', 'tenancy'])
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, secretKeys, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant secret store')
        const authorization = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
        const sessions = createIdentitySessions(database, { masterKey })
        const files = ['north-sheets', 'south-sheets']
        const exchanged: string[] = []
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ ...authorization, sessions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: createGoogleSheetsRoutes({ kernel, secrets, secretKeys, publicOrigin: origin, credentials: {
            clientId: 'fixture-client', clientSecret: 'fixture-client-secret', net: {
              async fetch(input, init) {
                const url = new URL(String(input))
                if (url.hostname === 'oauth2.googleapis.com') {
                  const body = new URLSearchParams(String(init?.body))
                  const code = body.get('code')
                  const file = files.find(id => code === 'code-' + id || body.get('refresh_token') === 'refresh-' + id)
                    ?? expect.unreachable('Expected the grant for a fixture spreadsheet')
                  if (code) exchanged.push(file)
                  return Response.json({ access_token: 'access-' + file, token_type: 'Bearer', expires_in: 3600,
                    refresh_token: 'refresh-' + file, scope })
                }
                const file = files.find(id => url.origin + url.pathname === `https://sheets.googleapis.com/v4/spreadsheets/${id}`)
                  ?? expect.unreachable('Expected a spreadsheet metadata request')
                expect(new Headers(init?.headers).get('authorization')).toBe('Bearer access-' + file)
                return Response.json({ spreadsheetId: file, properties: { title: file },
                  sheets: [{ properties: { sheetId: 1, title: 'Responses', sheetType: 'GRID', gridProperties: { rowCount: 20, columnCount: 5 } } }] })
              },
            },
          } }),
        })
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('sheets-role-fixture','Sheets role fixture','{}')")

        async function seedOrganization(file: string) {
          const tenantId = newId('tnt')
          const workspaceId = newId('ws')
          const formId = newId('frm')
          const fieldId = newId('nd')
          const publicationId = newId('fv')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'sheets-role-fixture','active')", [tenantId, file])
          await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3)', [workspaceId, tenantId, file])
          const members = []
          for (const [role, permissions] of Object.entries(systemRolePermissions)) {
            const userId = newId('usr')
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, role, `${role}@${file}.example.test`])
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, role, permissions])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, userId, roleId])
            const session = await sessions.issue(userId, { mfaSatisfied: false })
            await sessions.switchTenant(session, tenantId)
            const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
            members.push({ role, userId, request: async (route: string, status: number, init?: RequestInit, proof?: string) => {
              const headers = new Headers(init?.headers)
              headers.set('Cookie', proof ? `${cookie}; ${proof}` : cookie)
              headers.set('X-WF-CSRF', session.csrfToken)
              const response = await app.fetch(new Request(origin + route, { ...init, headers }))
              expect(response.status, `${file} ${role} ${init?.method ?? 'GET'} ${route.split('?')[0]}`).toBe(status)
              return response
            } })
          }
          const owner = members.find(member => member.role === 'owner') ?? expect.unreachable('Expected the default owner')
          const schema = { ...emptySchema('en'), pages: [{ id: newId('pg'), children: [fieldId] }], nodes: {
            [fieldId]: { id: fieldId, key: 'name', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } },
          } }
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
            VALUES ($1,$2,$3,$4,'sheet-form','draft',$5::jsonb,$6)`, [formId, tenantId, workspaceId, file, schema, owner.userId])
          await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
            VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,$5)`, [publicationId, tenantId, formId, schema, owner.userId])
          await pool.query("UPDATE core.forms SET current_version_id=$3,status='published' WHERE tenant_id=$1 AND id=$2",
            [tenantId, formId, publicationId])
          return { file, formId, fieldId, publicationId, owner, members, mappingPath: `/api/v1/forms/${formId}/google-sheets` }
        }

        const north = await seedOrganization('north-sheets')
        const south = await seedOrganization('south-sheets')
        const json = (method: string, body: object, headers?: Record<string, string>) => ({
          method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
        })
        for (const [current, other] of [[north, south], [south, north]] as const) {
          const authorize = json('POST', { spreadsheetId: current.file })
          const { callback, proof } = await consentProof(await current.owner.request(path + '/authorize', 200, authorize), 'code-' + current.file)
          const callbackPath = path + callback
          const initial = await current.owner.request(current.mappingPath, 200)
          const revision = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected a mapping ETag')
          const mapping = { enabled: true, sheetId: 1, fieldIds: [current.fieldId] }
          const deniedSave = json('PUT', mapping, { 'If-Match': revision(initial) })
          for (const route of [path, path + '/tabs', current.mappingPath, callbackPath]) {
            expect((await app.fetch(new Request(origin + route))).status).toBe(401)
          }
          for (const member of current.members.filter(member => member.role !== 'owner')) {
            await member.request(path, 403)
            await member.request(path + '/authorize', 403, authorize)
            await member.request(callbackPath, 403, undefined, proof)
            await member.request(path + '/tabs', 403)
            await member.request(current.mappingPath, 403)
            await member.request(current.mappingPath, 403, deniedSave)
          }
          await current.owner.request(other.mappingPath, 404)
          await current.owner.request(other.mappingPath, 404, deniedSave)
          await other.owner.request(callbackPath, 422, undefined, proof)
          expect(exchanged).not.toContain(current.file)

          const linked = await current.owner.request(callbackPath, 303, undefined, proof)
          expect(linked.headers.get('location')).toBe('/admin/settings/plugins')
          expect(await (await current.owner.request(path, 200)).json()).toEqual({ connected: true, spreadsheetId: current.file })
          expect(await (await current.owner.request(path + '/tabs', 200)).json()).toMatchObject({ spreadsheetId: current.file,
            tabs: [{ sheetId: 1, title: 'Responses' }] })
          const loaded = await current.owner.request(current.mappingPath, 200)
          expect(await loaded.json()).toMatchObject({ publicationId: current.publicationId, spreadsheetId: current.file, mapping: null })
          const saved = await current.owner.request(current.mappingPath, 200, json('PUT', mapping, { 'If-Match': revision(loaded) }))
          expect(await saved.json()).toMatchObject({ active: true, mapping: { ...mapping, spreadsheetId: current.file } })
        }
        expect(exchanged).toEqual(files)
      } finally { await kernel.stop() }
    })
  })
