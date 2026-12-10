import { createHash, timingSafeEqual } from 'node:crypto'
import { magicLinkRequestSchema, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { RateLimitRule, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, readLimitedText } from '../../http/json.js'
import type { HttpParameter, HttpRequest, HttpRoute } from '../../http/route.js'
import { readUniqueCookie } from '../../http/security.js'
import { issuedSessionCookies } from './session-http.js'

const basePath = '/api/v1/auth/magic-link'
const confirmationCookie = '__Host-wf_magic_confirm'
const cookieFlags = 'Path=/; Secure; HttpOnly; SameSite=Strict'
const windowMs = 15 * 60_000
const tokenParameter: HttpParameter = { name: 'token', in: 'path', required: true, schema: opaqueTokenSchema }

function ipLimit({ clientIp }: HttpRequest): RateLimitRule {
  return { namespace: 'magic-ip', subject: clientIp ?? 'unavailable', limit: 50, windowMs }
}

function confirmationValue(proof: string, token: string): string {
  return `${proof}.${createHash('sha256').update(token).digest('base64url')}`
}

function linkToken({ params }: HttpRequest): string {
  const token = params.token
  if (!token) throw new WfError('auth.invalid_magic_link', 'The sign-in link is invalid or expired')
  return token
}

async function checkConfirmation(request: Request, token: string): Promise<void> {
  const type = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (type !== 'application/x-www-form-urlencoded') throw new WfError('http.unsupported_media_type', 'Expected a sign-in confirmation form')
  const form = new URLSearchParams(await readLimitedText(request, 512))
  const parts = form.getAll('proof')
  const proof = parts.length === 1 ? parts[0] : undefined
  const cookie = readUniqueCookie(request, confirmationCookie)
  if (proof && cookie && /^[A-Za-z0-9+/=]+$/u.test(proof)) {
    const expected = Buffer.from(confirmationValue(encodeURIComponent(proof), token))
    const value = Buffer.from(cookie)
    if (expected.length === value.length && timingSafeEqual(expected, value)) return
  }
  throw new WfError('auth.csrf_invalid', 'The sign-in confirmation is missing or invalid')
}

export function activeMagicLinkProvider(kernel: Pick<WrongformKernel, 'plugins' | 'registries'>) {
  const provider = kernel.registries.authProviders.get('auth-magic-link/magic-link')
  return provider?.magicLink && kernel.plugins.status(provider.pluginId)?.state === 'ready' ? provider.magicLink : null
}

export function createMagicLinkRoutes(kernel: Pick<WrongformKernel, 'plugins' | 'registries'>,
  deliveryAvailable: () => boolean | Promise<boolean> = () => true): readonly HttpRoute[] {
  function findMagicLink() {
    const provider = activeMagicLinkProvider(kernel)
    if (!provider) throw new WfError('plugin.unavailable', 'The magic link provider is not available')
    return provider
  }
  return [jsonBodyRoute({
    method: 'post', path: basePath, operationId: 'requestMagicLink', summary: 'Request a sign-in link',
    body: magicLinkRequestSchema, maxBodyBytes: 4_096, rateLimit: ipLimit,
    responses: { 202: { description: 'Request accepted' }, 429: { description: 'Too many attempts' },
      503: { description: 'Email delivery is unavailable' } },
  }, async (event, input) => {
    await event.consumeRateLimit({ namespace: 'magic', subject: input.email, limit: 10, windowMs })
    const provider = findMagicLink()
    if (!await deliveryAvailable()) throw new WfError('plugin.unavailable', 'Sign-in link delivery is not configured')
    await provider.request(input.email, input.destination)
    return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } })
  }), {
    method: 'get', path: `${basePath}/{token}`, operationId: 'showMagicLinkConfirmation', summary: 'Show the sign-in confirmation form',
    parameters: [tokenParameter], responses: { 200: { description: 'Confirmation form' } },
    handler(event) {
      const token = linkToken(event)
      const marker = confirmationValue(encodeURIComponent(event.cspNonce), token)
      const tr = event.request.headers.get('accept-language')?.toLowerCase().startsWith('tr')
      const label = tr ? 'Giriş yap' : 'Sign in'
      const page = `<!doctype html><html lang="${tr ? 'tr' : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WrongForm</title><main><form method="post" action="${basePath}/${token}"><input type="hidden" name="proof" value="${event.cspNonce}"><button type="submit">${label}</button></form></main></html>`
      return new Response(page, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Set-Cookie': `${confirmationCookie}=${marker}; Max-Age=600; ${cookieFlags}`,
      } })
    },
  }, {
    method: 'post', path: `${basePath}/{token}`, operationId: 'redeemMagicLink', summary: 'Confirm a sign-in link',
    parameters: [tokenParameter], rateLimit: ipLimit,
    responses: { 303: { description: 'Management session created' }, 401: { description: 'Invalid or expired link' }, 403: { description: 'Invalid confirmation' } },
    async handler(event) {
      const token = linkToken(event)
      await checkConfirmation(event.request, token)
      const session = await findMagicLink().redeem(token, { ip: event.clientIp, userAgent: event.request.headers.get('user-agent') })
      if (!session) throw new WfError('auth.invalid_magic_link', 'The sign-in link is invalid or expired')
      const platform = session.destination === 'platform'
      const challenge = new URLSearchParams({ challengeId: session.id, ...(platform && { returnTo: '/admin/platform' }) })
      const location = session.mfaPending ? `/admin/login?${challenge}` : platform ? '/admin/platform' : '/admin/'
      const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' })
      for (const cookie of issuedSessionCookies(session)) headers.append('Set-Cookie', cookie)
      headers.append('Set-Cookie', `${confirmationCookie}=; Max-Age=0; ${cookieFlags}`)
      return new Response(null, { status: 303, headers })
    },
  }]
}
