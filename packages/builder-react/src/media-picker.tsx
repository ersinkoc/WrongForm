import type { FileRef } from '@wrongform/plugin-sdk/client'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, Dialog, FileIcon, LocalImagePreview, TrashIcon } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'

type Translate = FormViewProps['t']
interface MediaPage {
  readonly items: readonly FileRef[]
  readonly nextCursor: string | null
}

export interface BuilderMediaLibrary {
  list(cursor: string | null, signal: AbortSignal): Promise<MediaPage>
  upload(file: File, key: string, signal: AbortSignal): Promise<{ readonly file: FileRef; readonly status: 'clean' | 'quarantined' }>
  preview(fileId: string, signal: AbortSignal): Promise<Blob>
}

function ImagePreview({ media, id, label, t }: {
  readonly media: BuilderMediaLibrary
  readonly id: string
  readonly label: string
  readonly t: Translate
}) {
  const [preview, setPreview] = useState<Blob | 'unavailable'>()
  useEffect(() => {
    const request = new AbortController()
    void media.preview(id, request.signal).then(blob => {
      if (!request.signal.aborted) setPreview(blob)
    }, () => {
      if (!request.signal.aborted) setPreview('unavailable')
    })
    return () => request.abort()
  }, [media, id])
  if (preview instanceof Blob) return <LocalImagePreview blob={preview} label={label}
    className="mx-auto block max-h-52 max-w-full rounded-lg object-contain" />
  return <p role="status" className="my-2 text-sm text-(--wf-color-muted)">
    {t(preview === 'unavailable' ? 'builder.media.previewUnavailable' : 'builder.media.previewLoading')}
  </p>
}

export function MediaPicker({ media, currentId, currentName, label, change, t }: {
  readonly media: BuilderMediaLibrary
  readonly currentId: string | undefined
  readonly currentName?: string
  readonly label: string
  readonly change: (file: FileRef | undefined) => void
  readonly t: Translate
}) {
  const [open, setOpen] = useState(false)
  return <fieldset className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) px-3 pb-3">
    <legend className="px-1 text-sm font-medium">{label}</legend>
    {currentId && <div className="min-w-0 rounded-lg bg-(--wf-color-background) p-2 text-center">
      <ImagePreview key={currentId} media={media} id={currentId} label={currentName ?? label} t={t} />
      {currentName && <span className="block truncate px-1 pt-1 text-sm" title={currentName}>{currentName}</span>}
    </div>}
    <div className="flex flex-wrap gap-2">
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><Button type="button" variant="secondary"><FileIcon width={16} height={16} />
          {t(currentId ? 'builder.media.replace' : 'builder.media.choose')}
        </Button></Dialog.Trigger>
        {open && <MediaDialog media={media} currentId={currentId} t={t} choose={file => { change(file); setOpen(false) }} />}
      </Dialog.Root>
      {currentId && <Button type="button" variant="ghost" onClick={() => change(undefined)}>
        <TrashIcon width={16} height={16} />{t('builder.media.clear')}
      </Button>}
    </div>
  </fieldset>
}

const emptyPage: MediaPage = { items: [], nextCursor: null }
const imageTypes = ['image/png', 'image/jpeg', 'image/webp']
interface UploadAttempt { readonly file: File; readonly key: string }

