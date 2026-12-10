import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import {
  createFormCommentRoutes, createFormLinkRoutes, createFormMediaRoutes, createHttpApp, createLocalStorage,
  createSessionAuthenticator, sessionCookies,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const identity = v.object({ id: v.string() })
const page = v.object({ items: v.array(identity) })
const issuedLink = v.object({ link: identity.extend({ etag: v.string() }), url: v.string() })
const issuedMedia = v.object({ file: v.object({ fileId: v.string() }) })
const png = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64'))
const uploadHeaders = { 'Content-Type': 'image/png', 'X-WF-Filename': 'fixture.png' }
const streamHeaders = { 'X-WF-Media-Transport': 'stream' }
const newLink = { kind: 'single_use' }
const bulkLinks = { recipients: [{ email: 'directory-fixture@example.test' }] }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces access link, comment and image permissions for each default form role', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-form-collaboration-'))
  try {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool)
      const masterKey = Buffer.alloc(32, 181)
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [
            ...createFormLinkRoutes(kernel, publicUrl), ...createFormCommentRoutes(kernel),
            ...createFormMediaRoutes({ kernel, storage, masterKey, publicUrl }),
          ],
        })
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('collaboration-fixture','Collaboration fixture','{}')")
        const users = await Promise.all(roles.map(async key => {
          const id = newId('usr')
          await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, key + '@example.test'])
          return { id, key }
        }))
        const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')

        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request(publicUrl + '/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: body instanceof Uint8Array ? Uint8Array.from(body) : JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(status)
            return response
          }
        }

        async function seedForm(tenantId: string, slug: string, workspaceId = newId('ws')) {
          const formId = newId('frm')
          await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING',
            [workspaceId, tenantId, slug])
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
            VALUES ($1,$2,$3,$4,$4,'draft',$5::jsonb,$6)`, [formId, tenantId, workspaceId, slug, emptySchema('en'), owner.id])
          return { path: '/forms/' + formId, workspaceId }
        }

        async function seedOrganization(slug: string) {
          const tenantId = newId('tnt')
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'collaboration-fixture','active')", [tenantId, slug])
          const form = await seedForm(tenantId, slug)
          const neighboringForm = await seedForm(tenantId, slug + '-neighbor', form.workspaceId)
          const otherWorkspaceForm = await seedForm(tenantId, slug + '-other-workspace')
          for (const { id, key } of users) {
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, key, systemRolePermissions[key]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, id, roleId])
          }
          const request = await signIn(owner.id, tenantId)
          const seedBody = slug + ' original comment'
          const comment = identity.parse(await (await request(form.path + '/comments', 201, 'POST', { body: seedBody })).json())
          const link = issuedLink.parse(await (await request(form.path + '/links', 201, 'POST', newLink)).json())
          const { file } = issuedMedia.parse(await (await request(form.path + '/media', 201, 'POST', png, uploadHeaders)).json())
          return { tenantId, form: form.path, neighboringForm: neighboringForm.path, otherWorkspaceForm: otherWorkspaceForm.path,
            request, comment, link, file, seedBody }
        }

        const north = await seedOrganization('north-collaboration')
        const south = await seedOrganization('south-collaboration')
        for (const [current, other] of [[north, south], [south, north]] as const) {
          const links = current.form + '/links'
          const comments = current.form + '/comments'
          const media = current.form + '/media'
          const filePath = '/media/' + current.file.fileId + '/url'
          for (const user of users) {
            const writes = user.key === 'owner' || user.key === 'admin' || user.key === 'editor'
            const request = user.key === 'owner' ? current.request : await signIn(user.id, current.tenantId)
            const list = await request(links, writes ? 200 : 403)
            const roots = await request(comments, 200)
            expect(await roots.json()).toMatchObject({
              items: expect.arrayContaining([expect.objectContaining({ id: current.comment.id, body: current.seedBody })]),
            })
            expect(await (await request(comments + '/counts', 200)).json()).toEqual({ total: 1, nodes: {} })
            const images = await request(media, 200)
            expect(await images.json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ fileId: current.file.fileId })]) })
            const image = await request(current.form + filePath, 200, 'GET', undefined, streamHeaders)
            expect(image.headers.get('content-type')).toBe('image/png')
            expect(new Uint8Array(await image.arrayBuffer())).toEqual(png)
            const neighbor = await request(current.neighboringForm + filePath, 200, 'GET', undefined, streamHeaders)
            expect(new Uint8Array(await neighbor.arrayBuffer())).toEqual(png)
            await request(current.otherWorkspaceForm + filePath, 404, 'GET', undefined, streamHeaders)
            await request(current.form + '/media/' + other.file.fileId + '/url', 404, 'GET', undefined, streamHeaders)
            for (const suffix of ['/links', '/comments', '/comments/counts', '/media']) await request(other.form + suffix, 404)
            await request(other.form + '/media/' + other.file.fileId + '/url', 404, 'GET', undefined, streamHeaders)
            await request(comments + '?parentId=' + other.comment.id, 404)

            const issued = await request(links, writes ? 201 : 403, 'POST', newLink)
            const bulk = await request(links + '/bulk', writes ? 201 : 403, 'POST', bulkLinks)
            const comment = await request(comments, writes ? 201 : 403, 'POST', { body: 'Review from ' + user.key })
            const uploaded = await request(media, writes ? 201 : 403, 'POST', png, uploadHeaders)
            await request(links + '/' + other.link.link.id, writes ? 404 : 403, 'PATCH', { status: 'paused' }, { 'If-Match': other.link.link.etag })
            await request(comments + '/' + other.comment.id, writes ? 404 : 403, 'PATCH', { resolved: true })
            if (!writes) {
              await request(links + '/' + current.link.link.id, 403, 'PATCH', { status: 'paused' }, { 'If-Match': current.link.link.etag })
              await request(links + '/' + current.link.link.id, 403, 'DELETE', undefined, { 'If-Match': current.link.link.etag })
              await request(comments + '/' + current.comment.id, 403, 'PATCH', { resolved: true })
              continue
            }
            const listed = await list.text()
            expect(page.parse(JSON.parse(listed)).items.map(item => item.id)).toContain(current.link.link.id)
            expect(listed).not.toContain(new URL(current.link.url).pathname)
            expect(listed).not.toContain(other.link.link.id)
            expect(await (await request(current.neighboringForm + '/links', 200)).json()).toMatchObject({ items: [{ kind: 'public' }] })
            await request(current.neighboringForm + '/links/' + current.link.link.id, 404, 'PATCH', { status: 'paused' },
              { 'If-Match': current.link.link.etag })
            await request(current.neighboringForm + '/comments/' + current.comment.id, 404, 'PATCH', { resolved: true })
            const { link, url } = issuedLink.parse(await issued.json())
            expect(url).toMatch(/^https:\/\/wrongform\.test\/l\/[A-Za-z0-9_-]{43}$/u)
            expect(await bulk.json()).toMatchObject({ items: [{ link: { kind: 'personal' }, delivery: 'not_requested' }] })
            const linkPath = links + '/' + link.id
            const paused = await request(linkPath, 200, 'PATCH', { status: 'paused' }, { 'If-Match': link.etag })
            expect(await paused.json()).toMatchObject({ status: 'paused' })
            const etag = paused.headers.get('etag') ?? expect.unreachable('Expected the link revision')
            expect(await (await request(linkPath, 200, 'DELETE', undefined, { 'If-Match': etag })).json())
              .toMatchObject({ status: 'revoked' })
            const { id } = identity.parse(await comment.json())
            await request(comments, 201, 'POST', { body: 'Follow-up', parentId: id })
            expect(await (await request(comments + '?parentId=' + id, 200)).json()).toMatchObject({ items: [{ parentId: id, body: 'Follow-up' }] })
            expect(await (await request(comments + '/' + id, 200, 'PATCH', { resolved: true })).json())
              .toMatchObject({ resolvedAt: expect.any(String) })
            const { file } = issuedMedia.parse(await uploaded.json())
            expect(file.fileId).not.toBe(current.file.fileId)
          }
        }
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 30_000)
