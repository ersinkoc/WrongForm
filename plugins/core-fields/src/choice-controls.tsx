import type { FieldRendererProps, Option } from '@wrongform/plugin-sdk/client'
import { CheckboxGroup, CloseIcon, Combobox, IconButton, Input, MultiSelect, RadioGroup, Select } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { hasDynamicChoices } from './types/choice.js'
import type { OptionSearchProps } from './types/choice.js'
import type { CheckboxesProps } from './types/checkboxes.js'
import type { MatrixProps, MatrixValue } from './types/matrix.js'
import type { MultipleChoiceProps } from './types/multiple-choice.js'
import type { RadioProps } from './types/radio.js'
import type { SelectProps } from './types/select.js'
import { visibleItems } from './types/visible-items.js'

export function choices(options: readonly Pick<Option, 'value' | 'label'>[], locale: string) {
  return options.map(({ value, label }) => ({
    value,
    label: (Object.hasOwn(label, locale) ? label[locale] : undefined) || label.en || Object.values(label).find(text => text.trim()) || value,
  }))
}

function currentChoices(field: Pick<FieldRendererProps<OptionSearchProps, unknown>, 'state' | 'props' | 'locale'>) {
  return choices(field.state.options ?? (hasDynamicChoices(field.props) ? [] : field.props.options), field.locale)
}

function DatasetSearch({ props, searchDatasetOptions, t }: Pick<FieldRendererProps<OptionSearchProps, unknown>, 'props' | 'searchDatasetOptions' | 't'>) {
  if (props.optionsSource?.kind !== 'dataset' || !searchDatasetOptions) return null
  const label = t('form.searchOptions')
  return <Input type="search" aria-label={label} placeholder={label} maxLength={100}
    onChange={event => searchDatasetOptions(event.currentTarget.value)} />
}

export function RadioControl(field: FieldRendererProps<RadioProps, string>) {
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  const options = currentChoices(field)
  return <><DatasetSearch {...field} /><RadioGroup {...field.control} id={field.ids.input} aria-labelledby={field.ids.label}
    disabled={!editable} value={field.value ?? ''} options={options} columns={field.props.columns}
    onValueChange={value => { if (editable) field.onChange(value) }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }} /></>
}

export function CheckboxesControl(field: FieldRendererProps<CheckboxesProps, string[]>) {
  const { ids, props, state } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const selection = field.value ?? []
  const options = multipleChoices(currentChoices(field), selection, props.maxSelected, editable)
  return <><DatasetSearch {...field} /><CheckboxGroup id={ids.input} aria-labelledby={ids.label} aria-describedby={field.control?.['aria-describedby']}
    aria-invalid={field.control?.['aria-invalid']} options={options} value={selection} columns={props.columns}
    onValueChange={value => { if (editable) field.onChange(value) }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }} /></>
}

function answeredCells(value: MatrixValue): string[] {
  return Object.entries(value).flatMap(([row, answer]) => [answer].flat().map(column => JSON.stringify([row, column])))
}

/** Tells whether the latest change of the visible rows or columns took answers away. An edit or their return clears the notice. */
function useRemovedAnswers(shown: string, value: MatrixValue): boolean {
  const cells = answeredCells(value)
  const answers = cells.join()
  const [last, setLast] = useState({ shown, answers, cells, removed: false })
  if (last.shown !== shown || last.answers !== answers) {
    setLast({ shown, answers, cells, removed: last.shown !== shown && last.cells.some(cell => !cells.includes(cell)) })
  }
  return last.removed
}

