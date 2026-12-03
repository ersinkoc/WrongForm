import { WrongformApiError } from '@wrongform/sdk'
import type { DatasetColumn, DatasetImportFormat, DatasetImportMode, DatasetRecord, DatasetRowsPage, Revision } from '@wrongform/sdk'
import { Button, Card, EmptyState, Field, Input, Select } from '@wrongform/ui'
import { useCallback, useId, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'

const maxFileBytes = 20 * 1024 * 1024
const modes = ['replace', 'upsert'] as const
interface SelectedFile { readonly file: File; readonly format: DatasetImportFormat; readonly requestId: string }

function UploadIssue({ error }: { readonly error: unknown }) {
  const { t } = useMessages()
  if (!(error instanceof WrongformApiError) || !error.issues.some(issue => issue.path[0] === 'rows')) return <RequestError error={error} />
  return <div role="alert" className="grid gap-1 text-sm text-(--wf-color-danger)">
    <strong>{t('datasets.invalidRows')}</strong>
    <ul className="m-0 list-none p-0">
      {error.issues.filter(issue => issue.path[0] === 'rows').map(({ path, message }, index) => <li key={index}>
        {typeof path[1] === 'number' && t(typeof path[2] === 'string' ? 'datasets.invalidCell' : 'datasets.invalidRow',
          { row: path[1], column: String(path[2] ?? '') })}{message}
      </li>)}
    </ul>
  </div>
}

function UploadRows({ record, onChange }: { readonly record: Revision<DatasetRecord>; readonly onChange: (record: Revision<DatasetRecord>) => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const inputRef = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState<SelectedFile>()
  const [fileError, setFileError] = useState<'wrongFileType' | 'fileTooLarge'>()
  const [mode, setMode] = useState<DatasetImportMode>(record.value.activeVersion > 0 ? 'upsert' : 'replace')
  const [completedVersion, setCompletedVersion] = useState<number>()
  const { busy, error, run } = useAction()

  function choose(file: File | undefined) {
    setSelected(undefined)
    setFileError(undefined)
    setCompletedVersion(undefined)
    if (!file) return
    const format = /\.csv$/iu.test(file.name) ? 'csv' : /\.json$/iu.test(file.name) ? 'json' : undefined
    if (!format) setFileError('wrongFileType')
    else if (file.size > maxFileBytes) setFileError('fileTooLarge')
    else setSelected({ file, format, requestId: crypto.randomUUID() })
  }

  return <Card className="grid gap-4">
    <h2 className="m-0 text-lg font-semibold">{t('datasets.uploadTitle')}</h2>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault()
      if (!selected || busy) return
      void run(async () => {
        const updated = await client.importDatasetRows(record.value.id, { file: selected.file, format: selected.format, mode },
          record.etag, selected.requestId + '-' + mode)
        onChange(updated)
        setCompletedVersion(updated.value.activeVersion)
        setMode('upsert')
        setSelected(undefined)
        if (inputRef.current) inputRef.current.value = ''
      })
    }}>
      <Field label={t('datasets.file')} description={t('datasets.fileHelp')} error={fileError && t(`datasets.${fileError}`)}>
        {control => <Input {...control} ref={inputRef} type="file" accept=".csv,.json,text/csv,application/json" disabled={busy}
          className="block min-h-12 file:me-3 file:rounded-md file:border-0 file:bg-(--wf-color-background) file:px-3 file:py-1 file:font-semibold file:text-(--wf-color-text)"
          onChange={event => choose(event.currentTarget.files?.[0])} />}
      </Field>
      <Field label={t('datasets.mode')} description={t(`datasets.modeHelp.${mode}`)}>
        {control => <Select value={mode} triggerProps={control} disabled={busy} options={modes.map(value => ({ value, label: t(`datasets.mode.${value}`) }))}
          onValueChange={value => {
            if (value === 'replace' || value === 'upsert') setMode(value)
          }} />}
      </Field>
      <UploadIssue error={error} />
      {completedVersion !== undefined && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">
        {t('datasets.uploaded', { number: new Intl.NumberFormat(locale).format(completedVersion) })}
      </p>}
      <Button type="submit" disabled={busy || !selected} className="justify-self-start">{t(busy ? 'datasets.uploading' : 'datasets.upload')}</Button>
    </form>
  </Card>
}

type Cell = string | number | boolean | null | undefined

function RowTable({ id, columns, first }: { readonly id: string; readonly columns: readonly DatasetColumn[]; readonly first: DatasetRowsPage }) {
  const { t } = useMessages()
  const client = useApi()
  const heading = useId()
  const [items, setItems] = useState(first.items)
  const [cursor, setCursor] = useState(first.nextCursor)
  const { busy, error, run } = useAction()
  function display(value: Cell) {
    if (typeof value === 'boolean') return t(value ? 'datasets.yes' : 'datasets.no')
    return value == null ? '—' : String(value)
  }
  if (!items.length) return <Card><EmptyState title={t('datasets.noRows')} /></Card>
  return <Card className="grid min-w-0 gap-4">
    <h2 className="m-0 text-lg font-semibold" id={heading}>{t('datasets.rows')}</h2>
    <div role="region" aria-labelledby={heading} tabIndex={0} className="min-w-0 overflow-x-auto rounded-lg border border-(--wf-color-border)">
      <table className="w-full border-collapse text-start text-sm" aria-labelledby={heading}>
        <thead className="bg-(--wf-color-background)"><tr>{columns.map(column => <th key={column.key} scope="col"
          className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{column.label}</th>)}</tr></thead>
        <tbody className="divide-y divide-(--wf-color-border)">{items.map(row => <tr key={row.rowKey}>
          {columns.map(column => <td key={column.key} className="min-w-24 max-w-80 px-3 py-2.5 wrap-anywhere">{display(row.data[column.key])}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" disabled={busy} className="justify-self-start" onClick={() => void run(async () => {
      const page = await client.datasetRows(id, cursor)
      setItems(previous => [...previous, ...page.items])
      setCursor(page.nextCursor)
    })}>{t('datasets.more')}</Button>}
  </Card>
}

function ActiveRows({ dataset }: { readonly dataset: DatasetRecord }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.datasetRows(dataset.id, null, signal), [client, dataset.id])
  const [page, reload] = useResource(query)
  if (page.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (page.kind === 'error') return <Card><RequestError error={page.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></Card>
  return <RowTable id={dataset.id} columns={dataset.columns} first={page.value} />
}

export function DatasetRows({ record, onChange }: { readonly record: Revision<DatasetRecord>; readonly onChange: (record: Revision<DatasetRecord>) => void }) {
  return <div className="grid max-w-5xl min-w-0 items-start gap-4 lg:grid-cols-[minmax(17rem,24rem)_minmax(0,1fr)]">
    <UploadRows record={record} onChange={onChange} />
    <ActiveRows key={record.value.activeVersion} dataset={record.value} />
  </div>
}
