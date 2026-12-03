import type { FieldRendererProps, FileRef } from '@wrongform/plugin-sdk/client'
import { Button, Dialog, IconButton, LocalImagePreview, TextIcon, TrashIcon } from '@wrongform/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

export type CaptureView<Props = unknown> = FieldRendererProps<Props, FileRef>

interface CaptureMessages {
  readonly add: string
  readonly replace: string
  readonly remove: string
  readonly empty: string
  readonly saved: string
  readonly preview: string
}

export function CaptureField({ view, labels, thumbnail, edit }: {
  readonly view: CaptureView
  readonly labels: CaptureMessages
  readonly thumbnail: { readonly width: number; readonly height: number }
  readonly edit: (close: () => void) => ReactNode
}) {
  const { control, ids, mode, onChange, onBlur, state, t, uploads, value } = view
  const writable = mode === 'fill' && state.enabled && !state.readonly
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [removeFailed, setRemoveFailed] = useState(false)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (!removing && restoreFocus.current) {
      restoreFocus.current = false
      trigger.current?.focus()
    }
  }, [removing])

  async function remove() {
    if (!value || removing) return
    setRemoving(true)
    setRemoveFailed(false)
    try {
      await uploads.remove?.(value.fileId)
      uploads.discardLocalPreview?.(value.fileId)
      restoreFocus.current = true
      onChange(null)
      onBlur()
    } catch { setRemoveFailed(true) }
    finally { setRemoving(false) }
  }
  const stored = value ? uploads.localPreview?.(value.fileId) : undefined
  const action = t(value ? labels.replace : labels.add)
  return <div role="group" aria-labelledby={ids.label} className="grid min-w-0 content-start gap-2">
    {stored ? <LocalImagePreview blob={stored} label={t(labels.preview)} {...thumbnail}
      className="h-auto max-w-full rounded-xl border border-(--wf-color-border) bg-white" />
      : value && <span className="text-sm font-medium">{t(labels.saved)}</span>}
    {mode !== 'readonly' && <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Dialog.Root open={writable && open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><Button ref={trigger} id={ids.input} variant="secondary" disabled={!writable || removing}
          aria-label={action} aria-describedby={control?.['aria-describedby']} aria-invalid={control?.['aria-invalid']}>
          <TextIcon width={16} height={16} />{action}
        </Button></Dialog.Trigger>
        {writable && open && edit(() => setOpen(false))}
      </Dialog.Root>
      {writable && value && <IconButton label={t(labels.remove)} disabled={removing}
        onClick={() => { void remove() }}><TrashIcon width={16} height={16} /></IconButton>}
    </div>}
    {removeFailed && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('form.fileRemoveFailed')}</p>}
    {!stored && !value && mode === 'readonly' && <p className="m-0 text-sm text-(--wf-color-muted)">{t(labels.empty)}</p>}
  </div>
}

export function useCaptureSave({ onBlur, onChange, uploads, value }: CaptureView, fileName: string, close: () => void) {
  const operation = useRef<AbortController>(null)
  const prepared = useRef<File>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [scanning, setScanning] = useState(false)
  useEffect(() => () => {
    operation.current?.abort()
    if (prepared.current && uploads.cancel) void uploads.cancel(prepared.current).catch(() => {})
  }, [uploads])

  async function save(render: () => HTMLCanvasElement) {
    if (operation.current) return
    const active = new AbortController()
    operation.current = active
    setBusy(true)
    setFailed(false)
    try {
      if (prepared.current === null) {
        const surface = render()
        const blob = await new Promise<Blob | null>(resolve => surface.toBlob(resolve, 'image/png'))
        active.signal.throwIfAborted()
        if (!blob) throw new Error('Image encoding failed')
        prepared.current = new File([blob], fileName, { type: blob.type })
      }
      const saved = await uploads.upload(prepared.current, {
        signal: active.signal, retainLocalPreview: true, waitForScan: true,
        onScanPending: () => setScanning(true), ...(value && { replaceFileId: value.fileId }),
      })
      prepared.current = null
      if (value) uploads.discardLocalPreview?.(value.fileId)
      onChange(saved)
      onBlur()
      close()
    } catch {
      if (!active.signal.aborted) setFailed(true)
    } finally {
      operation.current = null
      if (!active.signal.aborted) {
        setBusy(false)
        setScanning(false)
      }
    }
  }
  return { busy, failed, save, scanning }
}