function MediaDialog({ media, currentId, choose, t }: {
  readonly media: BuilderMediaLibrary
  readonly currentId: string | undefined
  readonly choose: (file: FileRef) => void
  readonly t: Translate
}) {
  const input = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const uploading = useRef<AbortController | null>(null)
  const [page, setPage] = useState(emptyPage)
  const [loading, setLoading] = useState(true)
  const [listFailed, setListFailed] = useState(false)
  const [activeId, setActiveId] = useState(currentId)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'invalid' | 'tooLarge' | 'checking' | 'uploadFailed'>()
  const [retry, setRetry] = useState<UploadAttempt>()
  const selected = page.items.find(file => file.fileId === activeId)

  function load(cursor: string | null) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setListFailed(false)
    void media.list(cursor, controller.signal).then(next => {
      if (controller.signal.aborted) return
      setPage(current => ({ items: [...new Map([...current.items, ...next.items].map(file => [file.fileId, file])).values()],
        nextCursor: next.nextCursor }))
    }, () => { if (!controller.signal.aborted) setListFailed(true) }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
  }

  useEffect(() => {
    load(null)
    return () => { request.current?.abort(); uploading.current?.abort() }
  }, [media])

  async function upload(attempt: UploadAttempt) {
    if (uploading.current) return
    const controller = new AbortController()
    uploading.current = controller
    setBusy(true)
    setNotice(undefined)
    setRetry(undefined)
    try {
      const { file, status } = await media.upload(attempt.file, attempt.key, controller.signal)
      if (controller.signal.aborted) return
      if (status === 'quarantined') { setNotice('checking'); return }
      setPage(current => ({ ...current, items: [file, ...current.items.filter(item => item.fileId !== file.fileId)] }))
      setActiveId(file.fileId)
    } catch {
      if (!controller.signal.aborted) { setRetry(attempt); setNotice('uploadFailed') }
    } finally {
      if (uploading.current === controller) uploading.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <Dialog.Content portalContainer={document.body} className="[inline-size:min(44rem,calc(100%-2rem))]!">
    <header className="grid gap-1">
      <Dialog.Title>{t('builder.media.library')}</Dialog.Title>
      <Dialog.Description>{t('builder.media.description')}</Dialog.Description>
    </header>
    <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
      <div className="grid min-w-0 gap-3">
        <input ref={input} type="file" hidden aria-label={t('builder.media.upload')} accept={imageTypes.join(',')}
          onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (!file) return
            if (!imageTypes.includes(file.type)) { setNotice('invalid'); setRetry(undefined); return }
            if (file.size > 8 * 1024 ** 2) { setNotice('tooLarge'); setRetry(undefined); return }
            void upload({ file, key: crypto.randomUUID() })
          }} />
        <Button type="button" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
          <AddIcon width={17} height={17} />{t(busy ? 'builder.media.uploading' : 'builder.media.upload')}
        </Button>
        {notice && <p role={notice === 'checking' ? 'status' : 'alert'} className="m-0 text-sm text-(--wf-color-muted)">{t(`builder.media.${notice}`)}</p>}
        {retry && <Button type="button" variant="ghost" onClick={() => void upload(retry)}>{t('app.retry')}</Button>}
        {!!page.items.length && <ul className="m-0 grid max-h-52 min-w-0 list-none gap-1 overflow-auto p-0" aria-label={t('builder.media.library')}>
          {page.items.map(file => <li key={file.fileId} className="min-w-0">
            <Button type="button" variant={file.fileId === activeId ? 'secondary' : 'ghost'} aria-pressed={file.fileId === activeId}
              className="w-full min-w-0 justify-start" onClick={() => setActiveId(file.fileId)}>
              <FileIcon width={16} height={16} className="shrink-0" /><span className="truncate" title={file.name}>{file.name}</span>
            </Button>
          </li>)}
        </ul>}
        {loading && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('app.loading')}</p>}
        {listFailed && <>
          <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('builder.media.listFailed')}</p>
          <Button type="button" variant="ghost" onClick={() => load(page.nextCursor)}>{t('app.retry')}</Button>
        </>}
        {!loading && !listFailed && !page.items.length && <p className="m-0 text-sm text-(--wf-color-muted)">{t('builder.media.empty')}</p>}
        {page.nextCursor && !listFailed && <Button type="button" variant="ghost" disabled={loading} onClick={() => load(page.nextCursor)}>
          {t('builder.media.more')}
        </Button>}
      </div>
      <div className="grid min-h-32 min-w-0 place-content-center rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-3 text-center">
        {activeId ? <ImagePreview key={activeId} media={media} id={activeId} label={t('builder.media.selectedPreview')} t={t} />
          : <p className="m-0 text-sm text-(--wf-color-muted)">{t('builder.media.selectToPreview')}</p>}
      </div>
    </div>
    <footer className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild><Button type="button" variant="secondary">{t('builder.media.close')}</Button></Dialog.Close>
      <Button type="button" disabled={!selected || busy} onClick={() => { if (selected) choose(selected) }}>
        {t('builder.media.use')}
      </Button>
    </footer>
  </Dialog.Content>
}
