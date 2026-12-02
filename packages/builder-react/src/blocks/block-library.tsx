import { paletteLabel } from '@wrongform/builder-core'
import type { BlockCatalogEntry, BlockFragment } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Badge, Button, Dialog, Field, Input, LayersIcon, SearchIcon, Select, Tabs, Textarea } from '@wrongform/ui'
import { useDeferredValue, useEffect, useRef, useState } from 'react'

interface BlockWrite {
  readonly name: string
  readonly description: string
  readonly fragment: BlockFragment
}

export interface BlockLibraryConnection {
  readonly load: (signal: AbortSignal) => Promise<readonly BlockCatalogEntry[]>
  readonly create?: (input: BlockWrite, key: string, signal: AbortSignal) => Promise<unknown>
  readonly updateVersion?: (id: string, expectedVersion: number, input: BlockWrite, signal: AbortSignal) => Promise<{ readonly currentVersion: number }>
}

interface LibraryProps {
  readonly connection: BlockLibraryConnection
  readonly selectionCount: number
  readonly pack: (blockId?: string) => BlockFragment | undefined
  readonly canInsert: (block: BlockCatalogEntry) => boolean
  readonly insert: (block: BlockCatalogEntry) => boolean
  readonly onSaved: () => void
  readonly locale: string
  readonly t: FormViewProps['t']
}

type CatalogState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; blocks: readonly BlockCatalogEntry[] }

export function BlockLibrary(props: LibraryProps) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const { t } = props
  return <Dialog.Root open={open} onOpenChange={value => { if (!busy || value) setOpen(value) }}>
    <Dialog.Trigger asChild><Button variant="secondary"><LayersIcon width={17} height={17} />{t('builder.blocks')}</Button></Dialog.Trigger>
    {open && <Dialog.Content portalContainer={document.body} className="[inline-size:min(42rem,calc(100%-2rem))]!"
      onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
      <header className="grid gap-1">
        <Dialog.Title>{t('builder.blocks')}</Dialog.Title>
        <Dialog.Description>{t('builder.blockLibraryDescription')}</Dialog.Description>
      </header>
      <BlockLibraryPanel {...props} busy={busy} setBusy={setBusy} close={() => setOpen(false)} />
    </Dialog.Content>}
  </Dialog.Root>
}

