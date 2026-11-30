import { newId } from './ids.js'
import type { FormSchema, Locale } from './types.js'

const labels = {
  tr: { new: 'Yeni', in_review: 'İncelemede', closed: 'Kapalı', thanks: 'Teşekkürler' },
  en: { new: 'New', in_review: 'In review', closed: 'Closed', thanks: 'Thank you' },
}

export function emptySchema(locale: Locale): FormSchema {
  const copy = locale.split('-')[0] === 'tr' ? labels.tr : labels.en
  return {
    schemaVersion: 1,
    settings: {
      defaultLocale: locale,
      locales: [locale],
      mode: 'single',
      saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
      limits: { onePer: 'none' },
      antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 },
      statuses: [
        { key: 'new', label: { [locale]: copy.new }, color: 'blue', final: false },
        { key: 'in_review', label: { [locale]: copy.in_review }, color: 'amber', final: false },
        { key: 'closed', label: { [locale]: copy.closed }, color: 'gray', final: true },
      ],
      analytics: { enabled: false },
    },
    pages: [{ id: newId('pg'), children: [] }],
    nodes: {},
    variables: [],
    print: {
      paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
      showEmpty: false, showQr: false,
    },
    submit: {
      confirmation: { kind: 'message', title: { [locale]: copy.thanks }, body: { [locale]: '' }, showPdfDownload: false, showEditLink: false },
    },
    plugins: {},
  }
}
