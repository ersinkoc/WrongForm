import { WrongformApiError } from '@wrongform/sdk'
import type { Revision, TenantScriptDetail } from '@wrongform/sdk'
import { Badge, Button, Card } from '@wrongform/ui'
import { useCallback, useEffect, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { Link, scriptsPath } from '../../../router.js'
import { ActivateScriptVersion } from './activate.js'
import { ScriptHistory } from './history.js'
import { ScriptPreview } from './preview.js'
import { ScriptSourceEditor } from './source-editor.js'

function Editor({ initial }: { readonly initial: Revision<TenantScriptDetail> }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [record, setRecord] = useState({ value: initial.value.script, etag: initial.etag })
  const [baseline, setBaseline] = useState(initial.value.latest.source)
  const [source, setSource] = useState(baseline)
  const [notice, setNotice] = useState<{ readonly event: 'saved' | 'activated'; readonly version: number } | null>(null)
  const { id, name, kind, status, latestVersion, activeVersion } = record.value
  const editing = status !== 'archived'
  const dirty = editing && source !== baseline
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  const byteCount = new TextEncoder().encode(source).length
  const oversized = byteCount > 32_768
  const number = new Intl.NumberFormat(locale)

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function save() {
    setNotice(null)
    void run(async () => {
      const updated = await client.appendTenantScriptVersion(id, source, record.etag)
      setRecord(updated)
      setBaseline(source)
      setNotice({ event: 'saved', version: updated.value.latestVersion })
    })
  }

  function activate(version: number) {
    setNotice(null)
    void run(async () => {
      const updated = await client.activateTenantScriptVersion(id, version, record.etag)
      setRecord(updated)
      setNotice({ event: 'activated', version })
    })
  }

  return <>
    <header className="grid gap-3">
      <Link href={scriptsPath} className="justify-self-start text-sm font-medium underline-offset-4 hover:underline">{t('scripts.all')}</Link>
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="grid min-w-0 gap-2 wrap-anywhere">
          <PageHeading>{name}</PageHeading>
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{t(`scripts.kind.${kind}`)}</Badge>
            <Badge>{activeVersion == null ? t(`scripts.status.${status}`) : t('scripts.activeVersion', { number: activeVersion })}</Badge>
            <span className="text-sm text-(--wf-color-muted)">{t('scripts.draftVersion', { number: latestVersion })}</span>
          </div>
        </div>
        {editing && <div className="flex flex-wrap items-center gap-2">
          <ScriptPreview source={source} disabled={busy || oversized || byteCount === 0} />
          {activeVersion !== latestVersion && <ActivateScriptVersion version={latestVersion} activate={activate} disabled={busy || stale} />}
          <Button disabled={busy || !dirty || stale || oversized || byteCount === 0} onClick={save}>{t('scripts.save')}</Button>
        </div>}
      </div>
    </header>
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <Card className="grid min-w-0 gap-3">
        <ScriptSourceEditor value={source} disabled={busy} invalid={oversized}
          {...(editing && { onChange: (value: string) => { setSource(value); setNotice(null) } })} />
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm text-(--wf-color-muted)">
          <span>{t('scripts.sourceSize', { used: number.format(byteCount), max: number.format(32_768) })}</span>
          {notice && <span role="status">{t(`scripts.${notice.event}`, { number: notice.version })}</span>}
          {dirty && <span>{t('scripts.unsaved')}</span>}
        </div>
        {oversized && <p className="m-0 text-sm" role="alert">{t('scripts.tooLarge')}</p>}
        <RequestError error={error} />
        {stale && <div className="grid gap-2">
          <p className="m-0 text-sm">{t('scripts.staleHelp')}</p>
          <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
            const latest = await client.tenantScript(id)
            setRecord({ value: latest.value.script, etag: latest.etag })
            setBaseline(latest.value.latest.source)
            if (latest.value.script.status === 'archived') setSource(latest.value.latest.source)
          })}>{t('scripts.loadLatest')}</Button>
        </div>}
      </Card>
      <ScriptHistory key={latestVersion} id={id} activeVersion={activeVersion ?? null}
        disabled={busy || stale} {...(editing && { activate })} />
    </div>
  </>
}

export function ScriptDraft({ id }: { readonly id: string }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.tenantScript(id, signal), [client, id])
  const [result, reload] = useResource(query)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid gap-3">
    <Link href={scriptsPath}>{t('scripts.all')}</Link>
    <RequestError error={result.error} /><Button variant="secondary" className="justify-self-start" onClick={reload}>{t('app.retry')}</Button>
  </div>
  return <Editor initial={result.value} />
}