function BlockLibraryPanel({ connection: { load, create, updateVersion }, selectionCount, pack, canInsert, insert, onSaved, locale, t, busy, setBusy, close }: LibraryProps & {
  readonly busy: boolean
  readonly setBusy: (busy: boolean) => void
  readonly close: () => void
}) {
  const [tab, setTab] = useState('library')
  const [query, setQuery] = useState('')
  const [destination, setDestination] = useState('new')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [catalog, setCatalog] = useState<CatalogState>({ kind: 'loading' })
  const [epoch, bumpEpoch] = useState(0)
  const [error, setError] = useState<'builder.blockSaveFailed' | 'builder.blockInvalidSelection' | 'builder.blockInsertFailed' | 'builder.blockSourceChanged'>()
  const [created, setCreated] = useState<{ readonly name: string; readonly version?: number }>()
  const attempt = useRef<{ input: string; key: string } | undefined>(undefined)
  const filter = useDeferredValue(query).trim().toLocaleLowerCase(locale)
  const entries = catalog.kind === 'ready' ? catalog.blocks.map(block => ({ block, title: paletteLabel(block.label, locale) })) : []
  const revisions = entries.flatMap(({ block, title }) => block.source === 'tenant' ? [{ block, title }] : [])
  const target = revisions.find(({ block }) => block.id === destination)?.block
  const filtered = entries.filter(({ title, block }) => `${title} ${block.description ?? ''}`.toLocaleLowerCase(locale).includes(filter))
    .sort((a, b) => a.title.localeCompare(b.title, locale))

  useEffect(() => {
    const request = new AbortController()
    void load(request.signal).then(blocks => {
      if (!request.signal.aborted) setCatalog({ kind: 'ready', blocks })
    }, () => {
      if (!request.signal.aborted) setCatalog({ kind: 'error' })
    })
    return () => request.abort()
  }, [load, epoch])

  function refresh() {
    setCatalog({ kind: 'loading' })
    bumpEpoch(previous => previous + 1)
  }

  async function save() {
    if (!create || busy || !name.trim()) return
    if (destination !== 'new' && (!target || !updateVersion)) return
    const fragment = pack(target?.id)
    if (!fragment) { setError('builder.blockInvalidSelection'); return }
    const input = { name: name.trim(), description: description.trim(), fragment }
    const signature = JSON.stringify(input)
    const key = attempt.current?.input === signature ? attempt.current.key : crypto.randomUUID()
    attempt.current = { input: signature, key }
    setBusy(true)
    setError(undefined)
    try {
      const signal = AbortSignal.timeout(10_000)
      const revision = target && updateVersion ? await updateVersion(target.id, target.version, input, signal) : undefined
      if (!revision) await create(input, key, signal)
      attempt.current = undefined
      setName('')
      setDescription('')
      setQuery('')
      setDestination('new')
      setCreated({ name: input.name, ...(revision && { version: revision.currentVersion }) })
      setTab('library')
      refresh()
      onSaved()
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'conflict.stale') {
        setError('builder.blockSourceChanged')
        refresh()
      } else setError('builder.blockSaveFailed')
    }
    finally { setBusy(false) }
  }

  return <>
    <Tabs.Root value={tab} onValueChange={value => { setTab(value); setError(undefined) }} className="grid min-w-0 gap-4">
      {create && <Tabs.List aria-label={t('builder.blocks')}>
        <Tabs.Trigger value="library" disabled={busy}>{t('builder.blockBrowse')}</Tabs.Trigger>
        <Tabs.Trigger value="save" disabled={!selectionCount || busy}>{t('builder.blockSaveSelection')}</Tabs.Trigger>
      </Tabs.List>}
      <Tabs.Content value="library" className="grid min-w-0 gap-3">
        {created && <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) px-3 py-2 text-sm [overflow-wrap:anywhere]">
          {created.version === undefined ? t('builder.blockSaved', { name: created.name })
            : t('builder.blockVersionSaved', { name: created.name, version: created.version })}
        </p>}
        {catalog.kind === 'loading' && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('app.loading')}</p>}
        {catalog.kind === 'error' && <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('builder.blockLoadFailed')}</p>
          <Button variant="secondary" onClick={refresh}>{t('app.retry')}</Button>
        </div>}
        {catalog.kind === 'ready' && <>
          <Field label={t('builder.blockSearch')}>{control => <span className="relative block">
            <SearchIcon width={16} height={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-(--wf-color-muted)" aria-hidden="true" />
            <Input {...control} type="search" value={query} className="ps-9" onChange={event => setQuery(event.currentTarget.value)} />
          </span>}</Field>
          {filtered.length ? <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
            {filtered.map(({ block, title }) => <li key={`${block.source}/${block.id}`} className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-(--wf-color-background) text-(--wf-color-muted)" aria-hidden="true"><LayersIcon width={18} height={18} /></span>
              <div className="grid min-w-36 flex-1 gap-1 [overflow-wrap:anywhere]">
                <h3 className="m-0 text-sm font-semibold">{title}</h3>
                {block.description && <p className="m-0 text-sm text-(--wf-color-muted)">{block.description}</p>}
                <div className="flex flex-wrap gap-1.5">
                  <Badge>{t(block.source === 'tenant' ? 'builder.blockOrganization' : 'builder.blockPlugin')}</Badge>
                  {block.source === 'tenant' && <Badge>{t('builder.blockVersion', { version: block.version })}</Badge>}
                  <span className="self-center text-xs text-(--wf-color-muted)">{t('builder.blockNodeCount', { count: Object.keys(block.fragment.nodes).length })}</span>
                </div>
              </div>
              <Button variant="secondary" type="button" aria-label={t('builder.blockInsertName', { name: title })} disabled={!canInsert(block)}
                onClick={() => { if (insert(block)) close(); else setError('builder.blockInsertFailed') }}>
                <AddIcon width={15} height={15} />{t('builder.blockInsert')}
              </Button>
            </li>)}
          </ul> : <p className="m-0 rounded-xl border border-dashed border-(--wf-color-border) p-4 text-sm text-(--wf-color-muted)">
            {t(filter ? 'builder.blockNoMatches' : 'builder.blockEmpty')}
          </p>}
        </>}
      </Tabs.Content>
      {create && <Tabs.Content value="save">
        <form className="grid min-w-0 gap-3" aria-busy={busy} onSubmit={event => { event.preventDefault(); void save() }}>
          <p className="m-0 text-sm text-(--wf-color-muted)">{t('builder.blockSelectedCount', { count: selectionCount })}</p>
          {updateVersion && revisions.length > 0 && <Field label={t('builder.blockSaveDestination')}>{control => <Select triggerProps={control}
            value={destination} disabled={busy} options={[{ value: 'new', label: t('builder.blockSaveNew') }, ...revisions.map(({ block, title }) => ({
              value: block.id, label: `${title} · ${t('builder.blockVersion', { version: block.version })}`,
            }))]} onValueChange={value => {
              const next = revisions.find(({ block }) => block.id === value)
              setDestination(value)
              setName(next?.title ?? '')
              setDescription(next?.block.description ?? '')
              setError(undefined)
            }} />}</Field>}
          <Field label={t('builder.blockName')} required>{control => <Input {...control} value={name} maxLength={120} disabled={busy}
            onChange={event => setName(event.currentTarget.value)} />}</Field>
          <Field label={t('builder.blockDescription')}>{control => <Textarea {...control} value={description} rows={2} maxLength={1_000} disabled={busy}
            onChange={event => setDescription(event.currentTarget.value)} />}</Field>
          <Button className="justify-self-end" type="submit" disabled={busy || !selectionCount || !name.trim() || destination !== 'new' && !target}>
            {t(target ? 'builder.blockSaveVersion' : 'builder.blockSave')}
          </Button>
        </form>
      </Tabs.Content>}
    </Tabs.Root>
    {error && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t(error)}</p>}
    <footer className="flex justify-end"><Dialog.Close asChild><Button variant="secondary" disabled={busy}>{t('settings.close')}</Button></Dialog.Close></footer>
  </>
}
