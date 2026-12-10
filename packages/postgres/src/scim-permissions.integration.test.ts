import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, issueScimCredential, newId, revokeScimCredential,
  runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createScimDiscoveryRoutes, createScimGroupRoutes, createScimUserRoutes, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase, installAuthPlugins, scimInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const publicUrl = 'https://wrongform.test'
const path = '/api/v1/plugins/auth-scim/v2'
const base = publicUrl + path
const userSchema = 'urn:ietf:params:scim:schemas:core:2.0:User'
const groupSchema = 'urn:ietf:params:scim:schemas:core:2.0:Group'
const patchSchema = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'
const errorSchema = 'urn:ietf:params:scim:api:messages:2.0:Error'
const idSchema = v.object({ id: v.string() })
const discovery = ['/ServiceProviderConfig', '/ResourceTypes', '/ResourceTypes/User', '/Schemas', '/Schemas/' + userSchema]

function displayNamePatch(displayName: string) {
  return { schemas: [patchSchema], Operations: [{ op: 'replace', path: 'displayName', value: displayName }] }
}

type DirectoryRequest = { path: string; method?: string; body?: object }

function recordRequests(collection: string, id: string, body: object) {
  const resource = `${collection}/${id}`
  return {
    list: { path: collection },
    create: { path: collection, method: 'POST', body },
    read: { path: resource },
    replace: { path: resource, method: 'PUT', body: { ...body, displayName: 'Replaced name' } },
    patch: { path: resource, method: 'PATCH', body: displayNamePatch('Updated name') },
    close: { path: resource, method: 'DELETE' },
  }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('separates SCIM directory credentials from organization roles and foreign records', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-scim-boundaries-'))
  try {
    await installAuthPlugins(directory, [scimInstallation])
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool)
      const masterKey = Buffer.alloc(32, 194)
      const kernel = await createWrongformKernel({ directory, database, plugins: [scimInstallation],
        corePackages: new Map([[scimInstallation.id, scimInstallation.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        expect(kernel.plugins.status(scimInstallation.id)?.state).toBe('ready')
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, publicUrl, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [...createScimDiscoveryRoutes({ publicUrl, database, kernel }), ...createScimUserRoutes({ publicUrl, database, kernel }),
            ...createScimGroupRoutes({ publicUrl, database, kernel })],
        })
        async function send({ path, method = 'GET', body }: DirectoryRequest, status: number, headers: Record<string, string> = {}) {
          const requestHeaders = new Headers(headers)
          if (body) requestHeaders.set('Content-Type', 'application/scim+json')
          const response = await app.fetch(new Request(base + path, { method, headers: requestHeaders,
            ...(body && { body: JSON.stringify(body) }),
          }))
          expect(response.status, method + ' ' + path).toBe(status)
          expect(response.headers.get('cache-control')).toBe('no-store')
          if (status !== 204) expect(response.headers.get('content-type')).toBe('application/scim+json')
          if (status === 401) {
            expect(response.headers.get('www-authenticate')).toMatch(/^Bearer/u)
            expect(await response.json()).toMatchObject({ schemas: [errorSchema], status: '401' })
          }
          return response
        }
        async function organization(slug: string) {
          const tenantId = newId('tnt')
          const domain = `${slug}.example.test`
          await pool.query('INSERT INTO core.plans (id,name,limits) VALUES ($1,$1,$2)', [slug, {}])
          await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,$2,'active')`, [tenantId, slug])
          await pool.query(`INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
            VALUES ($1,$2,$3,$4,statement_timestamp())`, [newId('dom'), tenantId, domain, 'b'.repeat(64)])
          const members = []
          for (const role of roles) {
            const id = newId('usr')
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, role, `${role}@${domain}`])
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, role, systemRolePermissions[role]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, id, roleId])
            const session = await sessions.issue(id, { mfaSatisfied: true })
            await sessions.switchTenant(session, tenantId)
            members.push({ role, id, headers: { cookie: sessionCookies(session).map(value => value.split(';', 1)[0]).join('; '),
              'X-WF-CSRF': session.csrfToken } })
          }
          const owner = members.find(member => member.role === 'owner') ?? expect.unreachable('Expected an organization owner')
          const credential = await database.withTenant(tenantId, tx => issueScimCredential(tx, {
            tenantId, actorId: owner.id, expiresAt: null, name: 'Directory',
          }))
          const request = (entry: DirectoryRequest, status: number) => send(entry, status, { authorization: `Bearer ${credential.token}` })
          const user = { schemas: [userSchema], userName: `provisioned@${domain}`, displayName: `${slug} user`, externalId: 'directory-user' }
          const { id: userId } = idSchema.parse(await (await request({ path: '/Users', method: 'POST', body: user }, 201)).json())
          const group = { schemas: [groupSchema], displayName: 'Directory group', externalId: 'directory-group', members: [{ value: userId }] }
          const { id: groupId } = idSchema.parse(await (await request({ path: '/Groups', method: 'POST', body: group }, 201)).json())
          return { tenantId, owner, credential, members, request, user, group, userId,
            users: recordRequests('/Users', userId, user), groups: recordRequests('/Groups', groupId, group) }
        }

        const north = await organization('north-directory')
        const south = await organization('south-directory')
        const endpoints = [...discovery.map(path => ({ path })), ...Object.values(north.users), ...Object.values(north.groups)]
        for (const entry of endpoints) {
          await send(entry, 401)
          for (const { headers } of [...north.members, ...south.members]) await send(entry, 401, headers)
        }
        for (const [current, foreign] of [[north, south], [south, north]] as const) {
          for (const path of discovery) await current.request({ path }, 200)
          for (const records of [foreign.users, foreign.groups]) {
            for (const entry of [records.read, records.replace, records.patch, records.close]) {
              const denied = await current.request(entry, 404)
              expect(await denied.json()).toMatchObject({ schemas: [errorSchema], status: '404' })
            }
          }
          const deniedUser = await current.request({ ...current.users.create,
            body: { ...foreign.user, externalId: 'foreign-user' } }, 403)
          expect(await deniedUser.json()).toMatchObject({ status: '403' })
          const deniedGroup = await current.request({ ...current.groups.create,
            body: { ...current.group, externalId: 'foreign-group', displayName: 'Foreign membership', members: [{ value: foreign.userId }] } }, 400)
          expect(await deniedGroup.json()).toMatchObject({ scimType: 'invalidValue' })
        }
        for (const current of [north, south]) {
          for (const [records, expected] of [[current.users, current.user], [current.groups, current.group]] as const) {
            const record = await current.request(records.read, 200)
            const item: unknown = await record.json()
            expect(item).toMatchObject(expected)
            expect(await (await current.request(records.list, 200)).json()).toMatchObject({ Resources: [item], totalResults: 1 })
            expect(await (await current.request(records.replace, 200)).json()).toMatchObject({ displayName: 'Replaced name' })
            expect(await (await current.request(records.patch, 200)).json()).toMatchObject({ displayName: 'Updated name' })
          }
          await current.request(current.groups.close, 204)
          await current.request(current.users.close, 204)
        }
        const { tenantId, owner, credential } = north
        expect(await database.withTenant(tenantId, tx => revokeScimCredential(tx, { tenantId, actorId: owner.id }, credential.id))).toBe(true)
        await north.request({ path: '/ServiceProviderConfig' }, 401)
        await north.request(north.users.list, 401)
        await south.request({ path: '/ServiceProviderConfig' }, 200)
        expect(await (await south.request(south.users.list, 200)).json()).toMatchObject({ totalResults: 0, Resources: [] })
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
})
