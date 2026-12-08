import type { TenantScriptVersionSummary } from '@wrongform/sdk'
import { Button, Card, Dialog } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { ActivateScriptVersion } from './activate.js'
import { ScriptSourceEditor } from './source-editor.js'

function SavedSource({ id, version }: { readonly id: string; readonly version: number }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.tenantScriptVersion(id, version, signal), [client, id, version])
  const [result, reload] = useResource(query)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid gap-2">
    <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  return <ScriptSourceEditor value={result.value.source} />
}

interface HistoryActions {
  readonly activeVersion: number | null
  readonly disabled: boolean
  readonly activate?: (version: number) => void
}

function VersionRow({ id, item, actions }: { readonly id: string; readonly item: TenantScriptVersionSummary; readonly actions: HistoryActions }) {
  const { t, locale } = useMessages()
  const label = t('scripts.version', { number: item.version })
  return <li className="grid gap-1">
    <Dialog.Root>
      <Dialog.Trigger asChild><Button variant="secondary" className="w-full justify-start">{label}</Button></Dialog.Trigger>
      <Dialog.Content className="grid gap-4" portalContainer={document.body}>
        <Dialog.Title>{label}</Dialog.Title>
        <Dialog.Description>{t('scripts.readOnlyVersion')}</Dialog.Description>
        <SavedSource id={id} version={item.version} />
        <footer className="flex flex-wrap justify-end gap-2">
          {actions.activate && actions.activeVersion !== item.version && <ActivateScriptVersion version={item.version}
            disabled={actions.disabled} activate={actions.activate} />}
          <Dialog.Close asChild><Button variant="secondary">{t('scripts.close')}</Button></Dialog.Close>
        </footer>
      </Dialog.Content>
    </Dialog.Root>
    <time className="px-1 text-xs text-(--wf-color-muted)" dateTime={item.createdAt}>
      {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.createdAt))}
    </time>
  </li>
}

function VersionList({ id, first, actions }: {
  readonly id: string
  readonly first: { readonly items: readonly TenantScriptVersionSummary[]; readonly nextCursor: string | null }
  readonly actions: HistoryActions
}) {
  const { t } = useMessages()
  const client = useApi()
  const { run, busy, error } = useAction()
  const [items, setItems] = useState(first.items)
  const [cursor, setCursor] = useState(first.nextCursor)
  return <>
    <ol className="m-0 grid list-none gap-3 p-0">
      {items.map(item => <VersionRow key={item.version} id={id} item={item} actions={actions} />)}
    </ol>
    <RequestError error={error} />
    {cursor && <Button variant="ghost" disabled={busy} onClick={() => void run(async () => {
      const next = await client.tenantScriptVersions(id, cursor)
      setItems(previous => [...previous, ...next.items])
      setCursor(next.nextCursor)
    })}>{t('scripts.loadMore')}</Button>}
  </>
}

export function ScriptHistory({ id, ...actions }: { readonly id: string } & HistoryActions) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.tenantScriptVersions(id, null, signal), [client, id])
  const [result, reload] = useResource(query)
  return <Card className="grid min-w-0 content-start gap-4">
    <h2 className="m-0 text-base font-semibold">{t('scripts.history')}</h2>
    {result.kind === 'ready' && <VersionList id={id} first={result.value} actions={actions} />}
    {result.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {result.kind === 'error' && <><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>}
  </Card>
}
