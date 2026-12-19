import { createHash, timingSafeEqual } from 'node:crypto'
import { magicLinkContinuationRequestSchema, magicLinkReturnPath, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { RateLimitRule, WrongformKernel } from '@wrongform/kernel'
import { invalidFormResponse, readFormPayload, readSameOriginForm, uniqueFormField } from '../../http/form-proof.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRequest, HttpRoute } from '../../http/route.js'
import { readUniqueCookie } from '../../http/security.js'
import { issuedSessionCookies } from './session-http.js'

const basePath = '/api/v1/auth/magic-link'
const confirmationCookie = '__Host-wf_magic_confirm'
const cookieFlags = 'Path=/; Secure; HttpOnly; SameSite=Strict'
const windowMs = 15 * 60_000
const tokenParameter: HttpParameter = { name: 'token', in: 'path', required: true, schema: opaqueTokenSchema }
const noStore = { 'Cache-Control': 'no-store' }
const invalidConfirmation = () => new WfError('auth.csrf_invalid', 'The sign-in confirmation is missing or invalid')
const invalidLink = () => new WfError('auth.invalid_magic_link', 'The sign-in link is invalid or expired')

const prepareConfirmationScript = `
const form = document.getElementById('magic-confirmation');
const status = document.getElementById('magic-status');
const loading = status.textContent;
const tokenField = form.elements.namedItem('token');
const proofField = form.elements.namedItem('proof');
let preparing = false;
let preparedHash;
async function prepare() {
  const hash = location.hash;
  form.hidden = true;
  preparedHash = undefined;
  tokenField.value = '';
  proofField.value = '';
  status.textContent = loading;
  status.hidden = false;
  if (preparing) return;
  preparing = true;
  try {
    const token = hash.slice(1);
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) throw new Error();
    const response = await fetch('${basePath}/prepare', {
      method: 'POST', mode: 'same-origin', credentials: 'same-origin', body: new URLSearchParams({ token }),
    });
    if (!response.ok) throw new Error();
    const { proof } = await response.json();
    if (hash !== location.hash) return;
    tokenField.value = token;
    proofField.value = proof;
    preparedHash = hash;
    form.hidden = false;
    status.hidden = true;
  } catch {
    if (hash === location.hash) status.textContent = status.dataset.unavailable;
  } finally {
    preparing = false;
    // Keep requests in order because all preparations write the same cookie.
    if (hash !== location.hash) void prepare();
  }
}
form.addEventListener('submit', event => {
  if (preparedHash !== location.hash) event.preventDefault();
});
window.addEventListener('hashchange', () => void prepare());
void prepare();`

function ipLimit({ clientIp }: HttpRequest): RateLimitRule {
  return { namespace: 'magic-ip', subject: clientIp ?? 'unavailable', limit: 50, windowMs }
}

function confirmationValue(proof: string, token: string): string {
  return `${proof}.${createHash('sha256').update(token).digest('base64url')}`
}

function linkToken({ params }: HttpRequest): string {
  const token = params.token
  if (!token) throw invalidLink()
  return token
}

function cookieFor(proof: string, token: string): string {
  const marker = confirmationValue(encodeURIComponent(proof), token)
  return `${confirmationCookie}=${marker}; Max-Age=600; ${cookieFlags}`
}

function confirmationPage(event: HttpRequest, token?: string): Response {
  const { cspNonce, request } = event
  const tr = request.headers.get('accept-language')?.toLowerCase().startsWith('tr')
  const title = tr ? 'E-postayla girişi onaylayın' : 'Confirm your email sign-in'
  const detail = tr ? 'Bu tarayıcıda WrongForm oturumu açın.' : 'Open your WrongForm session in this browser.'
  const loading = tr ? 'Giriş bağlantısı hazırlanıyor…' : 'Preparing your sign-in link…'
  const unavailable = tr ? 'Bağlantı açılamadı. Giriş ekranından yeni bir bağlantı isteyin.' : 'This link could not be opened. Request a new link from sign-in.'
  const label = tr ? 'Giriş yap' : 'Sign in'
  const back = tr ? 'Giriş ekranına dön' : 'Back to sign-in'
  const target = token ? `${basePath}/${token}` : `${basePath}/confirm`
  const page = `<!doctype html><html lang="${tr ? 'tr' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | WrongForm</title><style nonce="${cspNonce}">
:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:0;min-block-size:100dvh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{box-sizing:border-box;inline-size:min(100%,29rem);padding:2rem}h1{font-size:clamp(1.5rem,5vw,2rem);line-height:1.15;margin-block:0 .75rem}
p,form{margin-block:0 1.25rem}p{line-height:1.5}button{font:inherit;font-weight:650;min-block-size:2.75rem;padding-inline:1.25rem;border:0;border-radius:.75rem;background:#2454d6;color:#fff;cursor:pointer}
a{color:LinkText}button:focus-visible,a:focus-visible{outline:2px solid currentColor;outline-offset:3px}
</style></head><body><main><h1>${title}</h1><p>${detail}</p>
<form id="magic-confirmation" method="post" action="${target}"${token ? '' : ' hidden'}>
<input type="hidden" name="proof" value="${token ? cspNonce : ''}">${token ? '' : '<input type="hidden" name="token">'}
<button type="submit">${label}</button></form>
${token ? '' : `<p id="magic-status" role="status" data-unavailable="${unavailable}" hidden>${loading}</p><noscript><p>${unavailable}</p></noscript>`}
<a href="/admin/login">${back}</a></main>${token ? '' : `<script nonce="${cspNonce}">${prepareConfirmationScript}</script>`}</body></html>`
  return new Response(page, { headers: { ...noStore, 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow',
    ...(token && { 'Set-Cookie': cookieFor(cspNonce, token) }) } })
}

async function legacyForm(request: Request): Promise<URLSearchParams> {
  const type = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (type !== 'application/x-www-form-urlencoded') throw new WfError('http.unsupported_media_type', 'Expected a sign-in confirmation form')
  return readFormPayload(request, 512)
}

async function confirmationForm(event: HttpRequest, resolveInstallationOrigin?: () => Promise<URL>) {
  const form = await readSameOriginForm(event, resolveInstallationOrigin)
  if (!form) throw invalidConfirmation()
  const value = opaqueTokenSchema.safeParse(uniqueFormField(form, 'token'))
  if (!value.success) throw invalidLink()
  return { token: value.data, form }
}

function checkConfirmation(request: Request, token: string, proof: string | undefined): void {
  const cookie = readUniqueCookie(request, confirmationCookie)
  if (proof && cookie && /^[A-Za-z0-9+/=]+$/u.test(proof)) {
    const expected = Buffer.from(confirmationValue(encodeURIComponent(proof), token))
    const value = Buffer.from(cookie)
    if (expected.length === value.length && timingSafeEqual(expected, value)) return
  }
  throw invalidConfirmation()
}

export function activeMagicLinkProvider(kernel: Pick<WrongformKernel, 'plugins' | 'registries'>) {
  const provider = kernel.registries.authProviders.get('auth-magic-link/magic-link')
  return provider?.magicLink && kernel.plugins.status(provider.pluginId)?.state === 'ready' ? provider.magicLink : null
}

export function createMagicLinkRoutes(kernel: Pick<WrongformKernel, 'plugins' | 'registries'>,
  deliveryAvailable: () => boolean | Promise<boolean> = () => true, resolveInstallationOrigin?: () => Promise<URL>): readonly HttpRoute[] {
  function findMagicLink() {
    const provider = activeMagicLinkProvider(kernel)
    if (!provider) throw new WfError('plugin.unavailable', 'The magic link provider is not available')
    return provider
  }
  async function redeem(event: HttpRequest, token: string, proof: string | undefined) {
    checkConfirmation(event.request, token, proof)
    const session = await findMagicLink().redeem(token, { ip: event.clientIp, userAgent: event.request.headers.get('user-agent') })
    if (!session) throw invalidLink()
    const platform = session.destination === 'platform'
    const returnTo = magicLinkReturnPath(session.returnTo, session.destination) ?? (platform ? '/admin/platform' : '/admin/')
    const challenge = new URLSearchParams({ challengeId: session.id, ...(returnTo !== '/admin/' && { returnTo }) })
    const location = session.mfaPending ? `/admin/login?${challenge}` : returnTo
    const headers = new Headers({ ...noStore, Location: location })
    for (const cookie of issuedSessionCookies(session)) headers.append('Set-Cookie', cookie)
    headers.append('Set-Cookie', `${confirmationCookie}=; Max-Age=0; ${cookieFlags}`)
    return new Response(null, { status: 303, headers })
  }
  const redemptionResponses = {
    303: { description: 'Management session created' }, 400: invalidFormResponse, 401: { description: 'Invalid or expired link' },
    403: { description: 'Invalid confirmation' }, 429: { description: 'Too many attempts' },
  }
  return [jsonBodyRoute({
    method: 'post', path: basePath, operationId: 'requestMagicLink', summary: 'Request a sign-in link',
    body: magicLinkContinuationRequestSchema, maxBodyBytes: 4_096, rateLimit: ipLimit,
    responses: { 202: { description: 'Request accepted' }, 429: { description: 'Too many attempts' },
      503: { description: 'Email delivery is unavailable' } },
  }, async (event, input) => {
    await event.consumeRateLimit({ namespace: 'magic', subject: input.email, limit: 10, windowMs })
    const provider = findMagicLink()
    if (!await deliveryAvailable()) throw new WfError('plugin.unavailable', 'Sign-in link delivery is not configured')
    await provider.request(input.email, input.destination, input.returnTo)
    return new Response(null, { status: 202, headers: noStore })
  }), {
    method: 'get', path: `${basePath}/review`, operationId: 'reviewMagicLink', summary: 'Show the sign-in confirmation page',
    responses: { 200: { description: 'Sign-in confirmation page' } },
    handler: event => confirmationPage(event),
  }, {
    method: 'post', path: `${basePath}/prepare`, operationId: 'prepareMagicLinkConfirmation', summary: 'Bind the browser to the email proof',
    responses: { 200: { description: 'Browser confirmation proof' }, 400: invalidFormResponse, 401: redemptionResponses[401],
      403: redemptionResponses[403] },
    async handler(event) {
      const { token } = await confirmationForm(event, resolveInstallationOrigin)
      return jsonResponse({ proof: event.cspNonce }, 200, { ...noStore, 'Set-Cookie': cookieFor(event.cspNonce, token) })
    },
  }, {
    method: 'post', path: `${basePath}/confirm`, operationId: 'confirmMagicLink', summary: 'Confirm the email proof',
    rateLimit: ipLimit, responses: redemptionResponses,
    async handler(event) {
      const { token, form } = await confirmationForm(event, resolveInstallationOrigin)
      return redeem(event, token, uniqueFormField(form, 'proof'))
    },
  }, {
    method: 'get', path: `${basePath}/{token}`, operationId: 'showMagicLinkConfirmation', summary: 'Show the legacy sign-in confirmation form',
    parameters: [tokenParameter], responses: { 200: { description: 'Confirmation form' } },
    handler: event => confirmationPage(event, linkToken(event)),
  }, {
    method: 'post', path: `${basePath}/{token}`, operationId: 'redeemMagicLink', summary: 'Confirm a legacy sign-in link',
    parameters: [tokenParameter], rateLimit: ipLimit, responses: redemptionResponses,
    async handler(event) {
      const token = linkToken(event)
      const form = await legacyForm(event.request)
      return redeem(event, token, uniqueFormField(form, 'proof'))
    },
  }]
}
