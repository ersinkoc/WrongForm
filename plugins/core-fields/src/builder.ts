import { defineBuilder } from '@wrongform/plugin-sdk/client'
import { registerCoreFields } from './register.js'

export default defineBuilder(ctx => {
  registerCoreFields(ctx)
  ctx.palette.add({ type: 'core-fields/text', group: 'basic', keywords: ['name', 'metin', 'isim'] })
  ctx.palette.add({ type: 'core-fields/textarea', group: 'basic', keywords: ['notes', 'description', 'not', 'açıklama'] })
  ctx.palette.add({ type: 'core-fields/number', group: 'basic', keywords: ['number', 'quantity', 'sayı', 'miktar'] })
  ctx.palette.add({ type: 'core-fields/rating', group: 'choice', keywords: ['rate', 'stars', 'derecelendirme'] })
  ctx.palette.add({ type: 'core-fields/radio', group: 'choice', keywords: ['radio', 'option', 'choice', 'tek seçim'] })
  ctx.palette.add({ type: 'core-fields/select', group: 'choice', keywords: ['select', 'dropdown', 'menu', 'açılır liste'] })
  ctx.palette.add({ type: 'core-fields/checkboxes', group: 'choice', keywords: ['checkbox', 'multiple choice', 'çoklu seçim'] })
  ctx.palette.add({ type: 'core-fields/multiselect', group: 'choice', keywords: ['multiselect', 'select', 'çoklu açılır liste'] })
  ctx.palette.add({ type: 'core-fields/matrix', group: 'choice', keywords: ['grid', 'matrix', 'rows', 'matris', 'tablo', 'satır'] })
  ctx.palette.add({ type: 'core-fields/scale', group: 'choice', keywords: ['score', 'NPS', 'puan', 'ölçek'] })
  ctx.palette.add({ type: 'core-fields/time', group: 'date', keywords: ['time', 'hour', 'saat'] })
  ctx.palette.add({ type: 'core-fields/date', group: 'date', keywords: ['calendar', 'day', 'takvim', 'tarih'] })
  ctx.palette.add({ type: 'core-fields/daterange', group: 'date', keywords: ['range', 'period', 'aralık', 'dönem'] })
  ctx.palette.add({ type: 'core-fields/url', group: 'basic', keywords: ['url', 'link', 'website', 'bağlantı', 'adres'] })
  ctx.palette.add({ type: 'core-fields/email', group: 'basic', keywords: ['email', 'mail', 'e-posta', 'adres'] })
  ctx.palette.add({ type: 'core-fields/phone', group: 'basic', keywords: ['phone', 'telephone', 'mobile', 'telefon', 'numara'] })
  ctx.palette.add({ type: 'core-fields/toggle', group: 'choice', keywords: ['switch', 'yes', 'no', 'aç', 'kapat', 'anahtar'] })
  ctx.palette.add({ type: 'core-fields/checkbox', group: 'choice', keywords: ['checkbox', 'consent', 'agreement', 'onay', 'koşullar'] })
})
