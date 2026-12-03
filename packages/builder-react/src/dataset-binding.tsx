import type { Node, Op } from '@wrongform/builder-core'
import { choiceSourceSchema } from '@wrongform/plugin-sdk/client'
import { Button, Combobox, Field, Select } from '@wrongform/ui'
import { useEffect, useState } from 'react'
import { WfxField } from './wfx-field.js'
import type { WfxReferenceProps } from './wfx-field.js'

export interface BuilderDataset {
  readonly key: string
  readonly name: string
  readonly rowKeyColumn: string
  readonly columns: readonly { readonly key: string; readonly label: string; readonly type: 'string' | 'number' | 'boolean' | 'date' }[]
}

export type DatasetLoader = (signal: AbortSignal) => Promise<readonly BuilderDataset[]>
type Catalog = { readonly kind: 'loading' } | { readonly kind: 'error' } | { readonly kind: 'ready'; readonly items: readonly BuilderDataset[] }
export const datasetSource = (props: Node['props']) => choiceSourceSchema.safeParse(props.optionsSource).data

export function DatasetBinding({ node, load, planOptions, save, ...wfx }: WfxReferenceProps & {
  readonly node: Node
  readonly load: DatasetLoader
  readonly planOptions: (props: Node['props']) => { readonly ops: readonly Op[] } | { readonly error: string }
  readonly save: (ops: readonly Op[], label: string) => void
}) {
  const { t, locale } = wfx
  const original = datasetSource(node.props)
  const initial = original?.kind === 'dataset' ? original : undefined
  const [mode, setMode] = useState(original?.kind ?? 'static')
  const [selected, setSelected] = useState(initial?.datasetKey ?? '')
  const [valueColumn, setValueColumn] = useState(initial?.valueColumn ?? '')
  const [labelColumn, setLabelColumn] = useState(initial?.labelColumn ?? '')
  const [filter, setFilter] = useState(initial?.filter ?? '')
  const [catalog, setCatalog] = useState<Catalog>({ kind: 'loading' })
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState<string>()
  const usingDataset = mode === 'dataset'

  useEffect(() => {
    if (!usingDataset) return
    const controller = new AbortController()
    void load(controller.signal).then(items => {
      if (!controller.signal.aborted) setCatalog({ kind: 'ready', items: items.filter(item => item.columns.some(column => column.type === 'string')) })
    }, () => {
      if (!controller.signal.aborted) setCatalog({ kind: 'error' })
    })
    return () => controller.abort()
  }, [usingDataset, load, retry])

  const items = catalog.kind === 'ready' ? catalog.items : []
  const chosen = items.find(item => item.key === selected)
  const valueOptions = chosen?.columns.filter(column => column.type !== 'boolean') ?? []
  const labelOptions = chosen?.columns.filter(column => column.type === 'string') ?? []
  const changed = mode !== (original?.kind ?? 'static') || (usingDataset && (selected !== initial?.datasetKey
    || valueColumn !== initial?.valueColumn || labelColumn !== initial?.labelColumn || filter.trim() !== (initial?.filter ?? '')))
  const canSave = changed && (mode === 'static' || (usingDataset && valueOptions.some(option => option.key === valueColumn)
    && labelOptions.some(option => option.key === labelColumn)))
  const sourceOptions = [
    { value: 'static', label: t('builder.optionSourceStatic') },
    { value: 'dataset', label: t('builder.optionSourceDataset') },
    ...(original?.kind === 'dataSource' ? [{ value: 'dataSource', label: t('builder.optionSourcePlugin') }] : []),
  ]

  function choose(key: string) {
    setError(undefined)
    setSelected(key)
    const dataset = items.find(item => item.key === key)
    const values = dataset?.columns.filter(column => column.type !== 'boolean') ?? []
    const value = values.find(column => column.key === dataset?.rowKeyColumn) ?? values[0]
    const labels = dataset?.columns.filter(column => column.type === 'string') ?? []
    setValueColumn(value?.key ?? '')
    setLabelColumn((labels.find(column => column.key !== value?.key) ?? labels[0])?.key ?? '')
  }

  return <form className="grid min-w-0 gap-4 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-3"
    onSubmit={event => {
      event.preventDefault()
      if (!canSave) return
      const props = { ...node.props }
      if (usingDataset) props.optionsSource = { kind: 'dataset', datasetKey: selected, valueColumn, labelColumn, ...(filter.trim() && { filter: filter.trim() }) }
      else delete props.optionsSource
      const planned = planOptions(props)
      if ('error' in planned) { setError(t('builder.datasetInvalidFilter')); return }
      setError(undefined)
      save(planned.ops, t('builder.applyOptionSource'))
    }}>
    <Field label={t('builder.optionSource')}>
      {control => <Select value={mode} options={sourceOptions} triggerProps={control} onValueChange={value => {
        if (value === 'static' || value === 'dataset' || value === 'dataSource') {
          setMode(value)
          setError(undefined)
        }
      }} />}
    </Field>
    {usingDataset && <>
      {catalog.kind === 'loading' && <p role="status" className="m-0 text-sm">{t('builder.datasetsLoading')}</p>}
      {catalog.kind === 'error' && <div className="grid gap-2">
        <p role="alert" className="m-0 text-sm">{t('builder.datasetsFailed')}</p>
        <Button variant="secondary" className="justify-self-start" onClick={() => {
          setCatalog({ kind: 'loading' })
          setRetry(previous => previous + 1)
        }}>{t('app.retry')}</Button>
      </div>}
      {catalog.kind === 'ready' && <>
        {items.length > 0 ? <Field label={t('builder.datasetName')} error={Boolean(selected && !chosen) && t('builder.checkDatasetUnavailable')}>
          {control => <Combobox {...control} value={selected} locale={locale} options={items.map(item => ({ value: item.key, label: item.name }))}
            listLabel={t('navigation.datasets')} placeholder={t('builder.datasetChoose')} emptyMessage={t('builder.datasetsEmpty')} onValueChange={choose} />}
        </Field> : <p role="status" className="m-0 text-sm">{t('builder.datasetsEmpty')}</p>}
        {chosen && <>
          <Field label={t('builder.datasetValue')}>
            {control => <Select triggerProps={control} value={valueColumn} placeholder={t('builder.datasetColumnChoose')}
              options={valueOptions.map(column => ({ value: column.key, label: column.label }))} onValueChange={setValueColumn} />}
          </Field>
          <Field label={t('builder.datasetLabel')}>
            {control => <Select triggerProps={control} value={labelColumn} placeholder={t('builder.datasetColumnChoose')}
              options={labelOptions.map(column => ({ value: column.key, label: column.label }))} onValueChange={setLabelColumn} />}
          </Field>
          <details open={filter ? true : undefined}>
            <summary className="cursor-pointer text-sm font-medium">{t('builder.datasetFilter')}</summary>
            <div className="pt-2"><WfxField {...wfx} value={filter} rows={3} allowEmpty label={t('builder.datasetExpression')}
              description={t('builder.datasetFilterHelp')} error={error} change={value => { setError(undefined); setFilter(value) }} /></div>
          </details>
        </>}
      </>}
    </>}
    {canSave && <Button variant="secondary" className="justify-self-start" type="submit">{t('builder.applyOptionSource')}</Button>}
  </form>
}
