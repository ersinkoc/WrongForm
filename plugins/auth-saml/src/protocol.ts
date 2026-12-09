import { generateServiceProviderMetadata, InMemoryCacheProvider, SAML, ValidateInResponseTo } from '@node-saml/node-saml'
import { v } from '@oxog/vld'
import { DOMParser } from '@xmldom/xmldom'
import type { SamlClientConfiguration, SamlProvider, SamlServiceProvider } from '@wrongform/plugin-sdk'

const clockSkew = 3 * 60_000
const requestLifetime = 5 * 60_000
const samlProtocol = 'urn:oasis:names:tc:SAML:2.0:protocol'
const bearerMethod = 'urn:oasis:names:tc:SAML:2.0:cm:bearer'
const entity = v.string().min(1).max(1024).regex(/^[^\s\p{Cc}]+$/u)
const relayState = v.string().regex(/^[A-Za-z0-9._-]{1,80}$/u)
const requestIdentifier = v.string().regex(/^_wf_[A-Za-z0-9_-]{32}$/u)
const responsePayload = v.string().min(1).max(384 * 1024).regex(/^[A-Za-z0-9+/]+={0,2}$/u)
const certificate = v.string().trim().min(1).max(16_384).regex(/^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/]+={0,2}\r?\n)+-----END CERTIFICATE-----$/u)
const subject = v.string().min(1).max(255).regex(/^[^\p{Cc}]+$/u)
const attribute = v.string().max(4096)
const attributeValue = v.union([attribute, v.array(attribute).max(200)])
const attributesSchema = v.record(v.unknown())
const subjectConfirmations = v.array(v.object({ SubjectConfirmation: v.array(v.unknown()).max(32) })).length(1)
const assertionSubject = v.object({ Assertion: v.object({ Subject: subjectConfirmations }) })
const instant = v.iso.datetime({ offset: true })
const assertionAuthentication = v.object({
  Assertion: v.object({ AuthnStatement: v.array(v.object({ $: v.object({ AuthnInstant: instant }) })).length(1) }),
})
const portalAssertion = v.object({
  Assertion: v.object({ $: v.object({ ID: entity, IssueInstant: instant }),
    Subject: subjectConfirmations,
    Conditions: v.array(v.object({ $: v.object({ NotOnOrAfter: instant }) })).length(1),
  }),
})
const portalConfirmation = v.object({
  $: v.object({ Method: v.literal(bearerMethod) }),
  SubjectConfirmationData: v.array(v.object({ $: v.object({
    InResponseTo: v.undefined().optional(), Recipient: v.string(), NotOnOrAfter: instant,
  }) })).length(1),
})
const confirmation = v.object({
  $: v.object({ Method: v.literal(bearerMethod) }),
  SubjectConfirmationData: v.array(v.object({ $: v.object({
    InResponseTo: requestIdentifier, Recipient: v.string(), NotBefore: v.iso.datetime({ offset: true }).optional(),
    NotOnOrAfter: v.iso.datetime({ offset: true }),
  }) })).length(1),
})

function secureAddress(value: string) {
  const parsed = new URL(value)
  const secure = parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'localhost')
  if (!secure || parsed.username || parsed.password || parsed.hash) throw new TypeError('Expected a secure SAML endpoint')
  return parsed
}

function serviceMetadata(input: SamlServiceProvider) {
  const callback = secureAddress(input.callbackUrl)
  if (callback.search) throw new TypeError('The SAML callback cannot contain a query')
  return { issuer: entity.parse(input.entityId), callbackUrl: callback.href, wantAssertionsSigned: true } as const
}

function configure(input: SamlClientConfiguration, cacheProvider: InMemoryCacheProvider,
  validateInResponseTo: ValidateInResponseTo, request?: { readonly id: string; readonly reauthenticate: boolean }) {
  const service = serviceMetadata(input)
  const destination = secureAddress(input.entryPoint)
  if (destination.searchParams.has('SAMLRequest') || destination.searchParams.has('RelayState')) throw new TypeError('The SAML entry point has reserved parameters')
  const idpCert = v.array(certificate).min(1).max(5).parse(input.certificates)
  return new SAML({
    ...service, idpIssuer: entity.parse(input.identityProviderId), entryPoint: destination.href, idpCert,
    audience: service.issuer, wantAuthnResponseSigned: true, acceptedClockSkewMs: clockSkew,
    validateInResponseTo, requestIdExpirationPeriodMs: requestLifetime,
    maxAssertionAgeMs: requestLifetime, cacheProvider, disableRequestedAuthnContext: true,
    identifierFormat: null, ...(request && { generateUniqueId: () => request.id, forceAuthn: request.reauthenticate }),
  })
}

function signedRecipient(assertion: unknown, requestId: string, callbackUrl: string, now: number) {
  const parsed = assertionSubject.safeParse(assertion)
  return parsed.success && parsed.data.Assertion.Subject[0]?.SubjectConfirmation.some(item => {
    const bearer = confirmation.safeParse(item)
    const address = bearer.data?.SubjectConfirmationData[0]?.$
    return address !== undefined && address.InResponseTo === requestId && address.Recipient === callbackUrl &&
      (address.NotBefore === undefined || Date.parse(address.NotBefore) <= now + clockSkew) &&
      Date.parse(address.NotOnOrAfter) > now - clockSkew
  }) === true
}

