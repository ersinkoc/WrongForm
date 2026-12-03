import { WrongformApiError } from '@wrongform/sdk'
import { IconButton, Toast } from '@wrongform/ui'
import { CloseIcon } from '@wrongform/ui/icons'
import { useEffect, useState } from 'react'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { formExportPath, Link } from '../../router.js'

interface NoticeList {
  readonly formId: string
  readonly exportIds: readonly string[]
  readonly onDismiss: (id: string) => void
}

export function ExportNotices({ formId, exportIds, onDismiss }: NoticeList) {
  if (!exportIds.length) return null
  return <Toast.Provider duration={10_000}>
    {exportIds.map(id => <ExportNotice key={id} id={id} formId={formId} onDismiss={onDismiss} />)}
    <Toast.Viewport />
  </Toast.Provider>
}

function ExportNotice({ id, formId, onDismiss }: Omit<NoticeList, 'exportIds'> & { readonly id: string }) {
  const { t } = useMessages()
  const client = useApi()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let next: ReturnType<typeof setTimeout> | undefined
    async function read() {
      try {
        const job = await client.responseExport(id, signal)
        if (signal.aborted) return
        if (job.formId !== formId || job.status === 'failed') { onDismiss(id); return }
        if (job.status === 'ready') {
          if (job.expiresAt && Date.parse(job.expiresAt) > Date.now()) setReady(true)
          else onDismiss(id)
          return
        }
        next = setTimeout(() => { void read() }, 1_000)
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof WrongformApiError && [401, 403, 404].includes(error.status)) onDismiss(id)
        else next = setTimeout(() => { void read() }, 5_000)
      }
    }
    void read()
    return () => { controller.abort(); clearTimeout(next) }
  }, [client, id, formId, onDismiss])
  if (!ready) return null
  return <Toast.Root defaultOpen type="background" tone="success" onOpenChange={open => { if (!open) onDismiss(id) }}>
    <div className="flex min-w-0 items-start justify-between gap-3">
      <div className="grid gap-1">
        <Toast.Title>{t('export.readyNotice')}</Toast.Title>
        <Toast.Action asChild altText={t('export.view')}>
          <Link className="text-sm font-medium underline underline-offset-2" href={formExportPath(formId, id)} onClick={() => onDismiss(id)}>
            {t('export.view')}
          </Link>
        </Toast.Action>
      </div>
      <Toast.Close asChild><IconButton label={t('export.close')}><CloseIcon /></IconButton></Toast.Close>
    </div>
  </Toast.Root>
}
