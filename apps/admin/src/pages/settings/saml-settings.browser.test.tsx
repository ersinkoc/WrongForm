import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { SamlSettings } from './saml-settings.js'

test('imports provider metadata into a reviewable draft before creating the SAML connection', async () => {
  await page.viewport(390, 844)
  const id = 'sam_' + '0'.repeat(26)
  const collection = '/api/v1/tenant/saml-providers'
  const base = `https://forms.example.test/api/v1/auth/saml/${id}`
  const certificates = '-----BEGIN CERTIFICATE-----\nAQ==\n-----END CERTIFICATE-----'
  const record = {
    id, name: 'Example Work Account', idpEntityId: 'urn:fixture:idp', entryPoint: 'https://identity.example.test/saml', certificates: [certificates],
    emailAttribute: 'email', nameAttribute: null, enabled: false, entityId: 'urn:wrongform:saml:fixture', callbackUrl: base + '/acs',
    portalLoginEnabled: false, portalCallbackUrl: base + '/portal',
    metadataUrl: base + '/metadata?tenant=example', createdAt: '2026-04-04T02:15:00Z', updatedAt: '2026-04-04T02:15:00Z',
    claimMapping: { source: 'group', attribute: 'groups', rules: [], syncOnLogin: true },
  }
  const writes: unknown[] = []
  const imports: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/tenant/oidc-provider-options') return Response.json({ publicOrigin: 'https://forms.example.test', roles: [] })
    if (url === '/api/v1/tenant/saml-provider-metadata') {
      const input: unknown = JSON.parse(String(init?.body))
      imports.push(input)
      return imports.length === 1 ? Response.json({ idpEntityId: record.idpEntityId, entryPoint: record.entryPoint, certificates: [certificates] })
        : Response.json({ code: 'validation.saml_metadata_source' }, { status: 422 })
    }
    if (url === collection && init?.method === 'POST') {
      writes.push(JSON.parse(String(init.body)))
      return Response.json(record, { status: 201, headers: { ETag: '"fixture"' } })
    }
    if (url === `${collection}/${id}` && init?.method === 'PATCH') {
      const body: unknown = JSON.parse(String(init.body))
      expect(new Headers(init.headers).get('if-match')).toBe('"fixture"')
      writes.push(body)
      return Response.json({ ...record, portalLoginEnabled: true }, { headers: { ETag: '"changed"' } })
    }
    if (url === `${collection}/${id}`) return Response.json(record, { headers: { ETag: '"fixture"' } })
    if (url === collection) return Response.json({ items: writes.length ? [record] : [], nextCursor: null })
    return Response.json({}, { status: 404 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><SamlSettings /></ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Add SAML provider' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabelText(/Provider name/u).fill(record.name)
    await dialog.getByRole('button', { name: 'Import identity provider metadata' }).click()
    const metadata = dialog.getByLabelText('Identity provider metadata URL')
    const readMetadata = dialog.getByRole('button', { name: 'Read metadata' })
    await metadata.fill('https://identity.example.test/saml/metadata')
    await readMetadata.click()
    const entityId = dialog.getByLabelText(/Identity provider entity ID/u)
    await expect.element(entityId).toHaveValue(record.idpEntityId)
    await expect.element(dialog.getByLabelText(/Identity provider sign-in URL/u)).toHaveValue(record.entryPoint)
    await expect.element(dialog.getByLabelText(/Signing certificates/u)).toHaveValue(certificates)
    expect(imports).toEqual([{ source: 'url', url: 'https://identity.example.test/saml/metadata' }])
    expect(writes).toEqual([])
    await metadata.fill('https://identity.example.test/missing-metadata')
    await readMetadata.click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Could not read the public HTTPS metadata address.')
    await expect.element(entityId).toHaveValue(record.idpEntityId)
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.element(dialog.getByLabelText('Assertion consumer service URL')).toHaveValue(record.callbackUrl)
    await expect.element(dialog.getByLabelText('Service provider entity ID')).toHaveValue(record.entityId)
    await expect.element(dialog.getByLabelText('Service provider metadata URL')).toHaveValue(record.metadataUrl)
    expect(writes).toEqual([{ name: record.name, idpEntityId: record.idpEntityId, entryPoint: record.entryPoint,
      certificates: [certificates], emailAttribute: 'email', nameAttribute: null, claimMapping: record.claimMapping }])
    const portal = dialog.getByRole('switch', { name: 'Allow sign-in from the identity provider portal' })
    await expect.element(portal).toHaveAttribute('aria-checked', 'false')
    await expect.element(dialog.getByLabelText('Portal callback URL')).toHaveValue(record.portalCallbackUrl)
    await portal.click()
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.poll(() => writes[1]).toMatchObject({ portalLoginEnabled: true })
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
