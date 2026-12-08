import { X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSamlProviderMetadataRoute, createSamlProviderSettingsRoutes, createSessionAuthenticator } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages disabled-by-default SAML connections with current, delegated organization settings', async () => {
  const certificate = (await readFile(new URL('./fixtures/saml-settings-test.pem', import.meta.url), 'utf8')).trim()
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 145)
    const { database, tenantId, cookie, csrfToken, roleId } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const origin = 'https://forms.example.test'
      const metadataAddress = 'https://public-identity.example.test/saml/metadata'
      const namespace = 'urn:oasis:names:tc:SAML:2.0:metadata'
      const encodedCertificate = certificate.split('\n').filter(line => !line.startsWith('-----')).join('')
      const registration = `<EntityDescriptor xmlns="${namespace}" entityID="urn:fixture:identity">
        <IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
          <KeyDescriptor use="signing"><KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${encodedCertificate}</X509Certificate></X509Data></KeyInfo></KeyDescriptor>
          <SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://identity.example.test/saml"/>
        </IDPSSODescriptor>
      </EntityDescriptor>`
      const transport = vi.fn((hosts: readonly string[], options: { maximumBytes?: number } | undefined) => async (target: string, init?: RequestInit) => {
        expect(hosts).toEqual(['public-identity.example.test'])
        expect(options?.maximumBytes).toBe(512 * 1024)
        expect(target).toBe(metadataAddress)
        expect(init?.redirect).toBe('error')
        return new Response(registration, { headers: { 'Content-Type': 'application/xml' } })
      })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createSamlProviderSettingsRoutes(kernel, origin), createSamlProviderMetadataRoute(kernel, transport)],
      })
      const url = origin + '/api/v1/tenant/saml-providers'
      const input = {
        name: 'Work account', idpEntityId: 'urn:fixture:identity', entryPoint: 'https://identity.example.test/saml', certificates: [certificate],
        emailAttribute: 'email', nameAttribute: 'displayName',
        claimMapping: { source: 'group', attribute: 'groups', rules: [], defaultRoleKey: 'editor', syncOnLogin: true },
      }
      const write = (target: string, method: 'POST' | 'PATCH', body: object, tag?: string) => app.fetch(new Request(target, {
        method, headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', ...(tag && { 'if-match': tag }) }, body: JSON.stringify(body),
      }))
      const listing = () => app.fetch(new Request(url, { headers: { cookie } }))
      const metadata = origin + '/api/v1/tenant/saml-provider-metadata'
      expect((await listing()).status).toBe(403)
      expect((await write(metadata, 'POST', { source: 'url', url: metadataAddress })).status).toBe(403)
      expect(transport).not.toHaveBeenCalled()
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'restricted','Restricted',ARRAY['workspace:manage'])",
        [newId('rol'), tenantId])
      expect((await write(url, 'POST', { ...input, entryPoint: 'http://identity.example.test' })).status).toBe(422)
      expect((await write(url, 'POST', { ...input, certificates: ['invalid certificate'] })).status).toBe(422)
      const validFrom = new X509Certificate(certificate).validFromDate.getTime()
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(validFrom + 3600_000))
      const draft = { idpEntityId: input.idpEntityId, entryPoint: input.entryPoint, certificates: [certificate] }
      for (const source of [{ source: 'xml', xml: registration }, { source: 'url', url: metadataAddress }]) {
        const imported = await write(metadata, 'POST', source)
        expect(imported.status, await imported.clone().text()).toBe(200)
        expect(await imported.json()).toEqual(draft)
      }
      expect(transport).toHaveBeenCalledTimes(1)
      const wrongDocuments = [
        '<!DOCTYPE EntityDescriptor>' + registration,
        `<EntitiesDescriptor xmlns="${namespace}">${registration}${registration}</EntitiesDescriptor>`,
        registration.replace('HTTP-Redirect', 'HTTP-POST'),
      ]
      for (const xml of wrongDocuments) expect((await write(metadata, 'POST', { source: 'xml', xml })).status).toBe(422)
      expect((await write(metadata, 'POST', { source: 'url', url: 'http://public-identity.example.test/metadata' })).status).toBe(422)
      expect(await (await listing()).json()).toEqual({ items: [], nextCursor: null })
      expect((await write(url, 'POST', { ...input, certificates: [certificate, certificate] })).status).toBe(422)
      const forbidden = await write(url, 'POST', { ...input, claimMapping: { ...input.claimMapping, defaultRoleKey: 'restricted' } })
      expect(forbidden.status).toBe(403)
      const created = await write(url, 'POST', input)
      expect(created.status, await created.clone().text()).toBe(201)
      const etag = created.headers.get('etag') ?? expect.unreachable('Expected a new provider ETag')
      const [row] = await pool.query('SELECT id FROM core.saml_providers WHERE tenant_id = $1', [tenantId])
      const providerId = typeof row?.id === 'string' ? row.id : expect.unreachable('Expected a persisted provider')
      const base = `${origin}/api/v1/auth/saml/${providerId}`
      expect(await created.json()).toMatchObject({
        ...input, id: providerId, enabled: false, portalLoginEnabled: false, entityId: `urn:wrongform:saml:${tenantId}:${providerId}`,
        callbackUrl: base + '/acs', portalCallbackUrl: base + '/portal', metadataUrl: base + '/metadata?tenant=realtime-test',
      })
      expect((await write(url, 'POST', input)).status).toBe(409)
      expect(await (await listing()).json()).toMatchObject({ items: [{ id: providerId }], nextCursor: null })
      const provider = url + '/' + providerId
      expect((await write(provider, 'PATCH', { name: input.name }, etag)).headers.get('etag')).toBe(etag)
      const enabled = await write(provider, 'PATCH', { enabled: true, nameAttribute: null }, etag)
      expect(enabled.status, await enabled.clone().text()).toBe(200)
      expect(await enabled.json()).toMatchObject({ enabled: true, nameAttribute: null })
      expect(enabled.headers.get('etag')).not.toBe(etag)
      expect((await write(provider, 'PATCH', { enabled: false }, etag)).status).toBe(409)
      const portal = await write(provider, 'PATCH', { portalLoginEnabled: true }, enabled.headers.get('etag') ?? expect.unreachable('Expected revision'))
      expect(portal.status).toBe(200)
      expect(await portal.json()).toMatchObject({ portalLoginEnabled: true, enabled: true })

      const otherTenant = newId('tnt')
      const otherProvider = newId('sam')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-saml','Other','active','realtime-test')", [otherTenant])
      await pool.query(`INSERT INTO core.saml_providers (id,tenant_id,name,idp_entity_id,entry_point,certificates,email_attribute,claim_mapping)
        VALUES ($1,$2,'Other','urn:other','https://other.example.test/saml',$3::text[],'mail','{}')`, [otherProvider, otherTenant, [certificate]])
      expect((await app.fetch(new Request(url + '/' + otherProvider, { headers: { cookie } }))).status).toBe(404)
      expect(await pool.query('SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY seq', [tenantId, providerId]))
        .toEqual([{ action: 'saml_provider.created', data: {} }, { action: 'saml_provider.updated', data: {} },
          { action: 'saml_provider.updated', data: { portalLoginEnabled: true } }])
    } finally { vi.useRealTimers(); await kernel.stop() }
  })
})
