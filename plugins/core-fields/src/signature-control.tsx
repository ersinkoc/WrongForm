import type { FieldRendererProps, FileRef } from '@wrongform/plugin-sdk/client'
import { Button, Dialog, Field, IconButton, Input, Tabs, TextIcon, TrashIcon } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { InkPad } from './ink-pad.js'
import { LocalImagePreview } from './local-image-preview.js'
import type { SignatureProps } from './types/signature.js'

type SignatureView = FieldRendererProps<SignatureProps, FileRef>
const width = 720
const height = 240
const typedFont = 'italic 72px Georgia, serif'

function typedSignature(surface: HTMLCanvasElement, name: string, color: string) {
  const context = surface.getContext('2d')
  if (!context) throw new Error('Canvas is unavailable')
  context.clearRect(0, 0, width, height)
  context.font = typedFont
  context.fillStyle = color
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(name, width / 2, height / 2, width - 48)
}

export function SignatureControl(view: SignatureView) {
  const { control, ids, mode, onChange, onBlur, state, t, uploads, value } = view
  const writable = mode === 'fill' && state.enabled && !state.readonly
  const draft = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const stored = value ? uploads.localPreview?.(value.fileId) : undefined
  const action = t(value ? 'form.replaceSignature' : 'form.addSignature')
  return <div role="group" aria-labelledby={ids.label} className="grid min-w-0 content-start gap-2">
    {stored ? <LocalImagePreview blob={stored} label={t('form.signaturePreview')} width={240} height={80}
      className="h-auto max-w-full rounded-xl border border-(--wf-color-border) bg-white" />
      : value && <span className="text-sm font-medium">{t('form.signatureSaved')}</span>}
    {mode !== 'readonly' && <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Dialog.Root open={writable && open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><Button ref={draft} id={ids.input} variant="secondary" disabled={!writable}
          aria-label={action} aria-describedby={control?.['aria-describedby']} aria-invalid={control?.['aria-invalid']}>
          <TextIcon width={16} height={16} />{action}
        </Button></Dialog.Trigger>
        {writable && open && <SignatureDialog view={view} close={() => setOpen(false)} />}
      </Dialog.Root>
      {writable && value && <IconButton label={t('form.removeSignature')} onClick={() => {
        uploads.discardLocalPreview?.(value.fileId)
        onChange(null)
        onBlur()
        draft.current?.focus()
      }}><TrashIcon width={16} height={16} /></IconButton>}
    </div>}
    {!stored && !value && mode === 'readonly' && <p className="m-0 text-sm text-(--wf-color-muted)">{t('form.noSignature')}</p>}
  </div>
}

function SignatureDialog({ view, close }: { readonly view: SignatureView; readonly close: () => void }) {
  const { onBlur, onChange, props, t, uploads, value } = view
  const [tab, setTab] = useState('draw')
  const [ink, setInk] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const drawing = useRef<HTMLCanvasElement>(null)
  const writing = useRef<HTMLCanvasElement>(null)
  const operation = useRef<AbortController>(null)
  const mode = props.requireDrawn ? 'draw' : tab
  const typed = name.trim()
  const ready = mode === 'draw' ? ink : typed.length > 0
  useEffect(() => () => operation.current?.abort(), [])

  async function save() {
    if (!ready || operation.current) return
    const surface = mode === 'draw' ? drawing.current : writing.current
    if (!surface) return
    const active = new AbortController()
    operation.current = active
    setBusy(true)
    setError(false)
    try {
      if (mode === 'type') typedSignature(surface, typed, props.penColor)
      const blob = await new Promise<Blob | null>(resolve => surface.toBlob(resolve, 'image/png'))
      active.signal.throwIfAborted()
      if (!blob) throw new Error('Signature encoding failed')
      const file = new File([blob], 'signature.png', { type: blob.type })
      const saved = await uploads.upload(file, { signal: active.signal, retainLocalPreview: true })
      active.signal.throwIfAborted()
      if (value) uploads.discardLocalPreview?.(value.fileId)
      onChange(saved)
      onBlur()
      close()
    } catch {
      if (!active.signal.aborted) setError(true)
    } finally {
      operation.current = null
      if (!active.signal.aborted) setBusy(false)
    }
  }

  const pad = <InkPad width={width} height={height} color={props.penColor} label={t('form.signatureCanvas')}
    instructions={t('form.signatureInstructions')} undo={t('form.undoStroke')} clear={t('form.clearSignature')}
    disabled={busy} canvas={drawing} setInk={setInk} />
  return <Dialog.Content portalContainer={document.body} className="[inline-size:min(37rem,calc(100%-2rem))]!">
    <header className="grid min-w-0 gap-1">
      <Dialog.Title>{t(value ? 'form.replaceSignature' : 'form.addSignature')}</Dialog.Title>
      <Dialog.Description>{t(props.requireDrawn ? 'form.signatureDrawOnly' : 'form.signatureMethods')}</Dialog.Description>
    </header>
    <form className="grid min-w-0 gap-4" onSubmit={event => { event.preventDefault(); void save() }}>
      {props.requireDrawn ? pad : <Tabs.Root value={tab} onValueChange={setTab} className="grid min-w-0 gap-3">
        <Tabs.List aria-label={t('form.signatureMethod')}>
          <Tabs.Trigger value="draw" disabled={busy}>{t('form.drawSignature')}</Tabs.Trigger>
          <Tabs.Trigger value="type" disabled={busy}>{t('form.typeSignature')}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="draw" forceMount className="data-[state=inactive]:hidden">{pad}</Tabs.Content>
        <Tabs.Content value="type" forceMount className="grid min-w-0 gap-3 data-[state=inactive]:hidden">
          <Field label={t('form.signatureName')}>{control => <Input {...control} disabled={busy} value={name} autoComplete="name"
            onChange={event => setName(event.currentTarget.value)} />}</Field>
          <div className="grid min-h-24 min-w-0 place-items-center rounded-xl border border-(--wf-color-border) bg-white p-3"
            aria-hidden="true"><span className="min-w-0 break-all text-center font-serif text-3xl italic" style={{ color: props.penColor }}>{typed}</span></div>
          <canvas ref={writing} hidden width={width} height={height} aria-hidden="true" />
        </Tabs.Content>
      </Tabs.Root>}
      {error && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('form.signatureSaveFailed')}</p>}
      <footer className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary">{t('form.cancelSignature')}</Button></Dialog.Close>
        <Button type="submit" disabled={busy || !ready}>{t('form.saveSignature')}</Button>
      </footer>
    </form>
  </Dialog.Content>
}
