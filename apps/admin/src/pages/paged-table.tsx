import { Button, Card, EmptyState, Skeleton, Table } from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { RequestError, useAction, useResource } from '../api.js'
import { useMessages } from '../i18n.js'
import { PageHeading } from '../page-heading.js'
import styles from '../app.module.css'

interface Page<Row> { readonly items: readonly Row[]; readonly nextCursor: string | null }

export function PagedTable<Row extends { id: string }>({ title, empty, emptyHelp, load, columns, action, heading = 'h1' }: {
  readonly title: string
  readonly empty: string
  readonly emptyHelp?: string
  readonly load: (cursor?: string | null, signal?: AbortSignal) => Promise<Page<Row>>
  readonly columns: readonly TableColumn<Row>[]
  readonly action?: ReactNode
  readonly heading?: 'h1' | 'h2' | false
}) {
  const { t } = useMessages()
  const first = useCallback((signal: AbortSignal) => load(null, signal), [load])
  const [result, retry] = useResource(first)
  const [more, setMore] = useState<Page<Row> | null>(null)
  const { busy, error, run } = useAction()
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
      {result.value.items.length ? <Card className={styles.tablePanel}>
        <Table label={title} columns={columns} rows={[...result.value.items, ...more?.items ?? []]} getRowKey={row => row.id} stack />
      </Card> : <Card><EmptyState title={empty} description={emptyHelp} /></Card>}
      <RequestError error={error} />
      {cursor && <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
        const next = await load(cursor)
        setMore(previous => ({ ...next, items: [...previous?.items ?? [], ...next.items] }))
      })}>{t('app.more')}</Button>}
    </>}
  </>
}
