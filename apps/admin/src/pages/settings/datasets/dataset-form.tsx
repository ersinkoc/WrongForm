import type { DatasetColumn, DatasetCreate, DatasetRecord } from '@wrongform/sdk'
import { Badge, Button, Card, Field, Input, Select } from '@wrongform/ui'
import { useState } from 'react'
import { RequestError } from '../../../api.js'
import { useMessages } from '../../../i18n.js'

interface EditableColumn extends DatasetColumn { readonly id: string }
const dataKey = /^[a-z][a-z0-9_]{0,63}$/u

function suggestedKey(label: string): string {
  const key = label.normalize('NFKD').toLowerCase().replaceAll('ı', 'i')
    .replace(/\p{Mark}+/gu, '').replace(/[^a-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '')
  return (/^\d/u.test(key) ? 'data_' + key : key).slice(0, 64)
}

export function DatasetForm({ initial, busy, error, saved, onSave }: {
  readonly initial?: DatasetRecord
  readonly busy: boolean
  readonly error: unknown
  readonly saved?: boolean
  readonly onSave: (input: DatasetCreate) => void
}) {
  const { t } = useMessages()
  const [name, setName] = useState(initial?.name ?? '')
  const [key, setKey] = useState<string | undefined>(initial?.key)
  const [columns, setColumns] = useState<EditableColumn[]>(() => (initial?.columns ?? [
    { key: 'id', label: t('datasets.defaultColumn'), type: 'string' as const },
  ]).map(column => ({ ...column, id: crypto.randomUUID() })))
  const [rowColumn, setRowColumn] = useState(() => columns.find(column => column.key === (initial?.rowKeyColumn ?? 'id'))?.id ?? '')
  const locked = Boolean(initial?.activeVersion)
  const normalizedKey = key ?? suggestedKey(name)
  const definition = columns.map(column => ({ key: column.key || suggestedKey(column.label), label: column.label.trim(), type: column.type }))
  const rowKeyColumn = definition[columns.findIndex(column => column.id === rowColumn)]?.key ?? ''
  const canSave = Boolean(name.trim() && dataKey.test(normalizedKey) && dataKey.test(rowKeyColumn))
    && definition.every(column => column.label && dataKey.test(column.key))
    && new Set(definition.map(column => column.key)).size === definition.length
  const types = (['string', 'number', 'boolean', 'date'] as const).map(value => ({ value, label: t(`datasets.type.${value}`) }))

  function update(id: string, patch: Partial<DatasetColumn>) {
    setColumns(previous => previous.map(column => column.id === id ? { ...column, ...patch } : column))
  }
  function remove(id: string) {
    const next = columns.filter(column => column.id !== id)
    if (!next.length) return
    if (rowColumn === id) setRowColumn(next[0]?.id ?? '')
    setColumns(next)
  }

  return <form className="grid max-w-4xl gap-5" onSubmit={event => {
    event.preventDefault()
    if (canSave && !busy) onSave({ key: normalizedKey, name: name.trim(), columns: definition, rowKeyColumn })
  }}>
    <Card className="grid items-start gap-4 sm:grid-cols-2">
      <Field label={t('datasets.name')} required>{control => <Input {...control} value={name} maxLength={120} disabled={busy}
        onChange={event => setName(event.currentTarget.value)} />}</Field>
      <Field label={t('datasets.key')} description={t('datasets.keyHelp')} required>{control => <Input {...control}
        value={normalizedKey} readOnly={Boolean(initial)} disabled={busy} maxLength={64} pattern={dataKey.source}
        dir="ltr" spellCheck={false} onChange={event => setKey(event.currentTarget.value || undefined)} />}</Field>
    </Card>
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-lg font-semibold">{t('datasets.columns')}</h2>
        {!locked && <Button variant="secondary" disabled={busy || columns.length >= 64} onClick={() => {
          setColumns(previous => [...previous, { id: crypto.randomUUID(), key: '', label: '', type: 'string' }])
        }}>{t('datasets.addColumn')}</Button>}
      </div>
      {locked ? <>
        <p className="m-0 text-sm text-(--wf-color-muted)">{t('datasets.columnsLocked')}</p>
        <ul className="m-0 list-none divide-y divide-(--wf-color-border) rounded-xl border border-(--wf-color-border) p-0">
          {columns.map(column => <li key={column.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <div className="grid min-w-0 gap-1"><strong className="wrap-anywhere">{column.label}</strong>
              <code className="wrap-anywhere text-xs text-(--wf-color-muted)">{column.key}</code>
            </div>
            <div className="flex flex-wrap gap-2"><Badge>{t(`datasets.type.${column.type}`)}</Badge>
              {column.id === rowColumn && <Badge tone="success">{t('datasets.rowKey')}</Badge>}
            </div>
          </li>)}
        </ul>
      </> : <>
        <ul className="m-0 grid list-none gap-3 p-0">
          {columns.map(({ id, label, key: columnKey, type }, index) => {
            const suggested = columnKey || suggestedKey(label)
            const duplicate = Boolean(suggested && definition.some((column, other) => index !== other && column.key === suggested))
            return <li key={id} className="grid min-w-0 items-start gap-3 rounded-xl border border-(--wf-color-border) p-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(8rem,.8fr)_auto]">
              <Field label={t('datasets.columnName')} required>{control => <Input {...control} value={label} maxLength={120}
                disabled={busy} onChange={event => update(id, { label: event.currentTarget.value })} />}</Field>
              <Field label={t('datasets.columnKey')} error={duplicate && t('datasets.duplicateColumn')} required>{control => <Input {...control}
                value={suggested} maxLength={64} pattern={dataKey.source} dir="ltr" spellCheck={false}
                disabled={busy} onChange={event => update(id, { key: event.currentTarget.value })} />}</Field>
              <Field label={t('datasets.columnType')}>{control => <Select value={type} options={types} disabled={busy}
                triggerProps={control} onValueChange={value => {
                  const next = types.find(item => item.value === value)
                  if (next) update(id, { type: next.value })
                }} />}</Field>
              <Button variant="ghost" className="mt-0 justify-self-start sm:mt-7" disabled={columns.length < 2 || busy}
                aria-label={t('datasets.removeColumnLabel', { column: label.trim() || String(index + 1) })}
                onClick={() => remove(id)}>{t('datasets.removeColumn')}</Button>
            </li>
          })}
        </ul>
        <Field label={t('datasets.rowKey')} description={t('datasets.rowKeyHelp')}>
          {control => <Select value={rowColumn} disabled={busy} triggerProps={control} onValueChange={setRowColumn}
            options={columns.map(column => ({ value: column.id, label: column.label.trim() || t('datasets.unnamedColumn') }))} />}
        </Field>
      </>}
    </Card>
    <RequestError error={error} />
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={busy || !canSave}>{t(initial ? 'settings.save' : 'datasets.create')}</Button>
      {saved && <span role="status" className="text-sm text-(--wf-color-muted)">{t('datasets.saved')}</span>}
    </div>
  </form>
}
