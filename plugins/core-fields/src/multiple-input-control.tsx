import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Input } from '@wrongform/ui'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { NumberControl } from './number-control.js'
import { rowAnswer, visibleRows } from './types/multiple-input.js'
import type { InputRows, MultipleNumberProps, MultipleTextProps } from './types/multiple-input.js'

export interface RowControl<Row, Answer> {
  readonly row: Row
  readonly answer: Answer | null
  readonly change: (answer: Answer | null) => void
  readonly ids: FieldRendererProps<unknown, unknown>['ids']
  readonly control: NonNullable<FieldRendererProps<unknown, unknown>['control']>
}

function InputRowsControl<Row extends MultipleTextProps['rows'][number], Answer>({ field, children }: {
  readonly field: FieldRendererProps<{ rows: Row[] }, InputRows<Answer>>
  readonly children: (control: RowControl<Row, Answer>) => ReactNode
}) {
  const { ids, props, state, locale, value, mode } = field
  const editable = mode === 'fill' && state.enabled && !state.readonly
  const rows = mode === 'design' ? props.rows : visibleRows(props.rows, state.expressionProps)
  return <div id={ids.input} role="group" aria-labelledby={ids.label} aria-describedby={field.control?.['aria-describedby']}
    style={{ display: 'grid', gap: 'var(--wf-space-3)', minInlineSize: 0 }} onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }}>
    {rows.map(row => {
      const input = `${ids.input}-${row.value}`
      const invalid = state.issues.some(issue => issue.path.at(-1) === row.value)
      return <div key={row.value} data-input-row style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--wf-space-1) var(--wf-space-3)', minInlineSize: 0 }}>
        <label id={`${input}-label`} htmlFor={input} style={{ flex: '1 1 10rem', minInlineSize: 0, overflowWrap: 'anywhere' }}>
          {resolveText(row.label, locale, 'en') || row.value}{row.required && <span aria-hidden="true"> *</span>}
        </label>
        <div style={{ flex: '2 1 12rem', minInlineSize: 0 }}>
          {children({ row, answer: rowAnswer(value, row.value), ids: { ...ids, input, label: `${input}-label` },
            control: { required: row.required, ...(invalid && { 'aria-invalid': true }) },
            change: answer => { if (editable) field.onChange({ ...value, [row.value]: answer }) } })}
        </div>
      </div>
    })}
  </div>
}

export function RowText({ field, maxLength, answer, change, ids, control }: Omit<RowControl<unknown, string>, 'row'> & {
  readonly field: Pick<FieldRendererProps<unknown, unknown>, 'state' | 'mode'>
  readonly maxLength: number | undefined
}) {
  // Normalization turns a blank answer into null, so keep what is being typed until the input loses focus.
  const [draft, setDraft] = useState<string | null>(null)
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  return <Input {...control} id={ids.input} type="text" maxLength={maxLength} disabled={!field.state.enabled} readOnly={!editable}
    value={(editable ? draft : null) ?? answer ?? ''} onBlur={() => setDraft(null)} onChange={event => {
      if (!editable) return
      setDraft(event.currentTarget.value)
      change(event.currentTarget.value)
    }} />
}

export function MultipleTextControl(field: FieldRendererProps<MultipleTextProps, InputRows<string>>) {
  return <InputRowsControl field={field}>{({ row, ...control }) => <RowText {...control} field={field} maxLength={row.maxLength} />}</InputRowsControl>
}

export function MultipleNumberControl(field: FieldRendererProps<MultipleNumberProps, InputRows<number>>) {
  return <InputRowsControl field={field}>{({ row, answer, change, ids, control }) => <NumberControl {...field} ids={ids} control={control}
    props={{ thousandsSeparator: false, min: row.min, max: row.max, decimals: row.decimals, unit: row.unit }}
    value={answer} onChange={change} onBlur={() => {}} />}</InputRowsControl>
}
