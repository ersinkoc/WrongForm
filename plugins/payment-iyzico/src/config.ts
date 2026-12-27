import { v } from '@oxog/vld'

export const iyzicoConfig = v.strictObject({
  mode: v.enum(['sandbox', 'live']).meta({ title: 'iyzico account mode',
    'x-wrongform-label': { en: 'iyzico account mode', tr: 'iyzico hesap modu' },
    'x-wrongform-options': { sandbox: { en: 'Sandbox', tr: 'Sandbox' }, live: { en: 'Live', tr: 'Canlı' } } }).default('sandbox'),
  language: v.enum(['tr', 'en']).meta({ title: 'Checkout language',
    'x-wrongform-label': { en: 'Checkout language', tr: 'Ödeme sayfası dili' },
    'x-wrongform-options': { tr: { en: 'Turkish', tr: 'Türkçe' }, en: { en: 'English', tr: 'İngilizce' } } }).default('tr'),
})

export type IyzicoConfig = v.infer<typeof iyzicoConfig>
