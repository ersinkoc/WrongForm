import { html } from 'hono/html'
import type { HttpRequest } from '../../http/route.js'

export async function renderSamlPortalConfirmation({ request, cspNonce }: HttpRequest, details?: {
  readonly email: string
  readonly organization: string
  readonly approval: string
  readonly action: string
}) {
  const language = request.headers.get('accept-language')?.trim().toLowerCase().startsWith('tr') ? 'tr' : 'en'
  const title = language === 'tr'
    ? details ? 'Kuruluş girişini onayla' : 'Giriş bağlantısı artık geçerli değil'
    : details ? 'Confirm organization sign-in' : 'This sign-in link has expired'
  const signIn = language === 'tr' ? 'Giriş yap' : 'Sign in'
  const content = details ? html`
    <dl><div><dt>${language === 'tr' ? 'Kuruluş' : 'Organization'}</dt><dd>${details.organization}</dd></div>
        <div><dt>${language === 'tr' ? 'Hesap' : 'Account'}</dt><dd>${details.email}</dd></div></dl>
    <form method="post" action="${details.action}">
      <input type="hidden" name="approval" value="${details.approval}">
      <button type="submit">${signIn}</button>
      <a href="/admin/login">${language === 'tr' ? 'Vazgeç' : 'Cancel'}</a>
    </form>` : html`<p><a href="/admin/login">${signIn}</a></p>`
  const document = await html`<!doctype html><html lang="${language}"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
    <style nonce="${cspNonce}">
      *{box-sizing:border-box}body{display:grid;min-height:100dvh;margin:0;padding:1rem;place-items:center;
        font:1rem/1.5 system-ui,sans-serif;background:#f4f6fb;color:#19243a}
      main{width:min(100%,29rem);padding:clamp(1.25rem,6vw,2rem);background:#fff;border:1px solid #dfe4f0;border-radius:1.25rem;
        box-shadow:0 12px 35px #19243a14}h1{font-size:clamp(1.5rem,5vw,1.9rem);line-height:1.2;letter-spacing:-.02em;margin:0}
      dl{display:grid;gap:.8rem;margin:1.25rem 0;padding:1rem;background:#f4f6fb;border-radius:.75rem}
      dt{font-size:.875rem;color:#42506a}dd{font-weight:600;overflow-wrap:anywhere;margin:0}
      form{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center}button{background:#4338ca;color:#fff;border:0;border-radius:.625rem;
        padding:.625rem 1rem;font:inherit;font-weight:600;cursor:pointer}a{color:#3730a3;padding:.5rem}*:focus-visible{outline:2px solid #4338ca;outline-offset:3px}
    </style></head><body><main><h1>${title}</h1>${content}</main></body></html>`
  return new Response(String(document), { status: details ? 200 : 410,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } })
}
