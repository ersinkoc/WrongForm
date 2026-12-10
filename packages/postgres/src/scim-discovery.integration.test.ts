import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, issueScimCredential, newId, revokeScimCredential, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createScimDiscoveryRoutes, createScimGroupRoutes, createScimRoleSettingsRoutes, createScimUserRoutes, createSessionAuthenticator } from '@wrongform/server'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { installAuthPlugins, scimInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('provisions users and groups through the directory token and applies managed roles and workspace grants', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const [user] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
    const actorId = typeof user?.id === 'string' ? user.id : expect.unreachable('Expected an account')
    const credential = await database.withTenant(tenantId, tx => issueScimCredential(tx, { tenantId, actorId, expiresAt: null, name: 'Directory' }))
    const otherTenant = newId('tnt')
    await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-directory','Other directory','active','realtime-test')", [otherTenant])
    const other = await database.withTenant(otherTenant, tx => issueScimCredential(tx, { tenantId: otherTenant, actorId, expiresAt: null, name: 'Other directory' }))
    await pool.query(`
      INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,'viewer','Viewer','{}',true)
    `, [newId('rol'), tenantId])
    const workspaceId = newId('ws')
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Provisioning')", [workspaceId, tenantId])
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    await pool.query(`INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'builder','Builder',ARRAY['forms:edit'])`,
      [newId('rol'), tenantId])
    await pool.query(`
      INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
      VALUES ($1,$2,'example.test',$3,statement_timestamp())
    `, [newId('dom'), tenantId, 'a'.repeat(64)])
    const directory = await mkdtemp(join(tmpdir(), 'wf-scim-discovery-'))
    try {
      await installAuthPlugins(directory, [scimInstallation])
      const kernel = await createWrongformKernel({ directory, database, plugins: [scimInstallation],
        corePackages: new Map([[scimInstallation.id, scimInstallation.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        expect(kernel.plugins.status(scimInstallation.id)?.state).toBe('ready')
        const publicUrl = 'https://forms.example.test'
        const sessions = createIdentitySessions(database, { masterKey })
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          security: { requests: kernel.requests, publicUrl, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [...createScimDiscoveryRoutes({ publicUrl, database, kernel }), ...createScimUserRoutes({ publicUrl, database, kernel }),
            ...createScimGroupRoutes({ publicUrl, database, kernel }), ...createScimRoleSettingsRoutes(kernel)],
        })
        const base = publicUrl + '/api/v1/plugins/auth-scim/v2'
        const read = (path: string, token?: string) => app.fetch(new Request(base + path, {
          headers: { cookie, ...(token && { authorization: `Bearer ${token}` }) },
        }))
        const denied = await read('/ServiceProviderConfig')
        expect(denied.status).toBe(401)
        expect(denied.headers.get('www-authenticate')).toMatch(/^Bearer/u)
        expect(await denied.json()).toMatchObject({ schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '401' })
        expect((await read('/ServiceProviderConfig', credential.token.replace('wf_scim_', 'wf_live_'))).status).toBe(401)
        const config = await read('/ServiceProviderConfig', credential.token)
        expect(config.status, await config.clone().text()).toBe(200)
        expect(config.headers.get('content-type')).toBe('application/scim+json')
        expect(config.headers.get('cache-control')).toBe('no-store')
        expect(await config.json()).toMatchObject({ authenticationSchemes: [{ type: 'oauthbearertoken' }],
          meta: { location: base + '/ServiceProviderConfig' } })
        const userUrn = 'urn:ietf:params:scim:schemas:core:2.0:User'
        const groupUrn = 'urn:ietf:params:scim:schemas:core:2.0:Group'
        const patchUrn = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'
        const discovered = await read('/ResourceTypes', credential.token)
        expect(await discovered.json()).toMatchObject({ Resources: expect.arrayContaining([
          expect.objectContaining({ id: 'User', endpoint: '/Users' }), expect.objectContaining({ id: 'Group', endpoint: '/Groups' }),
        ]), totalResults: 2 })
        expect((await read('/Schemas')).status).toBe(401)
        const schemas = await read('/Schemas', credential.token)
        expect(schemas.status).toBe(200)
        expect(await schemas.json()).toMatchObject({ Resources: expect.arrayContaining([
          expect.objectContaining({ id: userUrn, name: 'User' }),
          expect.objectContaining({ id: groupUrn, name: 'Group' }),
        ]), totalResults: 2 })
        expect(await (await read('/Schemas/' + userUrn, credential.token)).json()).toMatchObject({ id: userUrn, name: 'User' })
        expect(await (await read('/Schemas/' + groupUrn, credential.token)).json()).toMatchObject({ id: groupUrn, name: 'Group' })
        expect(await (await read('/ResourceTypes/Group', credential.token)).json()).toMatchObject({ id: 'Group', endpoint: '/Groups' })
        expect((await read('/Groups')).status).toBe(401)

        const write = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, value?: unknown) => app.fetch(new Request(base + path, {
          method, headers: { authorization: `Bearer ${credential.token}`, 'content-type': 'application/scim+json' },
          ...(value !== undefined && { body: JSON.stringify(value) }),
        }))
        const input = { schemas: [userUrn], userName: 'member@example.test', displayName: 'Member', externalId: 'external-1' }
        const created = await write('POST', '/Users', input)
        expect(created.status, await created.clone().text()).toBe(201)
        const response = v.object({ id: v.string() }).passthrough().parse(await created.json())
        const userPath = '/Users/' + response.id
        expect(created.headers.get('location')).toBe(base + userPath)
        expect(response).toMatchObject({ schemas: [userUrn], userName: input.userName, active: true,
          meta: { location: base + userPath, resourceType: 'User' } })
        const duplicate = await write('POST', '/Users', input)
        expect(duplicate.status).toBe(409)
        expect(await duplicate.json()).toMatchObject({ scimType: 'uniqueness' })
        expect((await read(userPath, other.token)).status).toBe(404)
        expect(await (await read('/Users', other.token)).json()).toMatchObject({ Resources: [], totalResults: 0 })
        const query = '/Users?' + new URLSearchParams({ filter: 'Username Eq "MEMBER@example.test"' })
        expect(await (await read(query, credential.token)).json()).toMatchObject({ Resources: [response], totalResults: 1 })
        const invalidFilter = await read('/Users?filter=' + encodeURIComponent('active eq true'), credential.token)
        expect(invalidFilter.status).toBe(400)
        expect(await invalidFilter.json()).toMatchObject({ scimType: 'invalidFilter' })
        const immutable = await write('PUT', userPath, { ...input, userName: 'different@example.test' })
        expect(immutable.status).toBe(400)
        expect(await immutable.json()).toMatchObject({ scimType: 'mutability' })
        const replaced = await write('PUT', userPath, { ...input, displayName: 'Updated member' })
        expect(await replaced.json()).toMatchObject({ id: response.id, displayName: 'Updated member', active: true })

        const groupInput = { schemas: [groupUrn], displayName: 'Builders', members: [{ value: response.id }], externalId: 'external-group-1' }
        const createdGroup = await write('POST', '/Groups', groupInput)
        expect(createdGroup.status, await createdGroup.clone().text()).toBe(201)
        const directoryGroup = v.object({ id: v.string() }).passthrough().parse(await createdGroup.json())
        const groupPath = '/Groups/' + directoryGroup.id
        const assigned = [{ value: response.id, $ref: base + userPath }]
        expect(createdGroup.headers.get('location')).toBe(base + groupPath)
        expect(directoryGroup).toMatchObject({ displayName: 'Builders', members: assigned })
        expect((await read(groupPath, other.token)).status).toBe(404)
        expect(await (await read('/Groups', other.token)).json()).toMatchObject({ totalResults: 0, Resources: [] })
        expect((await write('POST', '/Groups', groupInput)).status).toBe(409)
        const groupQuery = '/Groups?' + new URLSearchParams({ filter: 'displayName eq "BUILDERS"' })
        expect(await (await read(groupQuery, credential.token)).json()).toMatchObject({ Resources: [directoryGroup], totalResults: 1 })
        const badMember = await write('PUT', groupPath, { ...groupInput, displayName: 'Failed replacement', members: [{ value: newId('scu') }] })
        expect(badMember.status).toBe(400)
        expect(await badMember.json()).toMatchObject({ scimType: 'invalidValue' })
        expect(await (await read(groupPath, credential.token)).json()).toMatchObject({ displayName: 'Builders', members: assigned })
        const [account] = await pool.query("SELECT id FROM core.users WHERE email = 'member@example.test'")
        const userId = typeof account?.id === 'string' ? account.id : expect.unreachable('Expected a directory account')
        const permissions = () => resolvePermissions(userId, tenantId)
        const mappingUrl = publicUrl + '/api/v1/tenant/scim-role-mapping'
        const original = await app.fetch(new Request(mappingUrl, { headers: { cookie } }))
        const etag = original.headers.get('etag') ?? expect.unreachable('Expected an organization revision')
        const linked = await app.fetch(new Request(mappingUrl, {
          method: 'PUT', headers: { cookie, 'x-wf-csrf': csrfToken, 'if-match': etag, 'content-type': 'application/json' },
          body: JSON.stringify({ rules: [{ equals: directoryGroup.id, roleKey: 'builder', workspaceGrants: [{ workspaceId, permissions: ['forms:read'] }] }] }),
        }))
        expect(linked.status, await linked.clone().text()).toBe(200)
        expect((await permissions())?.tenant).toEqual(new Set(['forms:edit']))
        expect((await permissions())?.workspaces.get(workspaceId)).toEqual(new Set(['forms:read']))
        const replacedGroup = await write('PUT', groupPath, { ...groupInput, displayName: 'Editors', members: [] })
        expect(await replacedGroup.json()).toMatchObject({ displayName: 'Editors', members: [] })
        expect((await permissions())?.tenant.size).toBe(0)
        expect((await permissions())?.workspaces.size).toBe(0)
        const regrouped = await write('PATCH', groupPath, {
          schemas: [patchUrn], Operations: [{ op: 'add', path: 'members', value: groupInput.members }],
        })
        expect(await regrouped.json()).toMatchObject({ members: assigned })

        expect((await permissions())?.tenant).toEqual(new Set(['forms:edit']))
        expect((await permissions())?.workspaces.get(workspaceId)).toEqual(new Set(['forms:read']))
        const managementSession = await sessions.issue(userId, { mfaSatisfied: false, method: 'password' })
        await sessions.switchTenant(managementSession, tenantId)
        const disabled = await write('PATCH', userPath, { schemas: [patchUrn], Operations: [{ op: 'replace', path: 'active', value: false }] })
        expect(disabled.status, await disabled.clone().text()).toBe(200)
        expect(await disabled.json()).toMatchObject({ id: response.id, active: false })
        expect(await sessions.verify(managementSession.token)).toBeNull()
        const [membership] = await pool.query('SELECT status FROM core.memberships WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId])
        expect(membership?.status).toBe('removed')
        expect(await permissions()).toBeNull()
        expect((await write('DELETE', userPath)).status).toBe(204)
        expect((await read(userPath, credential.token)).status).toBe(404)
        expect(await (await read(groupPath, credential.token)).json()).toMatchObject({ members: [] })
        expect((await write('DELETE', groupPath)).status).toBe(204)
        expect((await read(groupPath, credential.token)).status).toBe(404)
        expect(await (await read('/Users?count=0', credential.token)).json()).toMatchObject({ Resources: [], totalResults: 0 })
        await database.withTenant(tenantId, tx => revokeScimCredential(tx, { tenantId, actorId }, credential.id))
        expect((await read('/ServiceProviderConfig', credential.token)).status).toBe(401)
        expect((await read('/Users', credential.token)).status).toBe(401)
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
