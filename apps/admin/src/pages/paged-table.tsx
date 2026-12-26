import { Button, Card, EmptyState, Field, Input, Select, Skeleton, Table } from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { collectPages, RequestError, useAction, useResource } from '../api.js'
import { useMessages } from '../i18n.js'
import { PageHeading } from '../page-heading.js'
import styles from '../app.module.css'

interface Page<Row> { readonly items: readonly Row[]; readonly nextCursor: string | null }

/** Reads a short list completely, so that it can be searched on the page. */
export function everyPage<Row>(load: (cursor?: string | null, signal?: AbortSignal) => Promise<{ items: Row[]; nextCursor: string | null }>) {
  return async (_cursor?: string | null, signal = new AbortController().signal): Promise<Page<Row>> =>
    ({ items: await collectPages(load, signal), nextCursor: null })
}

/** The search box, status choice and count above a list. */
export function ListFilter({ label, query, onQuery, choice, shown, total }: {
  readonly label: string
  readonly query: string
  readonly onQuery: (query: string) => void
  readonly choice?: { readonly label: string; readonly value: string; readonly onChange: (value: string) => void
    readonly options: readonly { readonly value: string; readonly label: string }[] }
  readonly shown: number
  readonly total: number
}) {
  const { t, formatNumber } = useMessages()
  return <div className={styles.listFilter} role="search" aria-label={label}>
    <Field label={label}>{control => <Input {...control} type="search" value={query} onChange={event => onQuery(event.currentTarget.value)} />}</Field>
    {choice && <Field label={choice.label}>{control => <Select triggerProps={control} value={choice.value} options={choice.options}
      onValueChange={choice.onChange} />}</Field>}
    <p role="status">{t('app.shownOfTotal', { shown: formatNumber(shown), total: formatNumber(total) })}</p>
  </div>
}

export function PagedTable<Row extends { id: string }>({ title, empty, emptyHelp, load, columns, action, heading = 'h1', filter }: {
  readonly title: string
  readonly empty: string
  readonly emptyHelp?: string
  readonly load: (cursor?: string | null, signal?: AbortSignal) => Promise<Page<Row>>
  readonly columns: readonly TableColumn<Row>[]
  readonly action?: ReactNode
  readonly heading?: 'h1' | 'h2' | false
  /** Narrows the loaded rows. Use it with `everyPage`, so that no row stays out of the search. */
  readonly filter?: { readonly keep: (row: Row) => boolean; readonly empty: string; readonly emptyHelp?: string
    readonly controls: (shown: number, total: number) => ReactNode }
}) {
  const { t } = useMessages()
  const first = useCallback((signal: AbortSignal) => load(null, signal), [load])
  const [result, retry] = useResource(first)
  const [more, setMore] = useState<Page<Row> | null>(null)
  const { busy, error, run } = useAction()
  const rows = result.kind === 'ready' ? [...result.value.items, ...more?.items ?? []] : []
  const shown = filter ? rows.filter(filter.keep) : rows
  const cursor = more ? more.nextCursor : result.kind === 'ready' ? result.value.nextCursor : null
  return <>
    {(heading || action) && <div className={styles.pageHeading}>
      {heading === 'h1' && <PageHeading>{title}</PageHeading>}{heading === 'h2' && <h2>{title}</h2>}{action}
    </div>}
    {result.kind === 'loading' && <div role="status" className={styles.loadingRows}>
      <span className={styles.visuallyHidden}>{t('app.loading')}</span><Skeleton /><Skeleton /><Skeleton /><Skeleton />
    </div>}
    {result.kind === 'error' && <><RequestError error={result.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>}
    {result.kind === 'ready' && <>
      {rows.length > 0 && filter?.controls(shown.length, rows.length)}
      {shown.length ? <Card className={styles.tablePanel}>
        <Table label={title} columns={columns} rows={shown} getRowKey={row => row.id} stack />
      </Card> : <Card className={styles.emptyPanel}>{rows.length > 0 && filter ? <EmptyState title={filter.empty} description={filter.emptyHelp} />
        : <EmptyState title={empty} description={emptyHelp} />}</Card>}
      <RequestError error={error} />
      {cursor && <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
        const next = await load(cursor)
        setMore(previous => ({ ...next, items: [...previous?.items ?? [], ...next.items] }))
      })}>{t('app.more')}</Button>}
    </>}
  </>
}
