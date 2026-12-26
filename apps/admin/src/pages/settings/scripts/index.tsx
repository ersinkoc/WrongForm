import { tenantScriptKinds } from '@wrongform/sdk'
import type { TenantScriptKind, TenantScriptSummary } from '@wrongform/sdk'
import { Badge, Button, Card, Dialog, EmptyState, FileIcon, Input, Select } from '@wrongform/ui'
import { useCallback, useId, useState } from 'react'
import { RequestError, useAction, useActiveTenantId, useApi, useCreationKey, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { Link, navigate, scriptsPath, useRoute } from '../../../router.js'
import { ScriptDraft } from './draft.js'

const starter = 'export default function (args, ctx) {\n  return args\n}\n'
const namePattern = '[a-z][a-z0-9_]{0,62}'

function scriptPath(id: string) { return scriptsPath + '?' + new URLSearchParams({ script: id }) }

function CreateScript() {
  const { t } = useMessages()
  const client = useApi()
  const key = useCreationKey()
  const { run, busy, error } = useAction()
  const id = useId()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<TenantScriptKind>('function')
  return <Dialog.Root>
    <Dialog.Trigger asChild><Button>{t('scripts.new')}</Button></Dialog.Trigger>
    <Dialog.Content className="grid gap-4" portalContainer={document.body}>
      <Dialog.Title>{t('scripts.new')}</Dialog.Title>
      <Dialog.Description>{t('scripts.createDescription')}</Dialog.Description>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault()
        const input = { name, kind, source: starter }
        void run(async () => navigate(scriptPath((await client.createTenantScript(input, key(input))).value.id)))
      }}>
        <div className="grid gap-1">
          <label htmlFor={id} className="font-medium">{t('scripts.name')}</label>
          <Input id={id} required pattern={namePattern} maxLength={63} value={name} onChange={event => setName(event.currentTarget.value)}
            aria-describedby={id + '-help'} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <small id={id + '-help'} className="text-(--wf-color-muted)">{t('scripts.nameHelp')}</small>
        </div>
        <div className="grid gap-1">
          <span id={id + '-kind'} className="font-medium">{t('scripts.kind')}</span>
          <Select value={kind} onValueChange={value => {
            const next = tenantScriptKinds.find(item => item === value)
            if (next) setKind(next)
          }} triggerProps={{ 'aria-labelledby': id + '-kind' }} portalContainer={document.body}
          options={tenantScriptKinds.map(item => ({ value: item, label: t(`scripts.kind.${item}`) }))} />
        </div>
        <RequestError error={error} />
        <footer className="flex flex-wrap justify-end gap-2">
          <Dialog.Close asChild><Button type="button" variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
          <Button type="submit" disabled={busy || !name}>{t('scripts.create')}</Button>
        </footer>
      </form>
    </Dialog.Content>
  </Dialog.Root>
}

function ScriptList({ first }: { readonly first: { readonly items: readonly TenantScriptSummary[]; readonly nextCursor: string | null } }) {
  const { t } = useMessages()
  const client = useApi()
  const { run, busy, error } = useAction()
  const [items, setItems] = useState(first.items)
  const [cursor, setCursor] = useState(first.nextCursor)
  if (items.length === 0) return <Card><EmptyState title={t('scripts.empty')} description={t('scripts.emptyHelp')} /></Card>
  return <div className="grid gap-3">
    <ul className="m-0 grid min-w-0 list-none gap-3 p-0 md:grid-cols-2 2xl:grid-cols-3">
      {items.map(item => <li key={item.id} className="min-w-0">
        <Link href={scriptPath(item.id)} className="group flex min-w-0 items-start gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-inherit no-underline transition-[border-color,box-shadow] hover:border-(--wf-color-focus) hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--wf-color-focus)">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--wf-color-background) text-(--wf-color-primary)"><FileIcon width={20} height={20} /></span>
          <div className="grid min-w-0 gap-2">
            <strong className="wrap-anywhere group-hover:underline">{item.name}</strong>
            <div className="flex flex-wrap items-center gap-2 text-sm text-(--wf-color-muted)">
              <Badge>{t(`scripts.kind.${item.kind}`)}</Badge>
              <span>{t('scripts.version', { number: item.latestVersion })}</span>
            </div>
          </div>
        </Link>
      </li>)}
    </ul>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      const next = await client.tenantScripts(cursor)
      setItems(previous => [...previous, ...next.items])
      setCursor(next.nextCursor)
    })}>{t('scripts.loadMore')}</Button>}
  </div>
}

function ScriptLibrary() {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.tenantScripts(null, signal), [client])
  const [result, reload] = useResource(query)
  return <>
    <header className="flex flex-wrap items-end justify-between gap-3">
      <PageHeading>{t('navigation.scripts')}</PageHeading>
      <CreateScript />
    </header>
    {result.kind === 'ready' && <ScriptList first={result.value} />}
    {result.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {result.kind === 'error' && <><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>}
  </>
}

export default function Scripts() {
  const tenant = useActiveTenantId()
  const id = useRoute().searchParams.get('script')
  return <section className="grid w-full min-w-0 max-w-[86rem] gap-5 justify-self-stretch">
    {id ? <ScriptDraft key={tenant + '/' + id} id={id} /> : <ScriptLibrary key={tenant} />}
  </section>
}
