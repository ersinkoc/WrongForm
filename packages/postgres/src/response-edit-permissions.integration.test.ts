import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { choicePropsSchema, createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema,
  newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createAdminDraftScriptPreview, createAdminSubmissionScriptEdit, createFileAccessRoutes, createHttpApp, createLocalStorage,
  createSessionAuthenticator, createSubmissionCorrectionRoute, createSubmissionDetailRoute, createSubmissionEditContextRoute,
  createSubmissionEditOptionsRoute, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://wrongform.test'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const plugin = 'core-fields'
const candidate = 'field-fixture'
const optionsInput = { path: ['choice'], q: '', values: {} }
const correctionInput = { note: 'Please update the choice.', fieldKeys: ['choice'] }
const choice = newId('nd')
const attachment = newId('nd')
const field = { kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 } } as const
const attachmentNode = { ...field, id: attachment, key: 'attachment', type: `${plugin}/file`, label: { en: 'Attachment' } }
const text = (value: string) => Buffer.from(value, 'utf8')
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('separates draft editing, response editing and private attachment access for every default role', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-response-edit-roles-'))
  try {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool)
      const masterKey = Buffer.alloc(32, 188)
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
          VALUES ($1,'1.0.0','core','{}','installed',$2)`, [plugin, candidate])
        const select = { name: 'select', kind: 'field', version: 1, propsSchema: choicePropsSchema,
          exprType: 'string', valueSchema: () => v.string() }
        const file = { name: 'file', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'file' }
        const locations = { name: 'locations', paramsSchema: v.strictObject({}), static: true, cacheTtlSeconds: 0,
          async fetch(_params: unknown, { tenantId }: { tenantId: string }) {
            return [{ value: tenantId, label: { en: 'Organization office' } }]
          } }
        kernel.registries.fields.registerForReload(plugin, select)
        kernel.registries.fields.registerForReload(plugin, file)
        kernel.registries.dataSources.registerForReload(plugin, locations)
        const active = { ...kernel, isCurrentPlugin: (id: string, value: string | null) => id === plugin && value === candidate }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [createSubmissionDetailRoute(active), createSubmissionEditContextRoute(active), createSubmissionEditOptionsRoute(active),
            createSubmissionCorrectionRoute(active, masterKey), createAdminDraftScriptPreview(active).route,
            createAdminSubmissionScriptEdit(active).route, ...createFileAccessRoutes({ database, kernel: active, storage, masterKey, publicUrl: origin })],
        })
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('response-edit-fixture','Response edit fixture','{}')")

        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request(origin + '/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(status)
            return response
          }
        }

        async function seedOrganization(slug: string) {
          const tenantId = newId('tnt')
          const workspaceId = newId('ws')
          const formId = newId('frm')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'response-edit-fixture','active')", [tenantId, slug])
          await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
          const users = []
          for (const role of roles) {
            const userId = newId('usr')
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, role, `${role}@${slug}.example.test`])
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, role, systemRolePermissions[role]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, userId, roleId])
            users.push({ role, userId, request: await signIn(userId, tenantId) })
          }
          const owner = users.find(user => user.role === 'owner') ?? expect.unreachable('Expected the owner')
          const empty = emptySchema('en')
          const schema = { ...empty, pages: empty.pages.map(page => ({ ...page, title: { en: '{{ tenant.marker() }}' }, children: [choice, attachment] })),
            nodes: { [choice]: { ...field, id: choice, key: 'choice', type: `${plugin}/select`, label: { en: 'Choice' },
              props: { optionsSource: { kind: 'dataSource', id: `${plugin}/locations`, params: {} } } }, [attachment]: attachmentNode } }
          await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3)', [workspaceId, tenantId, slug])
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
            VALUES ($1,$2,$3,$4,'editing','draft',$5::jsonb,$6)`, [formId, tenantId, workspaceId, slug, schema, owner.userId])
          const scriptId = newId('tsc')
          const publishedSource = `export default () => '${slug} publication'`
          const draftSource = `export default () => '${slug} draft'`
          await pool.query(`INSERT INTO core.tenant_scripts (id,tenant_id,kind,name,created_by) VALUES ($1,$2,'function','marker',$3)`,
            [scriptId, tenantId, owner.userId])
          for (const [version, source] of [[1, publishedSource], [2, draftSource]] as const) {
            await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id,script_id,version,source,source_hash,created_by)
              VALUES ($1,$2,$3,$4,$5,$6)`, [tenantId, scriptId, version, source, digest(source), owner.userId])
          }
          await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, scriptId])
          const linkId = 'lnk_public_' + formId

          async function seedResponse(version: number, sensitive: boolean) {
            const publication = newId('fv')
            const session = newId('rs')
            const response = newId('sub')
            const fileId = newId('fil')
            const filename = sensitive ? 'private.txt' : 'ordinary.txt'
            const bytes = text(`${slug} ${filename}`)
            const original = sensitive ? { ...schema, nodes: { ...schema.nodes, [attachment]: { ...attachmentNode, sensitive: true } } } : schema
            const scriptLock = { 'tenant.marker': { id: scriptId, version: 1, sourceHash: digest(publishedSource) } }
            await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,script_lock,draft_rev,published_by)
              VALUES ($1,$2,$3,$4,$5::jsonb,'fixture',$6::jsonb,$7::jsonb,0,$8)`,
            [publication, tenantId, formId, version, original, { [plugin]: '1.0.0' }, scriptLock, owner.userId])
            await pool.query(`INSERT INTO core.respondent_sessions (id,tenant_id,form_id,form_version_id,link_id,token_hash,now_anchor,locale,expires_at)
              VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp(),'en',clock_timestamp() + interval '1 hour')`,
            [session, tenantId, formId, publication, linkId, digest(session)])
            const mime = 'text/plain'
            const values = { attachment: [{ fileId, name: filename, size: bytes.length, mime }] }
            await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,session_id,link_id,"values",meta,
              respondent_email,verified_email_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'{}',$9,$10)`,
            [response, tenantId, formId, publication, version, session, linkId, values, `respondent@${slug}.example.test`, digest(response)])
            const key = `t/${tenantId}/2026/01/${fileId}`
            await storage.driver.put(key, new Response(new Uint8Array(bytes)).body ?? expect.unreachable(), { size: bytes.length, mime })
            await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,respondent_session_id)
              VALUES ($1,$2,'local',$3,$4,$5,$6,$7,'clean','submission',$8,$9)`, [fileId, tenantId, key, filename, mime, bytes.length, digest(bytes), response, session])
            return { response: `/submissions/${response}`, file: `/files/${fileId}`, bytes, publication,
              scripts: `/forms/${formId}/submissions/${response}/edit-functions?version=${publication}` }
          }
          const regular = await seedResponse(1, false)
          const sensitive = await seedResponse(2, true)
          await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
            [tenantId, formId, sensitive.publication])
          return { tenantId, users, owner, regular, sensitive, draft: `/forms/${formId}/draft/preview-functions?rev=0`, draftSource, publishedSource }
        }

        const north = await seedOrganization('north-responses')
        const south = await seedOrganization('south-responses')
        for (const [current, foreign] of [[north, south], [south, north]] as const) {
          const foreignHeaders = revision(await foreign.owner.request(foreign.regular.response, 200))
          for (const { role, request } of current.users) {
            const protectedAccess = role === 'owner' || role === 'admin'
            const editsResponses = protectedAccess || role === 'reviewer'
            const editsDraft = protectedAccess || role === 'editor'
            const draft = await request(current.draft, editsDraft ? 200 : 403)
            if (editsDraft) expect(await draft.json()).toEqual({ rev: 0, scripts: [{ name: 'marker', source: current.draftSource }] })
            await request(foreign.draft, 404)
            const headers = revision(await request(current.regular.response, 200))
            const context = await request(current.regular.response + '/edit-context', editsResponses ? 200 : 403)
            const options = await request(current.regular.response + '/edit-options', editsResponses ? 200 : 403, 'POST', optionsInput, headers)
            const scripts = await request(current.regular.scripts, editsResponses ? 200 : 403)
            const correctionHeaders = { ...headers, 'Idempotency-Key': 'fixture-correction' }
            const correction = await request(current.regular.response + '/request-changes', editsResponses ? 201 : 403, 'POST', correctionInput, correctionHeaders)
            if (editsResponses) {
              expect(await context.json()).toMatchObject({ correction: { verifiedRecipient: true }, form: { versionId: current.regular.publication, version: 1 } })
              expect(await options.json()).toEqual([{ value: current.tenantId, label: { en: 'Organization office' } }])
              expect(await scripts.json()).toEqual({ versionId: current.regular.publication, scripts: [{ name: 'marker', source: current.publishedSource }] })
              expect(await correction.json()).toMatchObject({ id: expect.any(String), expiresAt: expect.any(String) })
            }
            const foreignEditStatus = editsResponses ? 404 : 403
            await request(foreign.regular.response + '/edit-context', foreignEditStatus)
            await request(foreign.regular.response + '/edit-options', foreignEditStatus, 'POST', optionsInput, foreignHeaders)
            await request(foreign.regular.scripts, 404)
            await request(foreign.regular.response + '/request-changes', foreignEditStatus,
              'POST', correctionInput, { ...foreignHeaders, 'Idempotency-Key': 'foreign-correction' })
            await request(current.sensitive.response + '/edit-context', protectedAccess ? 200 : 403)
            await request(current.sensitive.scripts, protectedAccess ? 200 : 403)
            for (const asset of [current.regular, current.sensitive, foreign.regular, foreign.sensitive]) {
              const accessible = asset === current.regular || (asset === current.sensitive && protectedAccess)
              const status = accessible ? 200 : 404
              const link = await request(asset.file + '/url', status)
              const head = await request(asset.file + '/download', status, 'HEAD')
              const downloaded = await request(asset.file + '/download', status)
              if (accessible) {
                expect(await link.json()).toMatchObject({ url: expect.any(String), expiresAt: expect.any(String) })
                expect(head.body).toBeNull()
                expect(head.headers.get('content-length')).toBe(String(asset.bytes.length))
                expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(asset.bytes)
              }
            }
          }
        }
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 40_000)
