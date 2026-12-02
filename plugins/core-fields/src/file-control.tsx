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

interface FileTransfer {
  readonly controller: AbortController
  file?: File
  cleanup?: Promise<void>
}

type FileProgress = { readonly name: string; readonly loaded?: number; readonly total?: number }

export function FileControl(props: AttachmentProps) { return <FileAttachments {...props} /> }

export function FileAttachments({ ids, props, mode, state, value, locale, t, uploads, onChange, onBlur, control,
  labels, prepare, renderThumbnail }: AttachmentProps & AttachmentOptions) {
  const picker = useRef<HTMLInputElement>(null)
  const choose = useRef<HTMLButtonElement>(null)
  const retryAction = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  const group = useRef<HTMLDivElement>(null)
  const pending = useRef<FileTransfer>(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [progress, setProgress] = useState<FileProgress>()
  const [failed, setFailed] = useState<readonly File[]>()
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string>()
  const files = Array.isArray(value) ? value : []
  const writable = mode === 'fill' && state.enabled && !state.readonly
  const available = files.length < props.maxFiles
  const size = new Intl.NumberFormat(formattingLocale(locale)).format(props.maxSizeMb)
  const blocked = busy || removing
  const canChoose = writable && !blocked && failed === undefined
  useEffect(() => () => {
    pending.current?.controller.abort()
    pending.current = null
  }, [])
  useLayoutEffect(() => {
    if (returnFocus.current && !blocked) {
      returnFocus.current = false
      const target = (failed ? retryAction.current : choose.current) ?? group.current
      target?.focus()
    }
  }, [blocked, failed, files.length])

  function allowed(selection: readonly File[]) {
    for (const file of selection) {
      const problem = fileLimit({ name: file.name, size: file.size, mime: file.type || 'application/octet-stream' }, props)
      if (!problem) continue
      setError(t(problem === 'type' ? 'form.fileTypeRejected' : 'form.fileSizeRejected', { name: file.name, size }))
      return false
    }
    return true
  }

  async function attach(selected: readonly File[], alreadyPrepared = false) {
    if (!writable || pending.current || removing || !selected.length) return
    if (!alreadyPrepared && failed) return
    if (files.length + selected.length > props.maxFiles) {
      setError(t('form.filesOverLimit', { count: props.maxFiles }))
      return
    }
    if (!alreadyPrepared && !allowed(selected)) return
    const operation: FileTransfer = { controller: new AbortController() }
    const { signal } = operation.controller
    pending.current = operation
    setError(undefined)
    setFailed(undefined)
    setBusy(true)
    let prepared: readonly File[] | undefined
    let index = 0
    try {
      prepared = !alreadyPrepared && prepare ? await prepare(selected, signal) : selected
      if (!prepared || signal.aborted || (!alreadyPrepared && prepare && !allowed(prepared))) return
      const added: FileRef[] = []
      for (const file of prepared) {
        operation.file = file
        setProgress({ name: file.name })
        const attached = await uploads.upload(file, {
          signal, ...(renderThumbnail && { retainLocalPreview: true }),
          onProgress(loaded, total) { if (!signal.aborted) setProgress({ name: file.name, loaded, total }) },
        })
        signal.throwIfAborted()
        index += 1
        added.push(attached)
        onChange([...files, ...added])
        onBlur()
      }
    } catch {
      if (!signal.aborted) {
        if (prepared && index < prepared.length) setFailed(prepared.slice(index))
        setError(t(prepared ? 'form.fileAttachFailed' : labels?.failed ?? 'form.fileAttachFailed'))
      }
    } finally {
      await operation.cleanup
      if (pending.current === operation) {
        pending.current = null
        returnFocus.current = prepare !== undefined || signal.aborted
        setProgress(undefined)
        setBusy(false)
      }
    }
  }

  function cancel() {
    const operation = pending.current
    if (!operation || operation.controller.signal.aborted) return
    const file = operation.file
    operation.controller.abort()
    if (file && uploads.cancel) {
      operation.cleanup = uploads.cancel(file).catch(() => {
        setFailed([file])
        setError(t('form.fileCancelFailed'))
      })
    }
  }

  async function dismissFailure() {
    const file = failed?.[0]
    if (!file || blocked) return
    setRemoving(true)
    try {
      await uploads.cancel?.(file)
      returnFocus.current = true
      setFailed(undefined)
      setError(undefined)
    } catch { setError(t('form.fileCancelFailed')) }
    finally { setRemoving(false) }
  }

  async function remove(file: FileRef, index: number) {
    if (blocked) return
    setRemoving(true)
    try {
      await uploads.remove?.(file.fileId)
      uploads.discardLocalPreview?.(file.fileId)
      returnFocus.current = true
      setError(undefined)
      onChange(files.toSpliced(index, 1))
      onBlur()
    } catch { setError(t('form.fileRemoveFailed')) }
    finally { setRemoving(false) }
  }

  return <div ref={group} tabIndex={-1} role="group" aria-labelledby={ids.label} aria-describedby={control?.['aria-describedby']} aria-busy={blocked}
    className="grid min-w-0 gap-2">
    {(writable && available || mode === 'design') && <div data-file-drop data-dragging={dragging || undefined}
      className="grid min-w-0 justify-items-center gap-2 rounded-xl border border-dashed border-(--wf-color-border) bg-(--wf-color-background) p-4 text-center transition-colors data-[dragging]:border-(--wf-color-primary) data-[dragging]:bg-[color-mix(in_srgb,var(--wf-color-primary)_8%,var(--wf-color-background))] sm:p-5"
      onDragOver={event => {
        if (!canChoose || !event.dataTransfer.types.includes('Files')) return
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
      <input ref={picker} id={ids.input} type="file" hidden disabled={!canChoose}
        accept={props.accept.join(',')} multiple={props.maxFiles > 1} onChange={event => {
          const selection = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void attach(selection)
        }} />
      <Button ref={choose} variant="secondary" disabled={!canChoose} onClick={() => picker.current?.click()} onBlur={onBlur}>
        <FileIcon width={16} height={16} />{t(props.maxFiles === 1 ? labels?.one ?? 'form.chooseFile' : labels?.many ?? 'form.chooseFiles')}
      </Button>
      <p className="m-0 text-xs text-(--wf-color-muted)">{t(labels?.hint ?? 'form.fileDropHint', { count: props.maxFiles, size })}</p>
    </div>}
    {busy && <div className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p role="status" className="m-0 min-w-0 flex-1 text-sm font-medium wrap-anywhere">
          {progress ? t('form.fileTransferProgress', { name: progress.name }) : t('form.filesAttaching')}
        </p>
        <Button variant="ghost" onClick={cancel}>{t('form.cancelFileTransfer')}</Button>
      </div>
      {progress && <progress className="h-1.5 w-full accent-(--wf-color-primary)"
        aria-label={t('form.fileTransferProgress', { name: progress.name })} value={progress.loaded} max={progress.total || 1} />}
    </div>}
    {error && <div className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-3">
      <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{error}</p>
      {failed && <div className="flex flex-wrap gap-2">
        <Button ref={retryAction} variant="secondary" disabled={blocked} onClick={() => { void attach(failed, true) }}>{t('form.retryFileTransfer')}</Button>
        <Button variant="ghost" disabled={blocked} onClick={() => { void dismissFailure() }}>{t('form.dismissFileTransfer')}</Button>
      </div>}
    </div>}
    {files.length ? <ul className="m-0 list-none divide-y divide-(--wf-color-border) rounded-xl border border-(--wf-color-border) p-0">
      {files.map((file, index) => <li key={file.fileId} className="flex min-w-0 items-center gap-2 p-2.5">
        {renderThumbnail?.(file) ?? <FileIcon width={16} height={16} className="shrink-0 text-(--wf-color-muted)" />}
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-sm font-medium [overflow-wrap:anywhere]">{file.name}</span>
          <span className="text-xs text-(--wf-color-muted)">{formattedSize(file.size, locale)}</span>
        </div>
        {writable && <IconButton label={t('form.removeFile', { name: file.name })} disabled={blocked}
          onClick={() => { void remove(file, index) }}><TrashIcon width={16} height={16} /></IconButton>}
      </li>)}
    </ul> : mode === 'readonly' && <p className="m-0 text-sm text-(--wf-color-muted)">{t('form.noFiles')}</p>}
  </div>
}
