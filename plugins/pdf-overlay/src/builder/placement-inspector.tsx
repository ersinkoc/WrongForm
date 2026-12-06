import { exprSchema, parseExpression, printableFieldNodes, resolveText } from '@wrongform/plugin-sdk/client'
import type { PdfOverlayBinding, PdfOverlayPlacementInspectorProps } from '@wrongform/plugin-sdk/client'
import { Field, Input, Select } from '@wrongform/ui'
import { useMemo, useState } from 'react'
import { PlacementTypography } from './placement-typography.js'

const text = {
  en: {
    title: 'Box content', type: 'Content type', none: 'Empty box', field: 'Form field', expr: 'Expression', check: 'Conditional mark',
    image: 'Image', qr: 'QR code', key: 'Field', choose: 'Choose a field', format: 'Format', plain: 'Use field format',
    upper: 'Uppercase', digits: 'Digits only', date: 'Date (DD.MM.YYYY)', expression: 'WFX expression', invalid: 'Enter a valid WFX expression.',
    equals: 'When the field equals', yes: 'True', no: 'False', match: 'Text', matchValue: 'Text to match', mark: 'Mark',
    cross: 'Cross', tick: 'Tick', fill: 'Filled box', qrMode: 'QR content', verify: 'Verification link', noFields: 'No matching printable fields',
  },
  tr: {
    title: 'Kutu içeriği', type: 'İçerik türü', none: 'Boş kutu', field: 'Form alanı', expr: 'İfade', check: 'Koşullu işaret',
    image: 'Görsel', qr: 'QR kodu', key: 'Alan', choose: 'Alan seç', format: 'Biçim', plain: 'Alanın biçimini kullan',
    upper: 'Büyük harf', digits: 'Yalnız rakamlar', date: 'Tarih (GG.AA.YYYY)', expression: 'WFX ifadesi', invalid: 'Geçerli bir WFX ifadesi gir.',
    equals: 'Alan şu değere eşitse', yes: 'Doğru', no: 'Yanlış', match: 'Metin', matchValue: 'Eşleşecek metin', mark: 'İşaret',
    cross: 'Çarpı', tick: 'Onay', fill: 'Dolu kutu', qrMode: 'QR içeriği', verify: 'Doğrulama bağlantısı', noFields: 'Uygun basılabilir alan yok',
  },
} as const

type Draft = {
  kind: PdfOverlayBinding['kind'] | 'none'
  key: string
  format: string
  expression: string
  equals: 'yes' | 'no' | 'text'
  match: string
  mark: Extract<PdfOverlayBinding, { kind: 'check' }>['mark']
  qr: 'verify' | 'expr'
}
const kinds = ['none', 'field', 'expr', 'check', 'image', 'qr'] as const
const equality = ['yes', 'no', 'text'] as const
const marks = ['x', 'check', 'fill'] as const
const qrModes = ['verify', 'expr'] as const
const imageFields = new Set(['core-fields/image', 'core-fields/file', 'core-fields/signature', 'core-fields/drawing'])

function start(binding: PdfOverlayBinding | undefined): Draft {
  return {
    kind: binding?.kind ?? 'none',
    key: binding && 'key' in binding ? binding.key : '',
    format: binding?.kind === 'field' ? binding.format ?? '' : '',
    expression: binding?.kind === 'expr' ? binding.expr : binding?.kind === 'qr' && binding.content !== 'verify' ? binding.content : '',
    equals: binding?.kind === 'check' ? typeof binding.equals === 'string' ? 'text' : binding.equals ? 'yes' : 'no' : 'yes',
    match: binding?.kind === 'check' && typeof binding.equals === 'string' ? binding.equals : '',
    mark: binding?.kind === 'check' ? binding.mark : 'check',
    qr: binding?.kind === 'qr' && binding.content !== 'verify' ? 'expr' : 'verify',
  }
}

function validExpression(value: string) {
  return exprSchema.safeParse(value).success && parseExpression(value).success
}

function resolved(draft: Draft): PdfOverlayBinding | undefined {
  switch (draft.kind) {
    case 'none': return
    case 'field': return draft.key ? { kind: 'field', key: draft.key, ...(draft.format && { format: draft.format }) } : undefined
    case 'image': return draft.key ? { kind: 'image', key: draft.key } : undefined
    case 'check': return draft.key ? { kind: 'check', key: draft.key,
      equals: draft.equals === 'text' ? draft.match : draft.equals === 'yes', mark: draft.mark } : undefined
    case 'expr': return validExpression(draft.expression) ? { kind: 'expr', expr: draft.expression } : undefined
    case 'qr': return draft.qr === 'verify' ? { kind: 'qr', content: 'verify' }
      : draft.expression !== 'verify' && validExpression(draft.expression) ? { kind: 'qr', content: draft.expression } : undefined
  }
}

