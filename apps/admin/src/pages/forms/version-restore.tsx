import { WrongformApiError } from '@wrongform/sdk'
import type { FormRestoreResult, FormVersionSummary } from '@wrongform/sdk'
import { AlertDialog, Button } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource } from '../../api.js'
import styles from '../../app.module.css'
import { useMessages } from '../../i18n.js'
import { formBuilderPath } from '../../router.js'

interface RestoreVersionProps {
  readonly formId: string
  readonly version: FormVersionSummary
}

export function VersionRestore(props: RestoreVersionProps) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    <AlertDialog.Trigger asChild><Button variant="ghost" aria-label={t('forms.restoreVersion', { version: props.version.version })}>
      {t('forms.restoreDraft')}
    </Button></AlertDialog.Trigger>
    {open && <RestorePanel {...props} />}
  </AlertDialog.Root>
}

function RestorePanel({ formId, version }: RestoreVersionProps) {
  const api = useApi()
  const { t } = useMessages()
  const getKey = useCreationKey()
  const load = useCallback((signal: AbortSignal) => api.form(formId, signal), [formId, api])
  const [latest, reload] = useResource(load)
  const { run, busy, error } = useAction()
  const [conflict, setConflict] = useState<number>()
  const [result, setResult] = useState<FormRestoreResult>()
  const current = latest.kind === 'ready' ? latest.value.value.draftRev : undefined
  const stale = current !== undefined && current === conflict

  function restore() {
    if (busy || stale || current === undefined) return
    const input = { versionId: version.id, expectedDraftRev: current }
    void run(async () => {
      try { setResult(await api.restoreForm(formId, input, getKey(input))) }
      catch (failure) {
        if (failure instanceof WrongformApiError && failure.code === 'conflict.stale') setConflict(current)
        throw failure
      }
    })
  }

  return <AlertDialog.Content className="grid min-w-0 gap-4" onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
    <header className="grid gap-1">
      <AlertDialog.Title>{t('forms.restoreVersion', { version: version.version })}</AlertDialog.Title>
      <AlertDialog.Description>{t('forms.restoreDescription', { version: version.version })}</AlertDialog.Description>
    </header>
    {result ? <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm">
      {t(result.restored ? 'forms.restoreDone' : 'forms.restoreUnchanged', { revision: result.rev })}
    </p> : <>
      {latest.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
      {latest.kind === 'error' && <>
        <RequestError error={latest.error} />
        <Button variant="secondary" className="justify-self-start" onClick={reload}>{t('app.retry')}</Button>
      </>}
      {current !== undefined && <p className="m-0 text-sm text-(--wf-color-muted)">{t('forms.restoreRevision', { revision: current })}</p>}
      {stale && <div className="grid justify-items-start gap-2">
        <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('forms.restoreStale')}</p>
        <Button variant="secondary" onClick={reload}>{t('forms.restoreRefresh')}</Button>
      </div>}
      {!(error instanceof WrongformApiError && error.code === 'conflict.stale') && <RequestError error={error} />}
    </>}
    <footer className="flex flex-wrap justify-end gap-2">
      <AlertDialog.Cancel asChild><Button variant="secondary" disabled={busy}>{t(result ? 'settings.close' : 'settings.cancel')}</Button></AlertDialog.Cancel>
      {result ? <a href={formBuilderPath(formId)} className={`${styles.primaryLink} rounded-lg px-4 py-2 font-semibold`}>{t('forms.restoreOpen')}</a>
        : <AlertDialog.Action asChild><Button disabled={current === undefined || busy || stale} onClick={event => {
          event.preventDefault()
          restore()
        }}>{t('forms.restoreDraft')}</Button></AlertDialog.Action>}
    </footer>
  </AlertDialog.Content>
}
