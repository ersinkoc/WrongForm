import { DOMParser } from '@xmldom/xmldom'
import type { Element } from '@xmldom/xmldom'
import { v } from '@oxog/vld'
import { createSafeFetch, WfError } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { normalizeSamlCertificates, samlCertificates, samlEntryPoint, samlIdentifier } from './saml-provider-fields.js'

const maximumBytes = 512 * 1024
const metadataNamespace = 'urn:oasis:names:tc:SAML:2.0:metadata'
const protocolNamespace = 'urn:oasis:names:tc:SAML:2.0:protocol'
const signatureNamespace = 'http://www.w3.org/2000/09/xmldsig#'
const redirectBinding = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect'
const input = v.union([
  v.strictObject({ source: v.literal('xml'), xml: v.string().min(1).max(maximumBytes) }),
  v.strictObject({ source: v.literal('url'), url: v.string().max(2048).refine(raw => {
    const url = URL.parse(raw)
    return url?.protocol === 'https:' && !url.username && !url.password && !url.hash
  }, 'Expected an HTTPS metadata address.') }),
])
const result = v.strictObject({ idpEntityId: samlIdentifier, entryPoint: samlEntryPoint, certificates: samlCertificates })
const validUntil = v.iso.datetime({ offset: true })

function invalidMetadata(): never {
  throw new WfError('validation.saml_metadata', 'Expected one SAML identity provider with an HTTPS redirect and valid signing certificates')
}

function childElements(parent: Element, namespace: string, name: string): Element[] {
  const elements: Element[] = []
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== child.ELEMENT_NODE) continue
    const element = child as Element
    if (element.namespaceURI === namespace && element.localName === name) elements.push(element)
  }
  return elements
}

function checkValidity(element: Element, now: Date): void {
  const end = element.getAttribute('validUntil')
  if (end === null) return
  const parsed = validUntil.safeParse(end)
  if (!parsed.success || Date.parse(parsed.data) <= now.getTime()) invalidMetadata()
}

function pem(raw: string): string {
  const cleaned = raw.replace(/\s/gu, '')
  const lines = /^[A-Za-z0-9+/]+={0,2}$/u.test(cleaned) ? cleaned.match(/.{1,64}/gu) : null
  if (!lines) invalidMetadata()
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`
}

function extractMetadata(xml: string, now: Date) {
  if (Buffer.byteLength(xml) > maximumBytes || /<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)) invalidMetadata()
  let root: Element | null
  try {
    root = new DOMParser({ onError: () => { throw new Error('Invalid XML') } }).parseFromString(xml, 'application/xml').documentElement
  } catch { return invalidMetadata() }
  if (!root || root.namespaceURI !== metadataNamespace) invalidMetadata()
  const entities = root.localName === 'EntityDescriptor' ? [root] : root.localName === 'EntitiesDescriptor'
    ? childElements(root, metadataNamespace, 'EntityDescriptor') : []
  const [entity] = entities
  if (entities.length !== 1 || !entity) invalidMetadata()
  checkValidity(root, now)
  if (root !== entity) checkValidity(entity, now)
  const descriptors = childElements(entity, metadataNamespace, 'IDPSSODescriptor').filter(descriptor =>
    descriptor.getAttribute('protocolSupportEnumeration')?.split(/\s+/u).includes(protocolNamespace))
  const [descriptor] = descriptors
  if (descriptors.length !== 1 || !descriptor) invalidMetadata()
  const addresses = childElements(descriptor, metadataNamespace, 'SingleSignOnService')
    .filter(service => service.getAttribute('Binding') === redirectBinding).map(service => service.getAttribute('Location'))
  const locations = [...new Set(addresses)]
  if (locations.length !== 1) invalidMetadata()
  const certs = childElements(descriptor, metadataNamespace, 'KeyDescriptor')
    .filter(key => key.getAttribute('use') === null || key.getAttribute('use') === 'signing')
    .flatMap(key => childElements(key, signatureNamespace, 'KeyInfo'))
    .flatMap(key => childElements(key, signatureNamespace, 'X509Data'))
    .flatMap(key => childElements(key, signatureNamespace, 'X509Certificate'))
    .map(key => pem(key.textContent ?? ''))
  const parsed = result.safeParse({ idpEntityId: entity.getAttribute('entityID'), entryPoint: locations[0], certificates: [...new Set(certs)] })
  if (!parsed.success) invalidMetadata()
  return { ...parsed.data, entryPoint: new URL(parsed.data.entryPoint).href, certificates: normalizeSamlCertificates(parsed.data.certificates, now) }
}

async function getMetadata(address: string, signal: AbortSignal, transport: typeof createSafeFetch): Promise<string> {
  const url = new URL(address)
  const hostname = url.hostname.replace(/^\[|\]$/gu, '').replace(/\.$/u, '')
  try {
    const response = await transport([hostname], { maximumBytes })(url.href, { signal, timeoutMs: 8_000, redirect: 'error' })
    if (!response.ok) throw new Error('Metadata retrieval failed')
    return new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer())
  } catch { throw new WfError('validation.saml_metadata_source', 'The public HTTPS metadata address could not be read') }
}

export function createSamlProviderMetadataRoute(kernel: TenantManagementKernel, transport = createSafeFetch): HttpRoute {
  const { read } = tenantManagement(kernel, 'tenant:manage', 'session')
  return jsonBodyRoute({
    method: 'post', path: '/api/v1/tenant/saml-provider-metadata', operationId: 'readSamlProviderMetadata',
    summary: 'Read identity provider metadata into a configuration draft', authentication: 'required',
    body: input, maxBodyBytes: maximumBytes * 2, responses: { 200: { description: 'SAML identity provider metadata', schema: result } },
  }, async ({ request }, choice) => {
    const now = await read(async (_tx, scope) => scope.now)
    const xml = choice.source === 'xml' ? choice.xml : await getMetadata(choice.url, request.signal, transport)
    return jsonResponse(extractMetadata(xml, now), 200, { 'Cache-Control': 'no-store' })
  })
}
