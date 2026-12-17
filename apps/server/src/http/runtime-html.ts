import { resolveText } from '@wrongform/kernel'
import { html } from 'hono/html'
import type { AccessLinkResolution } from '../services/links/access-link.js'
import { selectRuntimeLocale } from '../services/links/runtime-locale.js'
import type { HttpRequest } from './route.js'

const messages = {
  en: {
    notFound: 'Form link not found',
    check: 'Check the address or ask the person who shared it for a new link.',
    closed: 'This form is closed',
    form_closed: 'This form is not accepting responses right now.',
    paused: 'This link is currently paused.',
    revoked: 'This link is no longer available.',
    not_open: 'This link is not open yet.',
    expired: 'This link has expired.',
    limit_reached: 'This link has reached its response limit.',
    preparing: 'The form is published. The response page is being prepared.',
  },
  tr: {
    notFound: 'Form bağlantısı bulunamadı',
    check: 'Adresi kontrol et veya paylaşan kişiden yeni bir bağlantı iste.',
    closed: 'Bu form kapalı',
    form_closed: 'Bu form şu anda yanıt almıyor.',
    paused: 'Bu bağlantı şu anda duraklatılmış.',
    revoked: 'Bu bağlantı artık kullanılamıyor.',
    not_open: 'Bu bağlantı henüz açılmadı.',
    expired: 'Bu bağlantının süresi doldu.',
    limit_reached: 'Bu bağlantı yanıt sınırına ulaştı.',
    preparing: 'Form yayımlandı. Yanıt sayfası hazırlanıyor.',
  },
} as const

export function renderRuntimeLink(event: HttpRequest, result: AccessLinkResolution): Promise<Response> {
  const { request } = event
  const available = result.kind === 'open' ? result.form.schema.settings : result.kind === 'closed' && result.locale
    ? { locales: result.locales ?? [result.locale], defaultLocale: result.locale } : { locales: ['en', 'tr'], defaultLocale: 'en' }
  const locale = selectRuntimeLocale({ ...available, requested: new URL(request.url).searchParams.get('lang'),
    acceptLanguage: request.headers.get('accept-language') })
  const language = locale.toLowerCase().split('-')[0] === 'tr' ? 'tr' : 'en'
  const copy = messages[language]
  const title = result.kind === 'open' ? result.form.title : result.kind === 'closed' ? copy.closed : copy.notFound
  const custom = result.kind === 'closed' && result.message ? resolveText(result.message, locale, available.defaultLocale) : ''
  const bodyLanguage = custom && result.kind === 'closed' && result.message
    ? (Object.hasOwn(result.message, locale) ? locale : available.defaultLocale) : language
  const message = result.kind === 'open' ? copy.preparing : result.kind === 'closed' ? custom || copy[result.reason] : copy.check
  const status = result.kind === 'open' ? 200 : result.kind === 'closed' ? 410 : 404
  return renderNotice(event, { language, title, bodyLanguage, message, status })
}

export function renderRuntimeResumeUnavailable(event: HttpRequest, status: 404 | 410 | 503): Promise<Response> {
  const language = selectRuntimeLocale({ locales: ['en', 'tr'], defaultLocale: 'en', requested: null,
    acceptLanguage: event.request.headers.get('accept-language') }) === 'tr' ? 'tr' : 'en'
  const title = language === 'tr' ? 'Devam bağlantısı açılamadı' : 'Resume link unavailable'
  const message = status === 410 ? messages[language].form_closed : status === 503
    ? (language === 'tr' ? 'Biraz sonra yeniden deneyin.' : 'Try again in a moment.')
    : (language === 'tr' ? 'Bu bağlantının süresi dolmuş veya bağlantı daha önce kullanılmış olabilir.'
      : 'This link may have expired or already been used.')
  return renderNotice(event, { language, title, bodyLanguage: language, message, status })
}

export function renderRuntimeEditUnavailable(event: HttpRequest, status: 404 | 503): Promise<Response> {
  const language = selectRuntimeLocale({ locales: ['en', 'tr'], defaultLocale: 'en', requested: null,
    acceptLanguage: event.request.headers.get('accept-language') }) === 'tr' ? 'tr' : 'en'
  const title = language === 'tr' ? 'Düzenleme bağlantısı açılamadı' : 'Editing link unavailable'
  const message = status === 503
    ? (language === 'tr' ? 'Biraz sonra yeniden deneyin.' : 'Try again in a moment.')
    : (language === 'tr' ? 'Bağlantınızın süresi dolmuş olabilir.' : 'Your editing link may have expired.')
  return renderNotice(event, { language, title, bodyLanguage: language, message, status })
}

export function renderCheckoutReturn(event: HttpRequest): Promise<Response> {
  const language = selectRuntimeLocale({ locales: ['en', 'tr'], defaultLocale: 'en', requested: null,
    acceptLanguage: event.request.headers.get('accept-language') }) === 'tr' ? 'tr' : 'en'
  return renderNotice(event, { language, bodyLanguage: language, status: 200,
    title: language === 'tr' ? 'Formunuza dönün' : 'Return to your form',
    message: language === 'tr' ? 'Yanıtınızı tamamlamak için formun açık olduğu sekmeye dönün.'
      : 'Go back to the tab where your form is open to finish sending your response.' })
}

async function renderNotice({ cspNonce }: HttpRequest, { language, title, bodyLanguage, message, status }: {
  readonly language: string
  readonly title: string
  readonly bodyLanguage: string
  readonly message: string
  readonly status: number
}): Promise<Response> {
  const body = await html`<!doctype html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style nonce="${cspNonce}">
    :root { color-scheme: light; font-family: system-ui, sans-serif; color: #17233c; background: #f3f6fc; }
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 1.25rem; }
    main { width: min(100%, 33rem); padding: clamp(1.5rem, 6vw, 3rem); background: #fff; border: 1px solid #dfe6f2;
      border-radius: 1.25rem; box-shadow: 0 1.5rem 5rem #18244713; overflow-wrap: anywhere; }
    h1 { margin: 0; font-size: clamp(1.75rem, 5vw, 2.5rem); line-height: 1.12; letter-spacing: -.035em; }
    p { margin: .875rem 0 0; color: #465777; line-height: 1.6; white-space: pre-wrap; }
  </style>
</head>
<body><main><h1>${title}</h1><p lang="${bodyLanguage}">${message}</p></main></body>
</html>`
  return new Response(body.toString(), {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  })
}
