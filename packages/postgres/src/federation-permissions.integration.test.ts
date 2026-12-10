import { X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import {
  createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing, SecretStore, systemRolePermissions,
} from '@wrongform/kernel'
import {
  createHttpApp, createOidcProviderSettingsRoutes, createSamlProviderMetadataRoute, createSamlProviderSettingsRoutes,
  createScimCredentialSettingsRoutes, createScimProvisioningOptionsRoutes, createScimRoleSettingsRoutes,
  createSessionAuthenticator, sessionCookies,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const oidc = '/oidc-providers'
const saml = '/saml-providers'
const credentials = '/scim-credentials'
const groups = '/scim-groups'
const mapping = '/scim-role-mapping'
const metadata = '/saml-provider-metadata'
const identity = v.object({ id: v.string() })
const credential = v.object({ credential: identity, token: v.string() })
const rolePage = v.object({ items: v.array(v.object({ key: v.string() })) })
const claimMapping = { source: 'group', attribute: 'groups', rules: [], defaultRoleKey: 'viewer', syncOnLogin: true }

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('restricts provider and directory settings to the owner of the selected organization', async () => {
  const certificate = (await readFile(new URL('./fixtures/saml-settings-test.pem', import.meta.url), 'utf8')).trim()
  const encoded = certificate.split('\n').filter(line => !line.startsWith('-----')).join('')
  const entity = 'urn:fixture:identity'
  const entryPoint = 'https://identity.example.test/saml'
  const xml = `<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entity}">
    <IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
      <KeyDescriptor use="signing"><KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${encoded}</X509Certificate></X509Data></KeyInfo></KeyDescriptor>
      <SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${entryPoint}"/>
    </IDPSSODescriptor>
  </EntityDescriptor>`
  const importInput = { source: 'xml', xml }
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const masterKey = Buffer.alloc(32, 180)
    const keys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const secrets = new SecretStore(database, keys)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [
          ...createOidcProviderSettingsRoutes(kernel, secrets, publicUrl), ...createSamlProviderSettingsRoutes(kernel, publicUrl),
          createSamlProviderMetadataRoute(kernel), ...createScimCredentialSettingsRoutes(kernel, keys),
          ...createScimProvisioningOptionsRoutes(kernel), ...createScimRoleSettingsRoutes(kernel),
        ],
      })
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('federation-fixture','Federation fixture','{}')")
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
          const response = await app.fetch(new Request(publicUrl + '/api/v1/tenant' + path, { method,
            headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
            ...(body && { body: JSON.stringify(body) }),
          }))
          expect(response.status, method + ' ' + path).toBe(status)
          return response
        }
      }

      async function seedOrganization(slug: string) {
        const tenantId = newId('tnt')
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'federation-fixture','active')", [tenantId, slug])
        for (const { id, key } of users) {
          const roleId = newId('rol')
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, tenantId, key, systemRolePermissions[key]])
          await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
            [newId('mem'), tenantId, id, roleId])
        }
        const groupId = newId('scg')
        await pool.query('INSERT INTO core.scim_groups (id,tenant_id,display_name) VALUES ($1,$2,$3)', [groupId, tenantId, slug])
        const own = await signIn(owner.id, tenantId)
        const oidcInput = { name: slug, issuer: 'https://identity.example.test', clientId: slug, clientSecret: slug + '-private-client-value',
          scopes: ['email'], trustedOrigins: ['https://identity.example.test'], claimMapping }
        const samlInput = { name: slug, idpEntityId: entity, entryPoint, certificates: [certificate],
          emailAttribute: 'email', nameAttribute: null, claimMapping }
        const oidcResponse = await own(oidc, 201, 'POST', oidcInput)
        const oidcId = identity.parse(await oidcResponse.json()).id
        const samlResponse = await own(saml, 201, 'POST', samlInput)
        const samlId = identity.parse(await samlResponse.json()).id
        const issued = credential.parse(await (await own(credentials, 201, 'POST', { name: slug })).json())
        const rules = { rules: [{ equals: groupId, roleKey: 'viewer' }] }
        return { tenantId, slug, own, groupId, oidcInput, samlInput, oidcId, samlId, issued, rules,
          oidcRevision: revision(oidcResponse), samlRevision: revision(samlResponse) }
      }

      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new X509Certificate(certificate).validFromDate.getTime() + 3600_000)
      const north = await seedOrganization('north-federation')
      const south = await seedOrganization('south-federation')
      for (const [current, other] of [[north, south], [south, north]] as const) {
        const currentOidc = oidc + '/' + current.oidcId
        const currentSaml = saml + '/' + current.samlId
        const currentCredentials = credentials + '/' + current.issued.credential.id
        const foreignOidc = oidc + '/' + other.oidcId
        const foreignSaml = saml + '/' + other.samlId
        const foreignCredentials = credentials + '/' + other.issued.credential.id
        const currentGroup = groups + '/' + current.groupId
        const foreignGroup = groups + '/' + other.groupId

        const own = current.own
        const options = await own('/oidc-provider-options', 200)
        expect(await options.json()).toMatchObject({ publicOrigin: publicUrl, roles: expect.arrayContaining([{ key: 'viewer', name: 'viewer' }]) })
        const oidcList = await own(oidc, 200)
        const oidcDetail = await own(currentOidc, 200)
        for (const [response, expected] of [[oidcList, { items: [{ id: current.oidcId }] }], [oidcDetail, { id: current.oidcId }]] as const) {
          const representation = await response.text()
          expect(JSON.parse(representation)).toMatchObject(expected)
          expect(representation).not.toContain(current.oidcInput.clientSecret)
          expect(representation).not.toContain(other.oidcInput.clientSecret)
        }
        expect(await (await own(saml, 200)).json()).toMatchObject({ items: [{ id: current.samlId }] })
        expect(await (await own(currentSaml, 200)).json()).toMatchObject({ id: current.samlId })
        expect(await (await own(metadata, 200, 'POST', importInput)).json()).toEqual({ idpEntityId: entity, entryPoint, certificates: [certificate] })
        for (const path of [foreignOidc, foreignSaml, foreignGroup]) await own(path, 404)
        await own(foreignOidc, 404, 'PATCH', { name: 'Foreign provider' }, other.oidcRevision)
        await own(foreignSaml, 404, 'PATCH', { name: 'Foreign provider' }, other.samlRevision)
        const updatedOidc = await own(currentOidc, 200, 'PATCH', { name: current.slug + ' OIDC' }, current.oidcRevision)
        const updatedSaml = await own(currentSaml, 200, 'PATCH', { name: current.slug + ' SAML' }, current.samlRevision)
        expect(await updatedOidc.json()).toMatchObject({ name: current.slug + ' OIDC', enabled: false })
        expect(await updatedSaml.json()).toMatchObject({ name: current.slug + ' SAML', enabled: false })

        expect(await (await own(groups, 200)).json()).toMatchObject({ items: [{ id: current.groupId, displayName: current.slug }] })
        expect(await (await own(currentGroup, 200)).json()).toMatchObject({ id: current.groupId })
        const roleOptions = rolePage.parse(await (await own('/scim-role-options', 200)).json())
        expect(roleOptions.items.map(role => role.key)).toContain('viewer')
        expect(roleOptions.items.map(role => role.key)).not.toContain('owner')
        const before = await own(mapping, 200)
        const foreignMapping = await other.own(mapping, 200)
        await own(mapping, 409, 'PUT', current.rules, revision(foreignMapping))
        await own(mapping, 422, 'PUT', other.rules, revision(before))
        const saved = await own(mapping, 200, 'PUT', current.rules, revision(before))
        expect(await saved.json()).toEqual(current.rules)
        expect(await (await own(mapping, 200)).json()).toEqual(current.rules)

        const list = await (await own(credentials, 200)).text()
        expect(JSON.parse(list)).toMatchObject({ items: [{ id: current.issued.credential.id, revokedAt: null }] })
        expect(list).not.toContain(current.issued.token)
        await own(foreignCredentials, 204, 'DELETE')
        expect(await (await other.own(credentials, 200)).json()).toMatchObject({ items: [{ id: other.issued.credential.id, revokedAt: null }] })

        for (const user of users.filter(user => user.key !== 'owner')) {
          const request = await signIn(user.id, current.tenantId)
          for (const path of ['/oidc-provider-options', oidc, saml, credentials, groups, currentOidc, currentSaml,
            currentGroup, '/scim-role-options', mapping]) await request(path, 403)
          await request(oidc, 403, 'POST', current.oidcInput)
          await request(saml, 403, 'POST', current.samlInput)
          await request(metadata, 403, 'POST', importInput)
          await request(credentials, 403, 'POST', { name: 'Denied credential' })
          await request(currentOidc, 403, 'PATCH', { name: 'Denied provider' }, revision(updatedOidc))
          await request(currentSaml, 403, 'PATCH', { name: 'Denied provider' }, revision(updatedSaml))
          await request(mapping, 403, 'PUT', { rules: [] }, revision(saved))
          await request(currentCredentials, 403, 'DELETE')
        }
      }
      for (const current of [north, south]) {
        await current.own(credentials + '/' + current.issued.credential.id, 204, 'DELETE')
        expect(await (await current.own(credentials, 200)).json()).toMatchObject({
          items: [{ id: current.issued.credential.id, revokedAt: expect.any(String) }],
        })
      }
    } finally {
      vi.useRealTimers()
      await kernel.stop()
    }
  })
}, 30_000)
