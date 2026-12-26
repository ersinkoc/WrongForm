import { exprSchema, parseExpression, printableFieldNodes, resolveText } from '@wrongform/plugin-sdk/client'
import type { PdfOverlayAcroBinding, PdfOverlayAcroFormEditorProps } from '@wrongform/plugin-sdk/client'
import { Button, Field, Input, Select } from '@wrongform/ui'
import { useMemo, useState } from 'react'

const text = {
  en: {
    title: 'Fillable fields', readOnly: 'Read only', unsupported: 'Unsupported field type',
    none: 'Leave unbound', expression: 'Use WFX expression', expressionLabel: 'WFX expression', invalid: 'Enter a valid WFX expression.',
    suggestion: 'Suggested field', apply: 'Use suggestion', options: 'PDF choices', when: 'Check when the field equals',
    yes: 'True', no: 'False', match: 'Text', matchValue: 'Text to match',
  },
  tr: {
    title: 'Doldurulabilir alanlar', readOnly: 'Salt okunur', unsupported: 'Desteklenmeyen alan türü',
    none: 'Bağlama', expression: 'WFX ifadesi kullan', expressionLabel: 'WFX ifadesi', invalid: 'Geçerli bir WFX ifadesi gir.',
    suggestion: 'Önerilen form alanı', apply: 'Öneriyi kullan', options: 'PDF seçenekleri', when: 'Alan şu değere eşitse işaretle',
    yes: 'Doğru', no: 'Yanlış', match: 'Metin', matchValue: 'Eşleşecek metin',
  },
} as const

type Copy = (typeof text)[keyof typeof text]
type AcroField = PdfOverlayAcroFormEditorProps['fields'][number]
const none = 'binding:none'
const wfx = 'binding:expression'

export function OverlayAcroFormEditor({ fields, schema, locale, bindings, onChange }: PdfOverlayAcroFormEditorProps) {
  const copy = locale.startsWith('tr') ? text.tr : text.en
  const candidates = useMemo(() => schema ? printableFieldNodes(schema).map(node => {
    const label = node.print?.label ?? node.label
    return { value: node.key, label: label ? resolveText(label, locale, schema.settings.defaultLocale) || node.key : node.key }
  }) : [], [locale, schema])
  return <details className="min-w-0 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface)">
    <summary className="cursor-pointer rounded-2xl px-5 py-4 text-sm font-semibold">{copy.title}</summary>
    <div className="divide-y divide-(--wf-color-control-border)/50 px-5 pb-2">
      {fields.map(field => <AcroMappingRow key={field.name} field={field} copy={copy} candidates={candidates} binding={bindings.get(field.name)}
        onChange={binding => onChange(field.name, binding)} />)}
    </div>
  </details>
}

function AcroMappingRow({ field, copy, candidates, binding, onChange }: {
  readonly field: AcroField
  readonly copy: Copy
  readonly candidates: readonly { readonly value: string; readonly label: string }[]
  readonly binding: PdfOverlayAcroBinding | undefined
  readonly onChange: (binding: PdfOverlayAcroBinding | undefined) => void
}) {
  const [expressionMode, setExpressionMode] = useState(binding?.kind === 'expr')
  const [expression, setExpression] = useState(binding?.kind === 'expr' ? binding.expr : '')
  if (field.readOnly || field.kind === 'unsupported') return <div className="grid gap-1 py-3">
    <strong className="break-all text-sm font-medium">{field.name}</strong>
    <span className="text-xs text-(--wf-color-muted)">{field.readOnly ? copy.readOnly : copy.unsupported}</span>
  </div>

  const checkbox = field.kind === 'checkbox'
  const value = expressionMode ? wfx : binding && 'key' in binding ? binding.key : none
  const suggestion = candidates.find(candidate => candidate.value === field.suggestedKey)
  const options = [{ value: none, label: copy.none }, ...(!checkbox ? [{ value: wfx, label: copy.expression }] : []), ...candidates]
  const valid = exprSchema.safeParse(expression).success && parseExpression(expression).success
  function map(key: string) {
    setExpressionMode(false)
    setExpression('')
    onChange(checkbox ? { kind: 'check', key, equals: true, mark: 'check' } : { kind: 'field', key })
  }
  return <div className="grid min-w-0 gap-2 py-3">
    <Field className="break-all" label={field.name}>{control => <Select value={value} triggerProps={control} options={options}
      onValueChange={choice => {
        if (choice === none || choice === wfx) {
          setExpressionMode(choice === wfx)
          setExpression('')
          onChange(undefined)
        } else if (candidates.some(candidate => candidate.value === choice)) map(choice)
      }} />}</Field>
    {suggestion && suggestion.value !== value && <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 break-words text-xs text-(--wf-color-muted)">{copy.suggestion} <strong>{suggestion.label}</strong></span>
      <Button variant="ghost" aria-label={`${copy.apply} ${field.name}`} onClick={() => map(suggestion.value)}>{copy.apply}</Button>
    </div>}
    {expressionMode && <Field label={copy.expressionLabel} error={expression && !valid ? copy.invalid : undefined}>{control =>
      <Input {...control} spellCheck={false} value={expression} onChange={event => {
        const expr = event.currentTarget.value
        setExpression(expr)
        onChange(exprSchema.safeParse(expr).success && parseExpression(expr).success ? { kind: 'expr', expr } : undefined)
      }} />}</Field>}
    {binding?.kind === 'check' && <CheckboxMatch binding={binding} copy={copy} onChange={onChange} />}
    {field.options?.length ? <details className="text-sm text-(--wf-color-muted)">
      <summary className="cursor-pointer text-xs">{copy.options}</summary>
      <p className="m-0 break-words py-1 text-xs">{field.options.join(' · ')}</p>
    </details> : null}
  </div>
}

function CheckboxMatch({ binding, copy, onChange }: {
  readonly binding: Extract<PdfOverlayAcroBinding, { kind: 'check' }>
  readonly copy: Copy
  readonly onChange: (binding: PdfOverlayAcroBinding) => void
}) {
  const match = typeof binding.equals === 'string'
  return <>
    <Field label={copy.when}>{control => <Select value={match ? 'text' : binding.equals ? 'yes' : 'no'}
      triggerProps={control} options={[{ value: 'yes', label: copy.yes }, { value: 'no', label: copy.no }, { value: 'text', label: copy.match }]}
      onValueChange={choice => onChange({ ...binding, equals: choice === 'text' ? '' : choice === 'yes' })} />}</Field>
    {match && <Field label={copy.matchValue}>{control => <Input {...control} maxLength={512} value={String(binding.equals)}
      onChange={event => onChange({ ...binding, equals: event.currentTarget.value })} />}</Field>}
  </>
}
