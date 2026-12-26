import { Button, Dialog } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../../api.js'

const labels = {
  en: { open: 'Archived templates', empty: 'There are no archived templates for this form.', restore: 'Restore', close: 'Close', loading: 'Loading templates…', retry: 'Try again' },
  tr: { open: 'Arşivdeki şablonlar', empty: 'Bu formun arşivinde şablon yok.', restore: 'Geri al', close: 'Kapat', loading: 'Şablonlar yükleniyor…', retry: 'Tekrar dene' },
} as const

type ArchiveCopy = (typeof labels)[keyof typeof labels]
type Restored = Awaited<ReturnType<ReturnType<typeof useApi>['restoreDocumentTemplate']>>

export function TemplateArchive({ formId, locale, disabled, restored }: {
  readonly formId: string; readonly locale: string; readonly disabled: boolean; readonly restored: (record: Restored) => void
}) {
  const [open, setOpen] = useState(false)
  const copy = locale.startsWith('tr') ? labels.tr : labels.en
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="ghost" disabled={disabled}>{copy.open}</Button></Dialog.Trigger>
    {open && <ArchiveContents formId={formId} copy={copy} restored={record => { restored(record); setOpen(false) }} />}
  </Dialog.Root>
}

function ArchiveContents({ formId, copy, restored }: {
  readonly formId: string; readonly copy: ArchiveCopy; readonly restored: (record: Restored) => void
}) {
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => collectPages((cursor, abort) => client.documentTemplates(formId, cursor, abort, 'archived'), signal),
    [client, formId])
  const [state, retry] = useResource(load)
  const { busy, error, run } = useAction()
  return <Dialog.Content portalContainer={document.body} aria-describedby={undefined} className="grid max-h-[85dvh] gap-3 overflow-y-auto">
    <Dialog.Title>{copy.open}</Dialog.Title>
    {state.kind === 'loading' && <p role="status" className="text-sm text-(--wf-color-muted)">{copy.loading}</p>}
    {state.kind === 'error' && <><RequestError error={state.error} /><Button variant="secondary" onClick={retry}>{copy.retry}</Button></>}
    {state.kind === 'ready' && (state.value.length ? <ul className="m-0 grid list-none gap-2 p-0">
      {state.value.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-(--wf-color-control-border)/50 p-3">
        <p className="m-0 text-sm font-medium">{item.name} <span className="text-xs text-(--wf-color-muted)">· v{item.version}</span></p>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => {
          void run(async () => {
            const current = await client.documentTemplate(item.id)
            restored(await client.restoreDocumentTemplate(item.id, current.etag))
          })
        }}>{copy.restore}</Button>
      </li>)}
    </ul> : <p className="text-sm text-(--wf-color-muted)">{copy.empty}</p>)}
    <RequestError error={error} />
    <Dialog.Close asChild><Button variant="ghost" disabled={busy} className="justify-self-end">{copy.close}</Button></Dialog.Close>
  </Dialog.Content>
}
