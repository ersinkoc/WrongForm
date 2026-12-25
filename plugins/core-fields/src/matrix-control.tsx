import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Checkbox, CheckboxGroup, CloseIcon, IconButton, RadioGroup } from '@wrongform/ui'
import { choices } from './choice-controls.js'
import { cellGrid, isEditable, MatrixCard, MatrixGroup, shownItems } from './matrix-parts.js'
import type { MatrixProps, MatrixValue } from './types/matrix.js'

type MatrixField = FieldRendererProps<MatrixProps, MatrixValue>
type Choice = ReturnType<typeof choices>[number]

interface MatrixView {
  readonly field: MatrixField
  readonly rows: readonly Choice[]
  readonly columns: readonly Choice[]
  readonly answer: (row: string, selection: string | string[]) => void
}

const selectionOf = (value: MatrixValue | null, row: string) => value && Object.hasOwn(value, row) ? value[row] : undefined

function ClearRow({ field, row, answer }: Pick<MatrixView, 'field' | 'answer'> & { readonly row: Choice }) {
  const selected = selectionOf(field.value, row.value)
  if (field.props.multiple || !isEditable(field) || typeof selected !== 'string' || !selected) return null
  return <IconButton label={field.t('form.clearMatrixRow', { row: row.label })} onClick={event => {
    event.currentTarget.closest('[data-matrix-row]')?.querySelector<HTMLElement>('button[role="radio"], input[type="radio"]')?.focus()
    answer(row.value, '')
  }}><CloseIcon width={16} height={16} /></IconButton>
}

function RowCards({ field, rows, columns, answer }: MatrixView) {
  const { ids, props, value } = field
  const editable = isEditable(field)
  const options = columns.map(option => ({ ...option, disabled: !editable }))
  return rows.map(row => {
    const labelId = `${ids.input}-row-${props.rows.findIndex(item => item.value === row.value)}`
    const selected = selectionOf(value, row.value)
    return <MatrixCard key={row.value} labelId={labelId} label={row.label} action={<ClearRow field={field} row={row} answer={answer} />}>
      {props.multiple
        ? <CheckboxGroup aria-labelledby={labelId} options={options} value={Array.isArray(selected) ? selected : []}
          columns={Math.min(options.length, 4)} onValueChange={selection => answer(row.value, selection)} />
        : <RadioGroup orientation="horizontal" appearance="buttons" aria-labelledby={labelId} options={options}
          value={typeof selected === 'string' ? selected : ''} disabled={!editable} onValueChange={selection => answer(row.value, selection)} />}
    </MatrixCard>
  })
}

/** Each column heads a card that lists the rows. A row still has one answer, so its native radio buttons share a name across the cards. */
function ColumnCards({ field, rows, columns, answer }: MatrixView) {
  const { ids, props, value } = field
  const editable = isEditable(field)
  return columns.map(column => {
    const index = props.columns.findIndex(item => item.value === column.value)
    return <MatrixCard key={column.value} group labelId={`${ids.input}-column-${index}`} label={column.label}>
      <div style={cellGrid}>{rows.map(row => {
        const rowIndex = props.rows.findIndex(item => item.value === row.value)
        const id = `${ids.input}-cell-${rowIndex}-${index}`
        const selected = selectionOf(value, row.value)
        const checked = Array.isArray(selected) ? selected.includes(column.value) : selected === column.value
        return <div key={row.value} style={{ display: 'flex', alignItems: 'center', gap: 'var(--wf-space-2)', minInlineSize: 0, minBlockSize: '1.75rem' }}>
          {props.multiple
            ? <Checkbox id={id} checked={checked} disabled={!editable} style={{ flex: 'none' }} onCheckedChange={next => {
              const kept = Array.isArray(selected) ? selected.filter(key => key !== column.value) : []
              answer(row.value, next === true ? [...kept, column.value] : kept)
            }} />
            : <input type="radio" id={id} name={`${ids.input}-row-${rowIndex}`} checked={checked} disabled={!editable}
              style={{ flex: 'none', margin: 0, inlineSize: '1.5rem', blockSize: '1.5rem', accentColor: 'var(--wf-color-primary)' }}
              onChange={() => answer(row.value, column.value)} />}
          <label htmlFor={id} style={{ overflowWrap: 'anywhere', minInlineSize: 0 }}>{row.label}</label>
          {checked && <ClearRow field={field} row={row} answer={answer} />}
        </div>
      })}</div>
    </MatrixCard>
  })
}

export function MatrixControl(field: MatrixField) {
  const { props, locale } = field
  const visibleColumns = shownItems(field, 'columns', props.columns)
  const visibleRows = visibleColumns.length ? shownItems(field, 'rows', props.rows) : []
  const value = field.value ?? {}

  function answer(row: string, selection: string | string[]) {
    if (!isEditable(field)) return
    const updated = new Map(Object.entries(value))
    if (selection.length) updated.set(row, selection)
    else updated.delete(row)
    field.onChange(Object.fromEntries(updated))
  }

  const view = { field, rows: choices(visibleRows, locale), columns: choices(visibleColumns, locale), answer }
  return <MatrixGroup field={field} shown={[visibleRows, visibleColumns]}
    cells={Object.entries(value).flatMap(([row, selection]) => [selection].flat().map(column => [row, column]))}>
    {props.layout === 'columnsFirst' ? visibleRows.length > 0 && <ColumnCards {...view} /> : <RowCards {...view} />}
  </MatrixGroup>
}
