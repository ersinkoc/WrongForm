import { parseExpression, resolveText } from '@wrongform/plugin-sdk/client'
import type { Text } from '@wrongform/plugin-sdk/client'
import { Field, Input, Select } from '@wrongform/ui'
import { useState } from 'react'

export const settingsText = {
  en: {
    content: 'Content', level: 'Heading level', style: 'Text style', bold: 'Bold', italic: 'Italic', size: 'Size (pt)',
    color: 'Text color', align: 'Alignment', start: 'Start', center: 'Center', end: 'End', justify: 'Justify',
    field: 'Form field', fields: 'Form fields', select: 'Choose', display: 'Display', withLabel: 'Label and value', value: 'Value only',
    columns: 'Columns', column: 'Column', width: 'Width', widthPct: 'Width (%)', height: 'Height (mm)', widthMm: 'Width (mm)',
    imageSource: 'Image source', logo: 'Organization logo', hide: 'None', signature: 'Signature field',
    verification: 'Document verification', expression: 'Expression', invalid: 'Enter a valid WFX expression.',
    header: 'Column heading', total: 'Total label', addColumn: 'Add column', addTotal: 'Add total', remove: 'Remove',
    condition: 'Condition', repeat: 'Repeat source', label: 'Label', font: 'Typeface', sans: 'Sans serif', serif: 'Serif',
    mono: 'Monospace', lineHeight: 'Line height', accent: 'Accent color', typography: 'Typography', reset: 'Reset text style',
    variable: 'Insert variable', submissionNumber: 'Response number', submissionStatus: 'Response status', submissionDate: 'Response date',
    formTitle: 'Form title', page: 'Page number', pages: 'Page count',
    extensionUnavailable: 'This block editor is unavailable.', invalidProperties: 'Check the block settings.',
    loadingImages: 'Loading workspace images…', imagesUnavailable: 'Workspace images could not be loaded.', removeEmptyColumn: 'Remove last empty column',
  },
  tr: {
    content: 'İçerik', level: 'Başlık seviyesi', style: 'Metin stili', bold: 'Kalın', italic: 'İtalik', size: 'Boyut (pt)',
    color: 'Metin rengi', align: 'Hizalama', start: 'Başlangıç', center: 'Orta', end: 'Son', justify: 'İki yana',
    field: 'Form alanı', fields: 'Form alanları', select: 'Seç', display: 'Görünüm', withLabel: 'Etiket ve değer', value: 'Yalnız değer',
    columns: 'Sütunlar', column: 'Sütun', width: 'Genişlik', widthPct: 'Genişlik (%)', height: 'Yükseklik (mm)', widthMm: 'Genişlik (mm)',
    imageSource: 'Görsel kaynağı', logo: 'Kuruluş logosu', hide: 'Yok', signature: 'İmza alanı',
    verification: 'Belge doğrulama', expression: 'İfade', invalid: 'Geçerli bir WFX ifadesi girin.',
    header: 'Sütun başlığı', total: 'Toplam etiketi', addColumn: 'Sütun ekle', addTotal: 'Toplam ekle', remove: 'Kaldır',
    condition: 'Koşul', repeat: 'Tekrar kaynağı', label: 'Etiket', font: 'Yazı tipi', sans: 'Tırnaksız', serif: 'Tırnaklı',
    mono: 'Sabit aralıklı', lineHeight: 'Satır aralığı', accent: 'Vurgu rengi', typography: 'Tipografi', reset: 'Metin stilini sıfırla',
    variable: 'Yer tutucu ekle', submissionNumber: 'Yanıt numarası', submissionStatus: 'Yanıt durumu', submissionDate: 'Yanıt tarihi',
    formTitle: 'Form başlığı', page: 'Sayfa numarası', pages: 'Toplam sayfa',
    extensionUnavailable: 'Bu blok düzenleyicisi kullanılamıyor.', invalidProperties: 'Blok ayarlarını kontrol edin.',
    loadingImages: 'Çalışma alanı görselleri yükleniyor…', imagesUnavailable: 'Çalışma alanı görselleri yüklenemedi.', removeEmptyColumn: 'Sondaki boş sütunu kaldır',
  },
} as const
export type SettingsText = (typeof settingsText)[keyof typeof settingsText]

export function TextSetting({ label, value, locale, defaultLocale, change }: {
  readonly label: string; readonly value: Text; readonly locale: string; readonly defaultLocale: string
  readonly change: (value: Text) => void
}) {
  const text = resolveText(value, locale, defaultLocale)
  return <Field label={label}>{props => <Input {...props} value={text}
    onChange={event => change({ ...value, [locale]: event.currentTarget.value })} />}</Field>
}

export function NumberSetting({ label, value, min, max, step = 1, change }: {
  readonly label: string; readonly value: number; readonly min: number; readonly max: number; readonly step?: number
  readonly change: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return <Field label={label}>{props => <Input {...props} type="number" min={min} max={max} step={step} value={draft ?? value}
    onChange={event => setDraft(event.currentTarget.value)} onBlur={event => {
      const updated = event.currentTarget.valueAsNumber
      setDraft(null)
      if (Number.isFinite(updated) && updated >= min && updated <= max && updated !== value) change(updated)
    }} onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
    }} />}</Field>
}

export function ColorSetting({ label, value, change }: {
  readonly label: string; readonly value: string; readonly change: (value: string) => void
}) {
  return <Field label={label}>{props => <div className="flex items-center gap-2">
    <Input {...props} type="color" className="w-12 p-1" value={value} onChange={event => change(event.currentTarget.value)} />
    <span aria-hidden="true" className="font-mono text-xs text-(--wf-color-muted)">{value}</span>
  </div>}</Field>
}

export function ExpressionSetting({ label, value, change, invalid }: {
  readonly label: string; readonly value: string; readonly change: (value: string) => void; readonly invalid: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const input = draft ?? value
  const valid = parseExpression(input).success
  function save() {
    if (!valid) return
    setDraft(null)
    if (input !== value) change(input)
  }
  return <Field label={label} error={!valid ? invalid : undefined}>{props => <Input {...props} value={input} dir="ltr" spellCheck={false}
    onChange={event => setDraft(event.currentTarget.value)} onBlur={save} onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
    }} />}</Field>
}

const directions = ['start', 'center', 'end'] as const
type Align = (typeof directions)[number]
type AlignmentProps = { readonly copy: SettingsText } & (
  { readonly justify?: false; readonly value?: Align | undefined; readonly change: (value: Align) => void } |
  { readonly justify: true; readonly value?: Align | 'justify' | undefined; readonly change: (value: Align | 'justify') => void }
)
export function AlignmentSetting(props: AlignmentProps) {
  const { copy, value } = props
  const options = props.justify ? [...directions, 'justify'] as const : directions
  return <Field label={copy.align}>{control => <Select triggerProps={control} value={value ?? 'start'}
    options={options.map(item => ({ value: item, label: copy[item] }))}
    onValueChange={next => {
      const selected = directions.find(item => item === next)
      if (selected) props.change(selected)
      else if (props.justify && next === 'justify') props.change(next)
    }} />}</Field>
}
