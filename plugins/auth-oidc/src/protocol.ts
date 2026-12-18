import { v } from '@oxog/vld'
import { authorizationCodeGrant, buildAuthorizationUrl, ClientSecretBasic, customFetch, discovery, enableNonRepudiationChecks } from 'openid-client'
import type { OidcClientConfiguration, OidcProvider, OidcTransport } from '@wrongform/plugin-sdk'

const publicUrl = v.string().min(1).refine(value => {
  const parsed = URL.parse(value)
  return parsed?.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.hash
}, 'Expected a secure OpenID Connect URL.')
const issuerSchema = publicUrl.refine(value => !new URL(value).search, 'Expected an issuer without query parameters.')
const protocolValue = v.string().regex(/^[A-Za-z0-9_-]{43,128}$/u)
const browserState = v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}\.[A-Za-z0-9_-]{43}$/u)
const clientIdentifier = v.string().min(1)
const identity = v.object({
  iss: v.string(), sub: v.string().min(1).max(255),
  aud: v.union([clientIdentifier, v.array(clientIdentifier).length(1)]), azp: clientIdentifier.optional(),
})
const authenticationTime = v.number().int().positive()
const requestLifetime = 5 * 60_000

function redirectAddress(value: string) {
  const url = new URL(value)
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost')
  if (!secure || url.username || url.password || url.search || url.hash) throw new TypeError('Expected an OpenID Connect callback address')
  return url
}

async function configure(input: OidcClientConfiguration, exchange: OidcTransport) {
  const issuer = new URL(issuerSchema.parse(input.issuer))
  const trustedOrigins = new Set([issuer.origin, ...(input.trustedOrigins ?? []).map(address => new URL(publicUrl.parse(address)).origin)])
  function endpoint(address: string | undefined) {
    const url = new URL(publicUrl.parse(address))
    if (!trustedOrigins.has(url.origin)) throw new TypeError('The identity provider’s endpoint origin is unavailable')
    return url
  }
  const config = await discovery(issuer, input.clientId, undefined, ClientSecretBasic(input.clientSecret), {
    timeout: 8, execute: [enableNonRepudiationChecks],
    [customFetch]: (target, { body, ...init }) => exchange(endpoint(target), {
      ...init, body: body instanceof Uint8Array ? Uint8Array.from(body) : body ?? null, redirect: 'error',
    }),
  })
  const metadata = config.serverMetadata()
  if (new URL(metadata.issuer).href !== issuer.href) throw new TypeError('The discovered issuer did not match')
  endpoint(metadata.authorization_endpoint)
  endpoint(metadata.token_endpoint)
  endpoint(metadata.jwks_uri)
  return config
}

export function parseOidcIdentity(claims: unknown, clientId: string) {
  const parsed = identity.safeParse(claims)
  if (!parsed.success) return undefined
  const { iss, sub, aud, azp } = parsed.data
  const audience = typeof aud === 'string' ? aud : aud[0]
  if (audience !== clientId || (azp !== undefined && azp !== clientId)) return undefined
  return { issuer: iss, subject: sub }
}

export const oidcProvider: OidcProvider = {
  async authorizationUrl(input, proof, fetch) {
    const redirect = redirectAddress(input.redirectUri)
    const config = await configure(input, fetch)
    return buildAuthorizationUrl(config, {
      redirect_uri: redirect.href, response_type: 'code', scope: [...new Set(['openid', ...input.scopes])].join(' '),
      state: browserState.parse(proof.state),
      nonce: protocolValue.parse(proof.nonce),
      code_challenge_method: 'S256', code_challenge: protocolValue.parse(proof.codeChallenge),
      ...(proof.reauthenticate && { max_age: '0', prompt: 'login' }),
    }).href
  },
  async verifyCallback(input, proof, fetch) {
    try {
      const redirect = redirectAddress(input.redirectUri)
      const current = new URL(proof.callbackUrl)
      if (current.origin !== redirect.origin || current.pathname !== redirect.pathname || current.username || current.password || current.hash) return null
      const config = await configure(input, fetch)
      const tokens = await authorizationCodeGrant(config, current, {
        idTokenExpected: true, expectedState: browserState.parse(proof.state), expectedNonce: protocolValue.parse(proof.nonce),
        pkceCodeVerifier: protocolValue.parse(proof.codeVerifier),
      })
      const claims = tokens.claims()
      if (!claims) return null
      const verifiedIdentity = parseOidcIdentity(claims, input.clientId)
      if (!verifiedIdentity) return null
      const verified = { ...verifiedIdentity, claims }
      if (proof.reauthenticationStartedAt === undefined) return verified
      const start = v.date().parse(proof.reauthenticationStartedAt).getTime()
      const now = Date.now()
      const authTime = authenticationTime.safeParse(claims.auth_time)
      if (!authTime.success || start > now || now - start >= requestLifetime) return null
      const seconds = authTime.data
      if (seconds < Math.floor(start / 1000) || seconds > Math.floor(now / 1000)) return null
      return { ...verified, authenticatedAt: new Date(seconds * 1000) }
    } catch { return null }
  },
}
