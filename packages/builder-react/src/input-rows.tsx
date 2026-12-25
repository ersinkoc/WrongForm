import { paletteLabel } from '@wrongform/builder-core'
import type { BuilderProperty, Text } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Accordion, AddIcon, Button, ChevronDownIcon, Field, IconButton, Input, TrashIcon } from '@wrongform/ui'
import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { answerScales } from './answer-scales.js'

export interface InputRow {
  readonly value: string
  readonly label: Text
  readonly options: Readonly<Record<string, unknown>>
}

export function isInputRows(value: unknown): value is InputRow[] {
  return Array.isArray(value) && value.every(item => typeof item === 'object' && item !== null && 'options' in item)
}

export function InputRowsControl({ title, item, rows, columns, locale, maximum, scales = false, change, renderOption, t }: {
  readonly title: string
  readonly item: 'Row' | 'Column' | 'Option' | 'Range'
  readonly rows: readonly InputRow[]
  readonly columns: readonly BuilderProperty[]
  readonly locale: string
  readonly maximum: number | undefined
  readonly scales?: boolean
  readonly change: (rows: InputRow[]) => void
  readonly renderOption: (column: BuilderProperty, row: InputRow, change: (value: unknown) => void) => ReactNode
  readonly t: FormViewProps['t']
}) {
  const controls = useRef<HTMLFieldSetElement>(null)
  const pendingFocus = useRef<string | null | undefined>(undefined)
  useLayoutEffect(() => {
    const value = pendingFocus.current
    if (value === undefined) return
    pendingFocus.current = undefined
    const selector = value === null ? '[data-add-row]' : `[data-row-label="${CSS.escape(value)}"]`
    controls.current?.querySelector<HTMLElement>(selector)?.focus()
  }, [rows])

  function add() {
    const row = { value: `${item.toLowerCase()}-${crypto.randomUUID()}`, label: { [locale]: t(`builder.input${item}`, { number: rows.length + 1 }) },
      options: Object.fromEntries(columns.filter(column => column.kind === 'boolean' && column.required).map(column => [column.name, column.defaultValue ?? false])) }
    pendingFocus.current = row.value
    change([...rows, row])
  }

  function remove(index: number) {
    const remaining = rows.toSpliced(index, 1)
    pendingFocus.current = (remaining[index] ?? remaining.at(-1))?.value ?? null
    change(remaining)
  }

  function move(index: number, to: number) {
    const row = rows[index]
    if (row && to >= 0 && to < rows.length) change(rows.toSpliced(index, 1).toSpliced(to, 0, row))
  }

  return <fieldset className="grid min-w-0 gap-3 border-0 p-0" ref={controls}>
    <legend className="mb-1 text-sm font-medium">{title}</legend>
    {scales && <div role="group" aria-label={t('builder.answerScales')} className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-(--wf-color-muted)" aria-hidden="true">{t('builder.answerScales')}</span>
      {Object.entries(answerScales).map(([name, items]) => <Button key={name} variant="secondary"
        onClick={() => change(items.map(scale => ({ ...scale, options: {} })))}>{t(`builder.answerScale.${name}`)}</Button>)}
    </div>}
    {rows.map((row, index) => {
      const number = index + 1
      return <div key={row.value} role="group" aria-label={t(`builder.input${item}`, { number })}
        className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) p-3">
        <Field label={t(`builder.input${item}`, { number })} required>{control =>
          <Input {...control} data-row-label={row.value} value={row.label[locale] ?? paletteLabel(row.label, locale)}
            onChange={event => change(rows.with(index, { ...row, label: { ...row.label, [locale]: event.currentTarget.value } }))} />
        }</Field>
        <div className="flex gap-1">
          <IconButton label={t(`builder.moveInput${item}Up`, { number })} disabled={index === 0} onClick={() => move(index, index - 1)}>
            <ChevronDownIcon width={16} height={16} className="rotate-180" />
          </IconButton>
          <IconButton label={t(`builder.moveInput${item}Down`, { number })} disabled={index === rows.length - 1} onClick={() => move(index, index + 1)}>
            <ChevronDownIcon width={16} height={16} />
          </IconButton>
          <IconButton label={t(`builder.removeInput${item}`, { number })} onClick={() => remove(index)}><TrashIcon width={16} height={16} /></IconButton>
        </div>
        {columns.length > 0 && <Accordion.Root type="multiple"><Accordion.Item value="options">
          <Accordion.Header><Accordion.Trigger>{t(`builder.input${item}Settings`, { number })}</Accordion.Trigger></Accordion.Header>
          <Accordion.Content className="grid min-w-0 gap-3">
            {columns.map(column => <div key={column.name} className="min-w-0">
              {renderOption(column, row, value => change(rows.with(index, { ...row, options: { ...row.options, [column.name]: value } })))}
            </div>)}
          </Accordion.Content>
        </Accordion.Item></Accordion.Root>}
      </div>
    })}
    <Button className="justify-self-start" variant="secondary" data-add-row disabled={maximum !== undefined && rows.length >= maximum} onClick={add}>
      <AddIcon width={16} height={16} />{t(`builder.addInput${item}`)}
    </Button>
  </fieldset>
}