export function OverlayPlacementInspector({ schema, locale, rect, binding, style, onChange, onStyleChange }: PdfOverlayPlacementInspectorProps) {
  const copy = locale.startsWith('tr') ? text.tr : text.en
  const [draft, setDraft] = useState(() => start(binding))
  const image = draft.kind === 'image'
  const fields = useMemo(() => schema ? printableFieldNodes(schema).filter(field => !image || imageFields.has(field.type))
    .map(field => {
      const label = field.print?.label ?? field.label
      return { value: field.key, label: label ? resolveText(label, locale, schema.settings.defaultLocale) || field.key : field.key }
    }) : [], [image, locale, schema])
  const needsField = draft.kind === 'field' || draft.kind === 'check' || draft.kind === 'image'
  const needsExpression = draft.kind === 'expr' || (draft.kind === 'qr' && draft.qr === 'expr')
  const invalid = draft.expression !== '' && (!validExpression(draft.expression) || (draft.kind === 'qr' && draft.expression === 'verify'))
  function change(values: Partial<Draft>) {
    const next = { ...draft, ...values }
    setDraft(next)
    onChange(resolved(next))
  }
  return <section className="grid gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5" aria-label={copy.title}>
    <h2 className="m-0 text-base font-semibold">{copy.title}</h2>
    <Field label={copy.type}>{control => <Select value={draft.kind} triggerProps={control}
      options={kinds.map(value => ({ value, label: copy[value] }))}
      onValueChange={value => {
        const kind = kinds.find(option => option === value)
        if (kind) change({ kind, key: '', expression: '', qr: 'verify' })
      }} />}</Field>
    {needsField && <Field label={copy.key}>{control => <Select value={draft.key} triggerProps={control}
      options={fields} placeholder={fields.length ? copy.choose : copy.noFields} disabled={!fields.length} onValueChange={key => change({ key })} />}</Field>}
    {draft.kind === 'field' && <Field label={copy.format}>{control => <Select value={draft.format || 'plain'} triggerProps={control}
      options={[{ value: 'plain', label: copy.plain }, { value: 'upper', label: copy.upper }, { value: 'digits', label: copy.digits },
        { value: 'date:dd.MM.yyyy', label: copy.date }]} onValueChange={value => change({ format: value === 'plain' ? '' : value })} />}</Field>}
    {draft.kind === 'check' && <>
      <Field label={copy.equals}>{control => <Select value={draft.equals} triggerProps={control}
        options={[{ value: 'yes', label: copy.yes }, { value: 'no', label: copy.no }, { value: 'text', label: copy.match }]}
        onValueChange={value => {
          const equals = equality.find(option => option === value)
          if (equals) change({ equals })
        }} />}</Field>
      {draft.equals === 'text' && <Field label={copy.matchValue}>{control => <Input {...control} value={draft.match} maxLength={512}
        onChange={event => change({ match: event.currentTarget.value })} />}</Field>}
      <Field label={copy.mark}>{control => <Select value={draft.mark} triggerProps={control}
        options={[{ value: 'x', label: copy.cross }, { value: 'check', label: copy.tick }, { value: 'fill', label: copy.fill }]}
        onValueChange={value => {
          const mark = marks.find(option => option === value)
          if (mark) change({ mark })
        }} />}</Field>
    </>}
    {draft.kind === 'qr' && <Field label={copy.qrMode}>{control => <Select value={draft.qr} triggerProps={control}
      options={[{ value: 'verify', label: copy.verify }, { value: 'expr', label: copy.expr }]}
      onValueChange={value => {
        const qr = qrModes.find(option => option === value)
        if (qr) change({ qr, expression: '' })
      }} />}</Field>}
    {needsExpression && <Field label={copy.expression} error={invalid ? copy.invalid : undefined}>{control => <Input {...control}
      value={draft.expression} spellCheck={false} onChange={event => change({ expression: event.currentTarget.value })} />}</Field>}
    <PlacementTypography locale={locale} rect={rect} kind={draft.kind} style={style} onChange={onStyleChange} />
  </section>
}
