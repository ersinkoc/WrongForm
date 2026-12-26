import { Button, Field, Select } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import type { DesignedBlock } from '../model.js'
import { AlignmentSetting, ExpressionSetting, NumberSetting, TextSetting } from './settings-controls.js'
import type { SettingsText } from './settings-controls.js'
import { changeWidth, equalWidths } from './widths.js'

type Table = Extract<DesignedBlock, { type: 'table' }>
type Column = Table['columns'][number]
type Total = NonNullable<Table['totals']>[number]

export function TableInspector({ block, change, repeats, locale, defaultLocale, copy }: {
  readonly block: Table; readonly change: (block: Table) => void; readonly repeats: readonly ChoiceOption[]
  readonly locale: string; readonly defaultLocale: string; readonly copy: SettingsText
}) {
  function reviseColumn(index: number, patch: Partial<Column>) {
    change({ ...block, columns: block.columns.map((column, i) => i === index ? { ...column, ...patch } : column) })
  }
  function resizeColumn(index: number, width: number) {
    const widths = changeWidth(block.columns.map(column => column.widthPct), index, width)
    change({ ...block, columns: block.columns.map((column, i) => ({ ...column, widthPct: widths[i] ?? column.widthPct })) })
  }
  function replaceColumns(columns: readonly Column[]) {
    const widths = equalWidths(columns.length)
    change({ ...block, columns: columns.map((column, index) => ({ ...column, widthPct: widths[index] ?? column.widthPct })) })
  }
  const totals = block.totals ?? []
  function reviseTotal(index: number, patch: Partial<Total>) {
    change({ ...block, totals: totals.map((total, i) => i === index ? { ...total, ...patch } : total) })
  }
  return <div className="grid gap-3">
    <Field label={copy.repeat}>{props => <Select triggerProps={props} value={block.source.repeatKey}
      options={repeats} onValueChange={repeatKey => change({ ...block, source: { repeatKey } })} />}</Field>
    {block.columns.map((column, index) => <fieldset className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-control-border)/50 p-3" key={index}>
      <legend className="px-1 text-sm font-medium">{copy.column} {index + 1}</legend>
      <TextSetting label={copy.header} value={column.header} locale={locale} defaultLocale={defaultLocale}
        change={header => reviseColumn(index, { header })} />
      <ExpressionSetting label={copy.expression} value={column.value} invalid={copy.invalid}
        change={value => reviseColumn(index, { value })} />
      <div className="grid grid-cols-2 gap-3">
        {block.columns.length > 1 && <NumberSetting label={copy.widthPct} value={Number(column.widthPct.toFixed(2))}
          min={0.01} max={99.99} step={0.01} change={width => resizeColumn(index, width)} />}
        <AlignmentSetting copy={copy} value={column.align} change={align => reviseColumn(index, { align })} />
      </div>
      {block.columns.length > 1 && <Button variant="ghost" className="justify-self-start" onClick={() =>
        replaceColumns(block.columns.filter((_, position) => position !== index))}>{copy.remove}</Button>}
    </fieldset>)}
    <Button variant="secondary" className="justify-self-start" disabled={block.columns.length >= 12}
      onClick={() => replaceColumns([...block.columns, { header: { [locale]: copy.column }, value: '""', widthPct: 1 }])}>
      {copy.addColumn}
    </Button>
    {totals.map((total, index) => <fieldset key={index} className="grid min-w-0 gap-2 rounded-lg border border-(--wf-color-control-border)/50 p-3">
      <legend className="px-1 text-sm font-medium">{copy.total} {index + 1}</legend>
      <TextSetting label={copy.label} value={total.label} locale={locale} defaultLocale={defaultLocale}
        change={label => reviseTotal(index, { label })} />
      <ExpressionSetting label={copy.expression} value={total.value} invalid={copy.invalid}
        change={value => reviseTotal(index, { value })} />
      <Button variant="ghost" className="justify-self-start" onClick={() => change({ ...block, totals: totals.filter((_, i) => i !== index) })}>{copy.remove}</Button>
    </fieldset>)}
    <Button variant="secondary" className="justify-self-start" disabled={totals.length >= 12}
      onClick={() => change({ ...block, totals: [...totals, { label: { [locale]: copy.total }, value: '0' }] })}>{copy.addTotal}</Button>
  </div>
}
