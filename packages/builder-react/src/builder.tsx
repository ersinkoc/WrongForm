import { createBuilderStore, newBuilderField, paletteLabel } from '@wrongform/builder-core'
import type { BuilderDraft, BuilderField, FormSchema, Node, NodeId, NodeRegistry, PageId, TransportFailure, WebSocketBuilderTransport } from '@wrongform/builder-core'
import { createDesignEngine, FormView } from '@wrongform/renderer'
import type { ClientFieldRegistry, FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, CheckIcon, Field, FileIcon, Input, Tabs, TextIcon, UsersIcon } from '@wrongform/ui'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import styles from './builder.module.css'

export interface BuilderProps {
  readonly title: string
  readonly backHref: string
  readonly draft: BuilderDraft
  readonly transport: WebSocketBuilderTransport
  readonly registry: NodeRegistry
  readonly engineRegistry: Parameters<typeof createDesignEngine>[1]
  readonly fieldRegistry: ClientFieldRegistry
  readonly fields: readonly BuilderField[]
  readonly canEdit: boolean
  readonly locale: string
  readonly t: FormViewProps['t']
}

const uploads = { async upload(): Promise<never> { throw new Error('Design mode does not accept uploads') } }
const noData = async () => []

function nodesOnPage(schema: FormSchema, children: readonly NodeId[]): Node[] {
  return children.flatMap(id => {
    const node = schema.nodes[id]
    if (!node) return []
    return 'children' in node ? [node, ...nodesOnPage(schema, node.children)] : [node]
  })
}