function portalDestination(response: string, callbackUrl: string) {
  const xml = Buffer.from(response, 'base64').toString('utf8')
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)) return false
  const root = new DOMParser({ onError: () => { throw new Error('Invalid SAML response') } }).parseFromString(xml, 'application/xml').documentElement
  return root?.namespaceURI === samlProtocol && root.localName === 'Response'
    && !root.hasAttribute('InResponseTo') && root.getAttribute('Destination') === callbackUrl
}

function portalWindow(assertion: unknown, callbackUrl: string, now: number) {
  const parsed = portalAssertion.safeParse(assertion)
  if (!parsed.success) return null
  const { $, Subject, Conditions } = parsed.data.Assertion
  const condition = Conditions[0]
  if (!condition) return null
  const confirmations = Subject[0]?.SubjectConfirmation
  if (!confirmations || confirmations.length !== 1) return null
  const bearer = portalConfirmation.safeParse(confirmations[0])
  const address = bearer.data?.SubjectConfirmationData[0]?.$
  const issued = Date.parse($.IssueInstant)
  if (!address || address.Recipient !== callbackUrl || issued > now + clockSkew) return null
  const deadline = Math.min(Date.parse(address.NotOnOrAfter), Date.parse(condition.$.NotOnOrAfter), issued + requestLifetime, now + requestLifetime)
  return deadline > now ? { assertionId: $.ID, validUntil: new Date(deadline) } : null
}

function signedAttributes(value: unknown): Readonly<Record<string, string | readonly string[]>> {
  const parsed = attributesSchema.safeParse(value)
  if (!parsed.success) return {}
  const attributes: Array<[string, string | string[]]> = []
  for (const [name, raw] of Object.entries(parsed.data).slice(0, 200)) {
    if (!entity.safeParse(name).success || ['__proto__', 'constructor', 'prototype'].includes(name)) continue
    const result = attributeValue.safeParse(raw)
    if (result.success) attributes.push([name, result.data])
  }
  return Object.fromEntries(attributes)
}

export const samlProvider = {
  metadata(input) { return generateServiceProviderMetadata(serviceMetadata(input)) },
  async start(input, state, options = {}) {
    const requestId = '_wf_' + crypto.randomUUID().replaceAll('-', '')
    const client = configure(input, new InMemoryCacheProvider({ keyExpirationPeriodMs: requestLifetime }), ValidateInResponseTo.always,
      { id: requestId, reauthenticate: options.reauthenticate === true })
    const url = await client.getAuthorizeUrlAsync(relayState.parse(state), {})
    return { url, requestId }
  },
  async verify(input, proof) {
    try {
      const requestId = requestIdentifier.parse(proof.requestId)
      const started = v.date().parse(proof.startedAt)
      const now = Date.now()
      if (started.getTime() > now || now - started.getTime() >= requestLifetime) return null
      const cache = new InMemoryCacheProvider({ keyExpirationPeriodMs: requestLifetime })
      await cache.saveAsync(requestId, started.toISOString())
      const client = configure(input, cache, ValidateInResponseTo.always)
      const { profile, loggedOut } = await client.validatePostResponseAsync({ SAMLResponse: responsePayload.parse(proof.response) })
      const assertion: unknown = profile?.getAssertion?.()
      if (loggedOut || !profile || profile.issuer !== input.identityProviderId || profile.inResponseTo !== requestId ||
          !signedRecipient(assertion, requestId, serviceMetadata(input).callbackUrl, now)) return null
      const id = subject.safeParse(profile.nameID)
      if (!id.success) return null
      const verified = { issuer: profile.issuer, subject: id.data, attributes: signedAttributes(profile.attributes) }
      if (!proof.reauthenticate) return verified
      const authentication = assertionAuthentication.safeParse(assertion)
      const statement = authentication.data?.Assertion.AuthnStatement[0]
      if (!statement) return null
      const at = Date.parse(statement.$.AuthnInstant)
      if (!Number.isFinite(at) || at < Math.floor(started.getTime() / 1000) * 1000 || at > now) return null
      return { ...verified, authenticatedAt: new Date(at) }
    } catch { return null }
  },
  async verifyPortal(input, response) {
    try {
      const payload = responsePayload.parse(response)
      const callbackUrl = serviceMetadata(input).callbackUrl
      if (!portalDestination(payload, callbackUrl)) return null
      const cache = new InMemoryCacheProvider({ keyExpirationPeriodMs: requestLifetime })
      const client = configure(input, cache, ValidateInResponseTo.never)
      const { profile, loggedOut } = await client.validatePostResponseAsync({ SAMLResponse: payload })
      if (loggedOut || !profile || profile.issuer !== input.identityProviderId || profile.inResponseTo !== undefined) return null
      const window = portalWindow(profile.getAssertion?.(), callbackUrl, Date.now())
      const id = subject.safeParse(profile.nameID)
      if (!window || !id.success) return null
      return { issuer: profile.issuer, subject: id.data, attributes: signedAttributes(profile.attributes), ...window }
    } catch { return null }
  },
} satisfies SamlProvider