export function MatrixControl(field: FieldRendererProps<MatrixProps, MatrixValue>) {
  const { ids, props, state, locale, t } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const design = field.mode === 'design'
  const visibleColumns = design ? props.columns : visibleItems('columns', props.columns, state.expressionProps)
  const visibleRows = design ? props.rows : visibleColumns.length ? visibleItems('rows', props.rows, state.expressionProps) : []
  const columns = choices(visibleColumns, locale).map(option => ({ ...option, disabled: !editable }))
  const value = field.value ?? {}
  const removed = useRemovedAnswers(JSON.stringify([visibleRows, visibleColumns].map(items => items.map(item => item.value))), value)

  function answer(row: string, selection: string | string[]) {
    if (!editable) return
    const updated = new Map(Object.entries(value))
    if (selection.length) updated.set(row, selection)
    else updated.delete(row)
    field.onChange(Object.fromEntries(updated))
  }

  return <div id={ids.input} role="group" aria-labelledby={ids.label} aria-describedby={field.control?.['aria-describedby']}
    aria-invalid={field.control?.['aria-invalid']} style={{ display: 'grid', gap: 'var(--wf-space-2)', minInlineSize: 0 }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }}>
    {choices(visibleRows, locale).map(({ value: row, label }) => {
      const labelId = `${ids.input}-row-${props.rows.findIndex(item => item.value === row)}`
      const selected = Object.hasOwn(value, row) ? value[row] : undefined
      return <div key={row} data-matrix-row style={{
        display: 'grid', minInlineSize: 0, gap: 'var(--wf-space-2)', padding: 'var(--wf-space-3)',
        border: '1px solid var(--wf-color-border)', borderRadius: 'var(--wf-radius)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--wf-space-2)' }}>
          <strong id={labelId} style={{ overflowWrap: 'anywhere' }}>{label}</strong>
          {!props.multiple && editable && typeof selected === 'string' && selected && <IconButton
            label={t('form.clearMatrixRow', { row: label })} onClick={event => {
              const focus = event.currentTarget.closest('[data-matrix-row]')?.querySelector<HTMLButtonElement>('button[role="radio"]')
              focus?.focus()
              answer(row, '')
            }}><CloseIcon width={16} height={16} /></IconButton>}
        </div>
        {props.multiple
          ? <CheckboxGroup aria-labelledby={labelId} options={columns} value={Array.isArray(selected) ? selected : []}
            columns={Math.min(columns.length, 4)} onValueChange={selection => answer(row, selection)} />
          : <RadioGroup orientation="horizontal" appearance="buttons" aria-labelledby={labelId} options={columns}
            value={typeof selected === 'string' ? selected : ''} disabled={!editable} onValueChange={selection => answer(row, selection)} />}
      </div>
    })}
    {field.mode === 'fill' && <small role="status" style={{ color: 'var(--wf-color-muted)' }}>{removed && t('form.matrixAnswersRemoved')}</small>}
  </div>
}

export function multipleChoices(options: ReturnType<typeof choices>, value: string[], maximum: number | undefined, editable: boolean) {
  const capped = maximum !== undefined && value.length >= maximum
  return options.map(option => ({
    ...option, disabled: !editable || capped && !value.includes(option.value),
  }))
}

export function MultiSelectControl(field: FieldRendererProps<MultipleChoiceProps, string[]>) {
  const { ids, props, state, locale, t } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const value = field.value ?? []
  return <><DatasetSearch {...field} /><MultiSelect value={value} locale={locale} placeholder={field.placeholder ?? t('form.chooseOptions')}
    options={multipleChoices(currentChoices(field), value, props.maxSelected, editable)}
    triggerProps={{ ...field.control, id: ids.input, 'aria-labelledby': ids.label, disabled: !editable }}
    onValueChange={next => { if (editable) field.onChange(next) }} onClose={() => { if (editable) field.onBlur() }} /></>
}

export function SelectControl(field: FieldRendererProps<SelectProps, string>) {
  const { ids, props, state, locale, t } = field
  const options = currentChoices(field)
  const dataset = props.optionsSource?.kind === 'dataset'
  const searchDataset = dataset ? field.searchDatasetOptions : undefined
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const value = field.value ?? ''
  const placeholder = field.placeholder ?? t(searchDataset ? 'form.searchOptions' : dataset ? 'form.datasetOptions' : 'form.chooseOption')
  const control = {
    ...field.control, id: ids.input, 'aria-labelledby': ids.label,
    onBlur: () => { if (editable) field.onBlur() },
  }
  const select = (next: string) => { if (editable) field.onChange(next) }
  return <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--wf-space-2, .5rem)' }}>
    <div style={{ flex: 1, minInlineSize: 0 }}>
      {(props.searchable || searchDataset)
        ? <Combobox {...control} ref={input} value={value} options={options} onValueChange={select}
          locale={locale} placeholder={placeholder} listLabel={t('form.choiceList')} emptyMessage={t('form.noOptions')}
          {...(searchDataset && { onQueryChange: searchDataset, maxLength: 100 })}
          disabled={!state.enabled} readOnly={!editable} />
        : <Select value={value} options={options} onValueChange={select} disabled={!editable} placeholder={placeholder}
          triggerProps={{ ...control, ref: trigger }} />}
    </div>
    {editable && !state.required && field.value !== null && <IconButton label={t('form.clearChoice')} onClick={() => {
      field.onChange(null)
      const target = input.current ?? trigger.current
      target?.focus()
    }}><CloseIcon width={16} height={16} /></IconButton>}
  </div>
}
