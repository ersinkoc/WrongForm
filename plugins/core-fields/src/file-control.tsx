import type { FieldRendererProps, FileRef } from '@wrongform/plugin-sdk/client'
import { Button, FileIcon, formattingLocale, IconButton, TrashIcon } from '@wrongform/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { bytesPerMib, fileLimit } from './types/file.js'
import type { FileProps } from './types/file.js'

function formattedSize(size: number, locale: string) {
  const number = new Intl.NumberFormat(formattingLocale(locale), { maximumFractionDigits: 1 })
  if (size >= bytesPerMib) return `${number.format(size / bytesPerMib)} MiB`
  if (size >= 1024) return `${number.format(size / 1024)} KiB`
  return `${number.format(size)} B`
}

type AttachmentProps = FieldRendererProps<FileProps, FileRef[]>

interface AttachmentOptions {
  readonly prepare?: (files: readonly File[], signal: AbortSignal) => Promise<readonly File[] | undefined>
  readonly renderThumbnail?: (file: FileRef) => ReactNode
  readonly labels?: { readonly one: string; readonly many: string; readonly hint: string; readonly failed: string }
}

export function FileControl(props: AttachmentProps) { return <FileAttachments {...props} /> }

export function FileAttachments({ ids, props, mode, state, value, locale, t, uploads, onChange, onBlur, control,
  labels, prepare, renderThumbnail }: AttachmentProps & AttachmentOptions) {
  const picker = useRef<HTMLInputElement>(null)
  const choose = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  const group = useRef<HTMLDivElement>(null)
  const pending = useRef<AbortController>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string>()
  const files = Array.isArray(value) ? value : []
  const writable = mode === 'fill' && state.enabled && !state.readonly
  const available = files.length < props.maxFiles
  const size = new Intl.NumberFormat(formattingLocale(locale)).format(props.maxSizeMb)
  useEffect(() => () => pending.current?.abort(), [])
  useLayoutEffect(() => {
    if (returnFocus.current && !busy) {
      returnFocus.current = false
      const target = choose.current ?? group.current
      target?.focus()
    }
  }, [busy, files.length])

  function allowed(selection: readonly File[]) {
    for (const file of selection) {
      const problem = fileLimit({ name: file.name, size: file.size, mime: file.type || 'application/octet-stream' }, props)
      if (!problem) continue
      setError(t(problem === 'type' ? 'form.fileTypeRejected' : 'form.fileSizeRejected', { name: file.name, size }))
      return false
    }
    return true
  }

  async function attach(selected: readonly File[]) {
    if (!writable || pending.current || !selected.length) return
    if (files.length + selected.length > props.maxFiles) {
      setError(t('form.filesOverLimit', { count: props.maxFiles }))
      return
    }
    if (!allowed(selected)) return
    const operation = new AbortController()
    pending.current = operation
    setError(undefined)
    setBusy(true)
    try {
      const prepared = prepare ? await prepare(selected, operation.signal) : selected
      if (!prepared || operation.signal.aborted || (prepare && !allowed(prepared))) return
      const added: FileRef[] = []
      for (const file of prepared) added.push(await uploads.upload(file, {
        signal: operation.signal, ...(renderThumbnail && { retainLocalPreview: true }),
      }))
      if (!operation.signal.aborted) {
        onChange([...files, ...added])
        onBlur()
      }
    } catch {
      if (!operation.signal.aborted) setError(t(labels?.failed ?? 'form.fileAttachFailed'))
    } finally {
      pending.current = null
      if (!operation.signal.aborted) {
        returnFocus.current = prepare !== undefined
        setBusy(false)
      }
    }
  }

  return <div ref={group} tabIndex={-1} role="group" aria-labelledby={ids.label} aria-describedby={control?.['aria-describedby']} aria-busy={busy}
    className="grid min-w-0 gap-2">
    {(writable && available || mode === 'design') && <div data-file-drop data-dragging={dragging || undefined}
      className="grid min-w-0 justify-items-center gap-2 rounded-xl border border-dashed border-(--wf-color-border) bg-(--wf-color-background) p-4 text-center transition-colors data-[dragging]:border-(--wf-color-primary)"
      onDragOver={event => {
        if (!writable || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
      }}
      onDrop={event => {
        event.preventDefault()
        setDragging(false)
        void attach(Array.from(event.dataTransfer.files))
      }}>
      <input ref={picker} id={ids.input} type="file" hidden disabled={!writable || busy}
        accept={props.accept.join(',')} multiple={props.maxFiles > 1} onChange={event => {
          const selection = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void attach(selection)
        }} />
      <Button ref={choose} variant="secondary" disabled={!writable || busy} onClick={() => picker.current?.click()} onBlur={onBlur}>
        <FileIcon width={16} height={16} />{t(props.maxFiles === 1 ? labels?.one ?? 'form.chooseFile' : labels?.many ?? 'form.chooseFiles')}
      </Button>
      <p className="m-0 text-xs text-(--wf-color-muted)">{t(labels?.hint ?? 'form.fileDropHint', { count: props.maxFiles, size })}</p>
    </div>}
    {busy && <p role="status" className="m-0 text-sm">{t('form.filesAttaching')}</p>}
    {error && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{error}</p>}
    {files.length ? <ul className="m-0 list-none divide-y divide-(--wf-color-border) rounded-xl border border-(--wf-color-border) p-0">
      {files.map((file, index) => <li key={file.fileId} className="flex min-w-0 items-center gap-2 p-2.5">
        {renderThumbnail?.(file) ?? <FileIcon width={16} height={16} className="shrink-0 text-(--wf-color-muted)" />}
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-sm font-medium [overflow-wrap:anywhere]">{file.name}</span>
          <span className="text-xs text-(--wf-color-muted)">{formattedSize(file.size, locale)}</span>
        </div>
        {writable && <IconButton label={t('form.removeFile', { name: file.name })} disabled={busy}
          onClick={() => {
            returnFocus.current = true
            uploads.discardLocalPreview?.(file.fileId)
            setError(undefined)
            onChange(files.toSpliced(index, 1))
            onBlur()
          }}><TrashIcon width={16} height={16} /></IconButton>}
      </li>)}
    </ul> : mode === 'readonly' && <p className="m-0 text-sm text-(--wf-color-muted)">{t('form.noFiles')}</p>}
  </div>
}
