import type { DatasetRecord, Revision } from '@wrongform/sdk'
import { AlertDialog, Badge, Button, Card, EmptyState, FolderIcon, Tabs } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { datasetsPath, Link, navigate, useRoute } from '../../../router.js'
import { DatasetForm } from './dataset-form.js'
import { DatasetRows } from './dataset-rows.js'

function datasetPath(id: string) { return datasetsPath + '?' + new URLSearchParams({ dataset: id }) }

function DatasetCards({ firstPage, archived }: {
  readonly firstPage: { readonly items: readonly DatasetRecord[]; readonly nextCursor: string | null }
  readonly archived: boolean
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [items, setItems] = useState(firstPage.items)
  const [cursor, setCursor] = useState(firstPage.nextCursor)
  if (!items.length) return <Card><EmptyState title={t(archived ? 'datasets.noArchived' : 'datasets.empty')}
    description={!archived && t('datasets.emptyHelp')} /></Card>
  return <div className="grid gap-3">
    <ul className="m-0 grid min-w-0 list-none gap-3 p-0 md:grid-cols-2 2xl:grid-cols-3">
      {items.map(item => <li key={item.id} className="min-w-0">
        <Link href={datasetPath(item.id)} className="group flex min-w-0 items-center gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-inherit no-underline transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--wf-color-focus)">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--wf-color-background) text-(--wf-color-primary)"><FolderIcon width={20} height={20} /></span>
          <div className="grid min-w-0 gap-1">
            <strong className="wrap-anywhere group-hover:underline">{item.name}</strong>
            <span className="text-sm text-(--wf-color-muted)">{t('datasets.rowCount', { count: item.rowCount })}</span>
          </div>
        </Link>
      </li>)}
    </ul>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      const page = await client.datasets(archived, cursor)
      setItems(previous => [...previous, ...page.items])
      setCursor(page.nextCursor)
    })}>{t('datasets.more')}</Button>}
  </div>
}

function DatasetList({ archived }: { readonly archived: boolean }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.datasets(archived, null, signal), [client, archived])
  const [result, reload] = useResource(query)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>
  return <DatasetCards firstPage={result.value} archived={archived} />
}

function ArchiveDataset({ name, archive, busy }: { readonly name: string; readonly archive: () => void; readonly busy: boolean }) {
  const { t } = useMessages()
  return <AlertDialog.Root>
    <AlertDialog.Trigger asChild><Button variant="ghost" disabled={busy}>{t('settings.archive')}</Button></AlertDialog.Trigger>
    <AlertDialog.Content className="grid gap-4">
      <AlertDialog.Title>{t('datasets.archiveTitle', { name })}</AlertDialog.Title>
      <AlertDialog.Description>{t('datasets.archiveDescription')}</AlertDialog.Description>
      <footer className="flex flex-wrap justify-end gap-2">
        <AlertDialog.Cancel asChild><Button variant="secondary">{t('settings.cancel')}</Button></AlertDialog.Cancel>
        <AlertDialog.Action asChild><Button variant="danger" onClick={archive}>{t('settings.archive')}</Button></AlertDialog.Action>
      </footer>
    </AlertDialog.Content>
  </AlertDialog.Root>
}

function Detail({ initial, back }: { readonly initial: Revision<DatasetRecord>; readonly back: () => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [record, setRecord] = useState(initial)
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  const { value: data, etag } = record
  const { id, name, rowCount, activeVersion, archivedAt } = data
  const number = new Intl.NumberFormat(locale)
  return <>
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="grid min-w-0 gap-1">
        <PageHeading>{name}</PageHeading>
        <div className="flex flex-wrap items-center gap-2 text-sm text-(--wf-color-muted)">
          {archivedAt && <Badge>{t('datasets.archivedStatus')}</Badge>}
          <span>{t('datasets.rowCount', { count: rowCount })}</span>
          {activeVersion > 0 && <span>{t('datasets.version', { number: number.format(activeVersion) })}</span>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={back}>{t('datasets.back')}</Button>
        {archivedAt ? <Button disabled={busy} onClick={() => void run(async () => setRecord(await client.restoreDataset(id, etag)))}>{t('datasets.restore')}</Button>
          : <ArchiveDataset name={name} busy={busy} archive={() => void run(async () => { await client.archiveDataset(id, etag); back() })} />}
      </div>
    </header>
    {archivedAt ? <Card><p className="m-0 text-sm">{t('datasets.archiveDescription')}</p><RequestError error={error} /></Card>
      : <Tabs.Root defaultValue="rows" className="min-w-0">
        <Tabs.List aria-label={t('navigation.datasets')} className="mb-4">
          <Tabs.Trigger value="rows">{t('datasets.rows')}</Tabs.Trigger>
          <Tabs.Trigger value="settings">{t('datasets.settings')}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="rows"><DatasetRows record={record} onChange={setRecord} /></Tabs.Content>
        <Tabs.Content value="settings">
          <DatasetForm key={etag} initial={data} busy={busy} error={error} saved={saved}
            onSave={({ name, columns, rowKeyColumn }) => void run(async () => {
              setSaved(false)
              setRecord(await client.updateDataset(id, activeVersion ? { name } : { name, columns, rowKeyColumn }, etag))
              setSaved(true)
            })} />
        </Tabs.Content>
      </Tabs.Root>}
    {error && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      setSaved(false)
      setRecord(await client.dataset(id))
    })}>{t('settings.reload')}</Button>}
  </>
}

function DatasetDetail({ id, back }: { readonly id: string; readonly back: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.dataset(id, signal), [client, id])
  const [record, reload] = useResource(query)
  if (record.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (record.kind === 'error') return <><RequestError error={record.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    <Button variant="ghost" onClick={back}>{t('datasets.back')}</Button></>
  return <Detail initial={record.value} back={back} />
}

function DatasetCreate({ back }: { readonly back: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const keyFor = useCreationKey()
  const { busy, error, run } = useAction()
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PageHeading>{t('datasets.create')}</PageHeading><Button variant="secondary" onClick={back}>{t('datasets.back')}</Button>
    </div>
    <DatasetForm busy={busy} error={error} onSave={input => void run(async () => {
      const created = await client.createDataset(input, keyFor(input))
      navigate(datasetPath(created.value.id), true)
    })} />
  </>
}

export default function Datasets() {
  const { t } = useMessages()
  const { searchParams } = useRoute()
  const back = () => navigate(datasetsPath)
  const selected = searchParams.get('dataset')
  if (selected) return <DatasetDetail key={selected} id={selected} back={back} />
  if (searchParams.has('new')) return <DatasetCreate back={back} />
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PageHeading>{t('navigation.datasets')}</PageHeading>
      <Button onClick={() => navigate(datasetsPath + '?new=1')}>{t('datasets.create')}</Button>
    </div>
    <Tabs.Root defaultValue="active">
      <Tabs.List aria-label={t('navigation.datasets')} className="mb-4">
        <Tabs.Trigger value="active">{t('datasets.active')}</Tabs.Trigger>
        <Tabs.Trigger value="archived">{t('datasets.archived')}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="active"><DatasetList archived={false} /></Tabs.Content>
      <Tabs.Content value="archived"><DatasetList archived /></Tabs.Content>
    </Tabs.Root>
  </>
}