export function Builder({ title, backHref, draft, transport, registry, engineRegistry, fieldRegistry, fields, canEdit, locale, t }: BuilderProps) {
  const [notice, setNotice] = useState<'rejected' | 'history' | null>(null)
  const [failure, setFailure] = useState<TransportFailure | null>(null)
  const [store] = useState(() => createBuilderStore({ ...draft, registry,
    onRejected: () => setNotice('rejected'), onHistoryConflict: () => setNotice('history'), onSyncError: setFailure,
  }))
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const members = useSyncExternalStore(transport.subscribePresence, transport.getPresence, transport.getPresence)
  const { schema, pending, recovery, selection } = snapshot
  const [requestedPage, setPage] = useState<PageId | null>(null)
  const [search, setSearch] = useState('')
  const page = schema.pages.find(item => item.id === requestedPage) ?? schema.pages[0]
  const pageId = page?.id
  const pageNodes = useMemo(() => nodesOnPage(schema, page?.children ?? []), [schema, page])
  const selected = selection.length === 1 ? pageNodes.find(node => node.id === selection[0]) : undefined
  const selectedIds = useMemo(() => new Set(selection), [selection])
  const presence = useMemo(() => {
    const active = new Map<NodeId, string[]>()
    for (const member of members.slice(1)) for (const id of member.selection) {
      active.set(id, [...active.get(id) ?? [], member.displayName])
    }
    return active
  }, [members])
  const defaultLocale = schema.settings.defaultLocale
  const engine = useMemo(() => createDesignEngine(schema, engineRegistry, {
    now: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', locale: defaultLocale,
  }), [schema, engineRegistry, defaultLocale])
  const visibleFields = fields.filter(field => paletteLabel(field.label, locale).toLocaleLowerCase(locale).includes(search.trim().toLocaleLowerCase(locale)))
  const offline = failure?.code === 'offline' && pending.length > 0
  const fatal = failure !== null && failure.code !== 'offline'
  const edit = canEdit && !fatal

  useEffect(() => store.connect(transport), [store, transport])
  useEffect(() => { transport.setPresence({ selection, view: 'design', ...(pageId && { pageId }) }) }, [transport, selection, pageId])
  useEffect(() => {
    if (!pending.length) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => { window.removeEventListener('beforeunload', warn) }
  }, [pending.length])

  const labelOf = (node: Node) => node.label ? paletteLabel(node.label, defaultLocale) : 'key' in node ? node.key : t('form.group')
  const add = (field: BuilderField) => {
    if (!edit || !page) return
    setNotice(null)
    const node = newBuilderField(field, defaultLocale)
    store.dispatch([{ kind: 'node.insert', parent: { page: page.id }, index: page.children.length, node, descendants: [] }],
      { label: t('builder.addField', { field: paletteLabel(field.label, locale) }) })
    store.select([node.id])
  }

  return <main className={styles.editor} aria-label={t('builder.title')}>
    <header className={styles.toolbar}>
      <a href={backHref} className={styles.back}><FileIcon width={17} height={17} />{t('builder.back')}</a>
      <h1 className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-xl">{title}</h1>
      <div className={styles.toolbarActions}>
        {members.length > 1 && <span className={styles.people} aria-label={t('builder.online')}
          title={members.map(member => member.displayName).join(', ')}>
          <UsersIcon width={17} height={17} />{members.length}
        </span>}
        <p role="status" className={styles.saveState}>
          {!pending.length && !fatal && canEdit && <CheckIcon width={15} height={15} />}
          {t(fatal ? 'builder.saveFailed' : offline ? 'builder.offline' : pending.length ? 'builder.saving' : canEdit ? 'builder.saved' : 'builder.readOnly')}
        </p>
        {edit && <div className="flex shrink-0 gap-1" role="group" aria-label={t('builder.history')}>
          <Button variant="ghost" onClick={store.undo} disabled={!store.canUndo()}>{t('builder.undo')}</Button>
          <Button variant="ghost" onClick={store.redo} disabled={!store.canRedo()}>{t('builder.redo')}</Button>
        </div>}
      </div>
    </header>

    {(notice || recovery.length > 0 || fatal) && <div className={styles.notice} role="alert">
      {t(recovery.length > 0 ? 'builder.recovery' : notice === 'history' ? 'builder.historyChanged' : notice ? 'builder.operationRejected' : 'builder.saveFailed')}
    </div>}

    <div className={styles.workspace}>
      <aside className={styles.tools} aria-label={t('builder.tools')}>
        <Tabs.Root defaultValue={edit ? 'fields' : 'outline'}>
          <Tabs.List aria-label={t('builder.tools')}>
            {edit && <Tabs.Trigger value="fields">{t('builder.fields')}</Tabs.Trigger>}
            <Tabs.Trigger value="outline">{t('builder.outline')}</Tabs.Trigger>
          </Tabs.List>
          {edit && <Tabs.Content value="fields" className="grid gap-3 pt-3">
            <Field label={t('builder.searchFields')}>{control => <Input {...control} type="search" value={search}
              onChange={event => setSearch(event.currentTarget.value)} />}</Field>
            {visibleFields.length ? <ul className={styles.items}>{visibleFields.map(field => <li key={field.id}>
              <button type="button" className={styles.paletteItem} onClick={() => add(field)}
                aria-label={t('builder.addField', { field: paletteLabel(field.label, locale) })}>
                <span className={styles.fieldIcon}><TextIcon width={17} height={17} /></span>
                <span>{paletteLabel(field.label, locale)}</span><AddIcon className={styles.add} width={16} height={16} />
              </button>
            </li>)}</ul> : <p className={styles.hint}>{t(search ? 'builder.noMatches' : 'builder.noFields')}</p>}
          </Tabs.Content>}
          <Tabs.Content value="outline" className="grid gap-2 pt-3">
            {pageNodes.length ? <ul className={styles.items}>{pageNodes.map(node => <li key={node.id}>
              <button type="button" className={styles.outlineItem} aria-pressed={selectedIds.has(node.id)} onClick={() => store.select([node.id])}>
                <FileIcon width={16} height={16} />{labelOf(node)}
              </button>
            </li>)}</ul> : <p className={styles.hint}>{t('builder.emptyOutline')}</p>}
          </Tabs.Content>
        </Tabs.Root>
      </aside>

      <section className={styles.canvas} aria-label={t('builder.canvas')}>
        {schema.pages.length > 1 && <nav className={styles.pages} aria-label={t('builder.pages')}>
          {schema.pages.map((item, index) => <Button key={item.id} variant={pageId === item.id ? 'secondary' : 'ghost'}
            aria-current={pageId === item.id ? 'page' : undefined} onClick={() => { setPage(item.id); store.select([]) }}>
            {item.title ? paletteLabel(item.title, defaultLocale) : t('builder.page', { number: index + 1 })}
          </Button>)}
        </nav>}
        <div className={styles.paper}>
          {!engine && <p role="alert">{t('builder.previewFailed')}</p>}
          {engine && page && <FormView schema={schema} engine={engine} registry={fieldRegistry} mode="design" pageId={page.id}
            locale={defaultLocale} t={t} uploads={uploads} dataSource={noData}
            design={{ selected: selectedIds, presence, onSelect: (id, mode) => store.select([id], mode) }} />}
          {engine && !pageNodes.length && <div className={styles.blank}>
            <span className={styles.blankIcon}><FileIcon width={25} height={25} /></span>
            <p>{t(edit ? 'builder.addFirst' : 'builder.emptyOutline')}</p>
          </div>}
        </div>
      </section>

      {edit && <aside className={styles.inspector} aria-label={t('builder.inspector')}>
        <h2>{t('builder.inspector')}</h2>
        {selected ? <LabelEditor key={selected.id} label={labelOf(selected)} t={t} save={value => {
          setNotice(null)
          store.dispatch([{ kind: 'node.set', nodeId: selected.id, path: ['label', defaultLocale], value }], { label: t('builder.renameField') })
        }} /> : <p className={styles.hint}>{t('builder.selectField')}</p>}
      </aside>}
    </div>
  </main>
}

function LabelEditor({ label, t, save }: { readonly label: string; readonly t: BuilderProps['t']; readonly save: (label: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const text = (draft ?? label).trim()
  return <form className="grid gap-3" onSubmit={event => {
    event.preventDefault()
    if (!text || text === label) return
    save(text)
    setDraft(null)
  }}>
    <Field label={t('builder.fieldName')} required>{control => <Input {...control} value={draft ?? label} maxLength={200}
      onChange={event => setDraft(event.currentTarget.value)} />}</Field>
    <Button className="justify-self-start" type="submit" variant="secondary" disabled={!text || text === label}>{t('builder.applyName')}</Button>
  </form>
}
