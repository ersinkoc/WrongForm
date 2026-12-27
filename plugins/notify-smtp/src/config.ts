import { v } from '@oxog/vld'

const relay = v.string().max(2048).refine(value => {
  const url = URL.parse(value)
  return url !== null && ['smtp:', 'smtps:'].includes(url.protocol) && Boolean(url.hostname) &&
    !url.username && !url.password && (url.pathname === '' || url.pathname === '/') && !/[?#]/u.test(url.href)
}, 'Expected an SMTP relay without credentials.')
const sender = v.string().trim().min(1).max(320).refine(value => !/[\r\n\0]/u.test(value), 'Expected an SMTP sender.')
const username = v.string().trim().min(1).max(254)

const override = v.strictObject({
  relay, from: sender, username: username.exactOptional(),
}).refine(value => value.username === undefined || URL.parse(value.relay)?.protocol === 'smtps:', 'SMTP credentials require SMTPS.')

export const tenantSmtpConfig = v.strictObject({
  smtp: override.meta({ title: 'Organization mail server',
    'x-wrongform-label': { en: 'Organization mail server', tr: 'Kuruluşun e-posta sunucusu' },
    'x-wrongform-help': {
      en: 'Set this on the Notifications page. Without it, emails use the mail server of the installation.',
      tr: 'Bunu Bildirimler sayfasından ayarlayın. Boşsa e-postalar kurulumun sunucusundan gider.',
    } }).exactOptional(),
})
