import { bulkLinkRecipientsSchema, WrongformApiError } from '@wrongform/sdk'
import type { BulkFormLink, CreateBulkFormLinks, FormLink } from '@wrongform/sdk'
import { Badge, Button, Dialog, Field, Input, Switch } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey } from '../../api.js'
import { useMessages } from '../../i18n.js'

const maxUploadBytes = 262_144
const maxCsvCharacters = 131_072

async function readRecipients(file: File): Promise<CreateBulkFormLinks | undefined> {
  const name = file.name.toLowerCase()
  if (file.size === 0 || file.size > maxUploadBytes) return
  const source = await file.text()
  if (name.endsWith('.csv')) return source.length <= maxCsvCharacters ? { csv: source } : undefined
  if (!name.endsWith('.json')) return
  let input: unknown
  try { input = JSON.parse(source.replace(/^\uFEFF/u, '')) } catch { return }
  const parsed = bulkLinkRecipientsSchema.safeParse(input)
  if (parsed.success) return { recipients: parsed.data }
}

function csvCell(value: string): string {
  const text = /^[=+\-@\t\r\n]/u.test(value) ? "'" + value : value
  return '"' + text.replaceAll('"', '""') + '"'
}

function downloadLinks(items: readonly BulkFormLink[]): void {
  const rows = [
    ['email', 'name', 'url', 'delivery'],
    ...items.map(({ link, url, delivery }) => [link.recipient?.email ?? '', link.recipient?.name ?? '', url ?? '', delivery]),
  ]
  const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
  const address = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = address
  anchor.download = 'form-links.csv'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(address), 0)
}

export function BulkLinksDialog({ formId, onCreated }: {
  readonly formId: string
  readonly onCreated: (links: readonly FormLink[]) => void
}) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={next => { if (next) setOpen(true) }}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('share.bulkOpen')}</Button></Dialog.Trigger>
    {open && <BulkLinksContent formId={formId} onCreated={onCreated} close={() => setOpen(false)} />}
  </Dialog.Root>
}

function BulkLinksContent({ formId, onCreated, close }: {
  readonly formId: string
  readonly onCreated: (links: readonly FormLink[]) => void
  readonly close: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const creationKey = useCreationKey()
  const { busy, error, run } = useAction()
  const [file, setFile] = useState<File | null>(null)
  const [sendEmail, setSendEmail] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const [items, setItems] = useState<readonly BulkFormLink[] | null>(null)
  const download = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (items) download.current?.focus() }, [items])
  const apiError = error instanceof WrongformApiError ? error : undefined
  const issue = invalid || apiError?.status === 422 || apiError?.status === 413 ? 'share.bulkInvalid' : apiError?.code === 'plugin.unavailable' ? 'share.bulkMailUnavailable' : undefined

  return <Dialog.Content portalContainer={document.body} className="gap-5" aria-busy={busy}
    onEscapeKeyDown={event => { if (busy) event.preventDefault(); else close() }}
    onPointerDownOutside={event => { if (busy) event.preventDefault(); else close() }}>
    <header className="grid gap-1">
      <Dialog.Title>{t('share.bulkOpen')}</Dialog.Title>
      <Dialog.Description>{t(items ? (items.some(item => item.url !== null) ? 'share.bulkKeep' : 'share.bulkReplay') : 'share.bulkHint')}</Dialog.Description>
    </header>
    {items ? <div className="grid min-w-0 gap-4">
      <p className="m-0 font-semibold" role="status">{t('share.bulkReady', { count: items.length })}</p>
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {items.map(({ link, delivery }) => <li key={link.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-(--wf-color-border) p-2 text-sm">
          <span className="min-w-0 wrap-anywhere">{link.recipient?.email}</span>
          <Badge tone={delivery === 'failed' ? 'danger' : delivery === 'sent' ? 'success' : 'neutral'}>{t(`share.delivery.${delivery}`)}</Badge>
        </li>)}
      </ul>
      <footer className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={close}>{t('share.done')}</Button>
        <Button ref={download} onClick={() => downloadLinks(items)}>{t('share.bulkDownload')}</Button>
      </footer>
    </div> : <form className="grid min-w-0 gap-4" onSubmit={event => {
      event.preventDefault()
      if (!file) return
      setInvalid(false)
      void run(async () => {
        const input = await readRecipients(file)
        if (!input) { setInvalid(true); return }
        const body = { ...input, sendEmail }
        const result = await client.createBulkFormLinks(formId, body, creationKey(body))
        onCreated(result.items.map(item => item.link))
        setItems(result.items)
      })
    }}>
      <Field label={t('share.bulkFile')} description={t('share.bulkFileHint')} required>{control =>
        <Input {...control} type="file" accept=".csv,.json,text/csv,application/json" className="w-full min-w-0" disabled={busy}
          onChange={event => { setFile(event.target.files?.[0] ?? null); setInvalid(false) }} />
      }</Field>
      <Field label={t('share.bulkEmail')} description={t('share.bulkEmailHint')}>{control =>
        <Switch {...control} checked={sendEmail} onCheckedChange={setSendEmail} disabled={busy} />
      }</Field>
      {issue ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t(issue)}</p> : <RequestError error={error} />}
      <footer className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={close} disabled={busy}>{t('settings.cancel')}</Button>
        <Button type="submit" disabled={!file || busy}>{t('share.bulkCreate')}</Button>
      </footer>
    </form>}
  </Dialog.Content>
}
