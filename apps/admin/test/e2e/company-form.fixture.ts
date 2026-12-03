import type { FormSchema } from '@wrongform/sdk'

type Node = FormSchema['nodes'][keyof FormSchema['nodes']]
type Field = Extract<Node, { kind: 'field' }>

const fullWidth = { span: 12 } as const
const required = { required: true } as const

function field(id: Field['id'], key: string, type: Field['type'], label: string, props: Field['props'] = {}): Field {
  return { id, key, kind: 'field', type, typeVersion: 1, label: { tr: label }, props, layout: fullWidth, logic: required }
}

export const companyApplicationTitle = 'İş başvurusu demosu'

export const companyApplication = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'tr', locales: ['tr'], mode: 'wizard',
    wizard: { progress: 'steps', allowBack: true, validateOnNext: true, summaryPage: false },
    saveAndResume: { enabled: true, emailLink: true, ttlDays: 7 },
    verification: { email: { nodeKey: 'email', requiredBeforeSubmit: true } },
    notifications: { respondentReceipt: { enabled: true, emailKey: 'email', includeAnswers: false, includePdf: false } },
    limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 },
    statuses: [
      { key: 'new', label: { tr: 'Yeni' }, color: 'blue', final: false },
      { key: 'in_review', label: { tr: 'İncelemede' }, color: 'amber', final: false },
      { key: 'closed', label: { tr: 'Kapalı' }, color: 'gray', final: true },
    ],
    analytics: { enabled: false },
  },
  pages: [
    { id: 'pg_01', title: { tr: 'İletişim' }, description: { tr: 'Bu form örnek iş başvuruları içindir.' },
      children: ['nd_01', 'nd_02', 'nd_03', 'nd_04'], next: [{ when: "experience == 'none'", goto: 'pg_03' }] },
    { id: 'pg_02', title: { tr: 'İş deneyimi' }, children: ['nd_05'] },
    { id: 'pg_03', title: { tr: 'Adres ve CV' }, children: ['nd_08', 'nd_09'] },
    { id: 'pg_04', title: { tr: 'Aydınlatma ve açık rıza' }, children: ['nd_0A', 'nd_0B'] },
  ],
  nodes: {
    nd_01: { ...field('nd_01', 'name', 'core-fields/text', 'Ad ve soyad'), sensitive: true },
    nd_02: { ...field('nd_02', 'email', 'core-fields/email', 'E-posta adresi'), sensitive: true },
    nd_03: { ...field('nd_03', 'identity', 'locale-tr/tckn', 'T.C. kimlik numarası'), sensitive: true },
    nd_04: field('nd_04', 'experience', 'core-fields/radio', 'İş deneyiminiz var mı?', { options: [
      { value: 'yes', label: { tr: 'Var' } }, { value: 'none', label: { tr: 'Yok' } },
    ] }),
    nd_05: {
      id: 'nd_05', key: 'jobs', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1, label: { tr: 'Önceki işler' },
      layout: fullWidth, children: ['nd_06', 'nd_07'],
      props: { min: 1, max: 5, display: 'cards', itemLabel: { tr: 'İş {{ $index + 1 }}' }, addLabel: { tr: 'İş ekle' } },
    },
    nd_06: field('nd_06', 'company', 'core-fields/text', 'Şirket'),
    nd_07: field('nd_07', 'position', 'core-fields/text', 'Pozisyon'),
    nd_08: { ...field('nd_08', 'home_address', 'core-fields/address', 'Adres', { country: 'TR', countries: [], useAddressOptions: true }), sensitive: true },
    nd_09: { ...field('nd_09', 'cv', 'core-fields/file', 'CV', { accept: ['application/pdf'], maxFiles: 1, maxSizeMb: 5 }), sensitive: true },
    nd_0A: {
      id: 'nd_0A', kind: 'display', type: 'core-display/paragraph', typeVersion: 1, layout: fullWidth,
      props: { text: { tr: 'Bu örnek akışta girilen bilgiler yalnızca test başvurusunu incelemek ve iletimi doğrulamak için kullanılır.' } },
    },
    nd_0B: {
      ...field('nd_0B', 'kvkk_explicit_consent', 'core-fields/checkbox', 'Açık rıza seçimi',
        { text: { tr: 'Örnek başvurumun test için işlenmesine açık rıza veriyorum.' } }),
      logic: { required: false },
    },
  },
  variables: [],
  print: {
    paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false,
  },
  submit: {
    confirmation: { kind: 'message', title: { tr: 'Başvurun alındı' }, body: { tr: '' }, showPdfDownload: false, showEditLink: false },
  },
  plugins: {},
} satisfies FormSchema
