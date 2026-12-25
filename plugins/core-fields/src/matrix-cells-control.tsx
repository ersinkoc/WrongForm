import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { CloseIcon, IconButton, RadioGroup } from '@wrongform/ui'
import type { ReactNode } from 'react'
import { choices } from './choice-controls.js'
import { cellGrid, isEditable, MatrixCard, MatrixGroup, shownItems } from './matrix-parts.js'
import { RowText } from './multiple-input-control.js'
import type { RowControl } from './multiple-input-control.js'
import { NumberControl } from './number-control.js'
import { cellAnswer, scaleParts, scales } from './types/matrix-cells.js'
import type { MatrixCells, MatrixDualProps, MatrixDualValue, MatrixNumberProps, MatrixTextProps, Scale } from './types/matrix-cells.js'

function MatrixCellsControl<Row extends MatrixTextProps['rows'][number], Answer extends string | number>({ field, children }: {
  readonly field: FieldRendererProps<Omit<MatrixTextProps, 'rows'> & { rows: Row[] }, MatrixCells<Answer>>
  readonly children: (control: RowControl<Row, Answer>) => ReactNode
}) {
  const { ids, props, state, locale, value } = field
  const columns = shownItems(field, 'columns', props.columns)
  const rows = columns.length ? shownItems(field, 'rows', props.rows) : []
  const text = (item: { readonly value: string; readonly label: Row['label'] }) => resolveText(item.label, locale, 'en') || item.value

  function cell(row: Row, column: MatrixTextProps['columns'][number], label: string) {
    const input = `${ids.input}-${props.rows.indexOf(row)}-${props.columns.indexOf(column)}`
    const invalid = state.issues.some(issue => issue.path.at(-2) === row.value && issue.path.at(-1) === column.value)
    return <div key={input} style={{ display: 'grid', gap: 'var(--wf-space-1)', alignContent: 'start', minInlineSize: 0 }}>
      <label id={`${input}-label`} htmlFor={input} style={{ overflowWrap: 'anywhere' }}>
        {label}{row.required && <span aria-hidden="true"> *</span>}
      </label>
      {children({ row, answer: cellAnswer(value, row.value, column.value) ?? null, ids: { ...ids, input, label: `${input}-label` },
        control: { required: row.required, ...(invalid && { 'aria-invalid': true }) },
        change: answer => {
          if (!isEditable(field)) return
          const cells = Object.entries(value && Object.hasOwn(value, row.value) ? value[row.value] ?? {} : {}).filter(([key]) => key !== column.value)
          field.onChange({ ...value, [row.value]: Object.fromEntries(answer === null ? cells : [...cells, [column.value, answer]]) })
        } })}
    </div>
  }

  return <MatrixGroup field={field} shown={[rows, columns]}
    cells={Object.entries(value ?? {}).flatMap(([row, cells]) => Object.keys(cells).map(column => [row, column]))}>
    {props.layout === 'columnsFirst'
      ? rows.length > 0 && columns.map(column => <MatrixCard key={column.value} group labelId={`${ids.input}-column-${props.columns.indexOf(column)}`} label={text(column)}>
        <div style={cellGrid}>{rows.map(row => cell(row, column, text(row)))}</div>
      </MatrixCard>)
      : rows.map(row => <MatrixCard key={row.value} group labelId={`${ids.input}-row-${props.rows.indexOf(row)}`} label={text(row)}>
        <div style={cellGrid}>{columns.map(column => cell(row, column, text(column)))}</div>
      </MatrixCard>)}
  </MatrixGroup>
}

export function MatrixTextControl(field: FieldRendererProps<MatrixTextProps, MatrixCells<string>>) {
  return <MatrixCellsControl field={field}>{({ row, ...control }) => <RowText {...control} field={field} maxLength={row.maxLength} />}</MatrixCellsControl>
}

export function MatrixNumberControl(field: FieldRendererProps<MatrixNumberProps, MatrixCells<number>>) {
  return <MatrixCellsControl field={field}>{({ row, answer, change, ids, control }) => <NumberControl {...field} ids={ids} control={control}
    props={{ thousandsSeparator: false, min: row.min, max: row.max, decimals: row.decimals, unit: row.unit }}
    value={answer} onChange={change} onBlur={() => {}} />}</MatrixCellsControl>
}

export function MatrixDualControl(field: FieldRendererProps<MatrixDualProps, MatrixDualValue>) {
  const { ids, props, state, locale, t } = field
  const editable = isEditable(field)
  const rows = shownItems(field, 'rows', props.rows)
  const value = field.value ?? {}
  const parts = scaleParts(props)

  function answer(row: string, scale: Scale, selection: string) {
    if (!editable) return
    field.onChange({ ...value, [row]: { ...(Object.hasOwn(value, row) && value[row]), [scale]: selection } })
  }

  return <MatrixGroup field={field} shown={[rows]}
    cells={Object.entries(value).flatMap(([row, answers]) => Object.keys(answers).map(scale => [row, scale]))}>
    {choices(rows, locale).map(({ value: row, label }) => {
      const id = `${ids.input}-row-${props.rows.findIndex(item => item.value === row)}`
      const answers = Object.hasOwn(value, row) ? value[row] : undefined
      return <MatrixCard key={row} group labelId={id} label={label} action={editable && answers && Object.keys(answers).length > 0 && <IconButton
        label={t('form.clearMatrixRow', { row: label })} onClick={event => {
          event.currentTarget.closest('[data-matrix-row]')?.querySelector<HTMLButtonElement>('button[role="radio"]')?.focus()
          field.onChange({ ...value, [row]: {} })
        }}><CloseIcon width={16} height={16} /></IconButton>}>
        <div style={cellGrid}>{scales.map(scale => {
          const missing = state.issues.some(issue => issue.path.at(-2) === row && issue.path.at(-1) === scale)
          return <div key={scale} style={{ display: 'grid', gap: 'var(--wf-space-1)', alignContent: 'start', minInlineSize: 0 }}>
            <span id={`${id}-${scale}`} style={{ overflowWrap: 'anywhere' }}>{resolveText(parts[scale].title, locale, 'en') || scale}</span>
            <RadioGroup orientation="horizontal" appearance="buttons" aria-labelledby={`${id}-${scale}`} aria-invalid={missing || undefined}
              options={choices(parts[scale].columns, locale)} value={answers?.[scale] ?? ''} disabled={!editable}
              onValueChange={selection => answer(row, scale, selection)} />
          </div>
        })}</div>
      </MatrixCard>
    })}
  </MatrixGroup>
}
