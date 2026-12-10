import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createTenantInvitationRoutes, createTenantMemberRoutes,
  createTenantMemberSessionRoutes, createTenantRoleRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const roleKeys = ['admin', 'editor', 'reviewer', 'viewer', 'owner'] as const
const identity = v.object({ id: v.string() })
const page = v.object({ items: v.array(identity) })

function revision(response: Response) {
  return response.headers.get('etag') ?? expect.unreachable('Expected the current revision')
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces member, role and session administration for every default role in both organizations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('member-fixture', 'Member fixture', '{}')")
    const database = identityDatabase(pool, ['outbox'])
    const masterKey = Buffer.alloc(32, 174)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const users = await Promise.all(roleKeys.map(async key => {
      const id = newId('usr')
      await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, key + '@example.test'])
      return { id, key }
    }))
    const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')
    const subject = newId('usr')
    await pool.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Session member','member@example.test')", [subject])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [
          ...createTenantMemberRoutes({ kernel }), ...createTenantRoleRoutes({ kernel }),
          ...createTenantInvitationRoutes({ kernel, secretKeys }), ...createTenantMemberSessionRoutes({ database, kernel }),
        ],
      })
      async function signIn(userId: string, tenantId: string) {
        const session = await sessions.issue(userId, { mfaSatisfied: false, method: 'password' })
        await sessions.switchTenant(session, tenantId)
        const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        async function request(path: string, status: number, method = 'GET', body?: object, extra?: Record<string, string>) {
          const response = await app.fetch(new Request('https://wrongform.test/api/v1' + path, { method,
            headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...extra },
            ...(body && { body: JSON.stringify(body) }),
          }))
          expect(response.status, method + ' ' + path).toBe(status)
          return response
        }
        return { session, request }
      }
      async function seedOrganization(slug: string) {
        const tenantId = newId('tnt')
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'member-fixture','active')", [tenantId, slug])
        const roles = new Map<string, string>()
        for (const { id, key } of users) {
          const roleId = newId('rol')
          roles.set(key, roleId)
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, tenantId, key, systemRolePermissions[key]])
          await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
            [newId('mem'), tenantId, id, roleId])
        }
        const viewerRole = roles.get('viewer') ?? expect.unreachable()
        const ownerRole = roles.get('owner') ?? expect.unreachable()
        const memberId = newId('mem')
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
          [memberId, tenantId, subject, viewerRole])
        const { request } = await signIn(owner.id, tenantId)
        const single = await signIn(subject, tenantId)
        const remaining = await signIn(subject, tenantId)
        const member = `/members/${memberId}`
        const role = `/roles/${viewerRole}`
        return { tenantId, slug, viewerRole, ownerRole, memberId, member, role, single, remaining, request,
          memberTag: revision(await request(member, 200)), roleTag: revision(await request(role, 200)) }
      }
      const north = await seedOrganization('north-members')
      const south = await seedOrganization('south-members')
      for (const user of users) {
        const isOwner = user.key === 'owner'
        const manages = isOwner || user.key === 'admin'
        const local = manages ? 200 : 403
        const foreign = manages ? 404 : 403
        for (const [current, other] of [[north, south], [south, north]] as const) {
          const { request } = isOwner ? current : await signIn(user.id, current.tenantId)
          const members = await request('/members', local)
          const roles = await request('/roles', local)
          const subjectRecord = await request(current.member, local)
          await request(current.role, local)
          const delegate = { roleId: current.viewerRole }
          const rename = { name: 'Updated fixture role' }
          await request(other.member, foreign)
          await request(other.role, foreign)
          await request(other.member, foreign, 'PATCH', delegate, { 'If-Match': other.memberTag })
          await request(other.member, foreign, 'DELETE', undefined, { 'If-Match': other.memberTag })
          await request(other.role, foreign, 'PATCH', rename, { 'If-Match': other.roleTag })
          await request(other.role, foreign, 'DELETE', undefined, { 'If-Match': other.roleTag })
          const invite = { email: `${user.key}-${current.slug}@example.test`, roleId: current.viewerRole }
          await request('/members', foreign, 'POST', { ...invite, roleId: other.viewerRole })
          const invited = await request('/members', manages ? 201 : 403, 'POST', invite, { 'Idempotency-Key': 'fixture-member' })
          const roleInput = { key: 'delegate-' + user.key, name: 'Fixture delegate', permissions: ['forms:read'] }
          const createdRole = await request('/roles', manages ? 201 : 403, 'POST', roleInput)
          if (manages) {
            const memberIds = page.parse(await members.json()).items.map(item => item.id)
            const roleIds = page.parse(await roles.json()).items.map(item => item.id)
            expect(memberIds).toContain(current.memberId)
            expect(memberIds).not.toContain(other.memberId)
            expect(roleIds).toContain(current.viewerRole)
            expect(roleIds).not.toContain(other.viewerRole)
            expect(await subjectRecord.json()).toMatchObject({ userId: subject, roleId: current.viewerRole, status: 'active' })
            if (!isOwner) {
              await request('/roles', 403, 'POST', { ...roleInput, key: 'restricted', permissions: ['tenant:manage'] })
              await request('/members', 403, 'POST', { ...invite, roleId: current.ownerRole })
            }
            const member = `/members/${identity.parse(await invited.json()).id}`
            const roleId = identity.parse(await createdRole.json()).id
            const role = `/roles/${roleId}`
            const storedRole = await request(role, 200)
            const changedRole = await request(role, 200, 'PATCH', rename, { 'If-Match': revision(storedRole) })
            expect(await changedRole.json()).toMatchObject({ ...roleInput, ...rename, isSystem: false })
            const pendingMember = await request(member, 200)
            expect(await pendingMember.json()).toMatchObject({ roleId: current.viewerRole, status: 'invited' })
            const changed = await request(member, 200, 'PATCH', { roleId }, { 'If-Match': revision(pendingMember) })
            expect(await changed.json()).toMatchObject({ roleId, status: 'invited' })
            await request(role, 409, 'DELETE', undefined, { 'If-Match': revision(changedRole) })
            await request(member, 204, 'DELETE', undefined, { 'If-Match': revision(changed) })
            await request(member, 404)
            await request(role, 204, 'DELETE', undefined, { 'If-Match': revision(changedRole) })
            await request(role, 404)
          } else {
            await request(current.member, 403, 'PATCH', delegate, { 'If-Match': current.memberTag })
            await request(current.member, 403, 'DELETE', undefined, { 'If-Match': current.memberTag })
            await request(current.role, 403, 'PATCH', rename, { 'If-Match': current.roleTag })
            await request(current.role, 403, 'DELETE', undefined, { 'If-Match': current.roleTag })
          }
          const memberSessions = current.member + '/sessions'
          const otherSessions = other.member + '/sessions'
          const listed = await request(memberSessions, isOwner ? 200 : 403)
          await request(otherSessions, isOwner ? 404 : 403)
          await request(otherSessions, isOwner ? 404 : 403, 'DELETE')
          await request(memberSessions + '/' + other.single.session.id, isOwner ? 404 : 403, 'DELETE')
          const otherSession = await sessions.verify(other.single.session.token)
          await request(memberSessions + '/' + current.single.session.id, isOwner ? 204 : 403, 'DELETE')
          if (isOwner) {
            expect(page.parse(await listed.json()).items.map(item => item.id).sort())
              .toEqual([current.single.session.id, current.remaining.session.id].sort())
            await current.single.request('/roles', 401)
            await current.remaining.request('/roles', 403)
            await request(memberSessions, 204, 'DELETE')
            await current.remaining.request('/roles', 401)
            expect((await sessions.verify(other.single.session.token))?.tenantId).toBe(otherSession?.tenantId)
          } else {
            await request(memberSessions, 403, 'DELETE')
            await request('/tenant/sessions', 403, 'DELETE')
            expect(await sessions.verify(current.single.session.token)).not.toBeNull()
          }
        }
      }
      const first = await signIn(subject, north.tenantId)
      const second = await signIn(subject, south.tenantId)
      await north.request('/tenant/sessions', 204, 'DELETE')
      await first.request('/roles', 401)
      await second.request('/roles', 403)
      await north.request('/members', 200)
      await south.request('/tenant/sessions', 204, 'DELETE')
      await second.request('/roles', 401)
      await south.request('/members', 200)
    } finally { await kernel.stop() }
  })
}, 25_000)
