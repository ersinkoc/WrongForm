import { Button, Dialog, Field, Input, Tabs } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { CaptureField, useCaptureSave } from './capture-field.js'
import type { CaptureView } from './capture-field.js'
import { InkPad } from './ink-pad.js'
import type { SignatureProps } from './types/signature.js'

type SignatureView = CaptureView<SignatureProps>
const labels = { add: 'form.addSignature', replace: 'form.replaceSignature', remove: 'form.removeSignature',
  empty: 'form.noSignature', saved: 'form.signatureSaved', preview: 'form.signaturePreview' }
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
  return <CaptureField view={view} labels={labels} thumbnail={{ width: 240, height: 80 }}
    edit={close => <SignatureDialog view={view} close={close} />} />
}

function SignatureDialog({ view, close }: { readonly view: SignatureView; readonly close: () => void }) {
  const { props, t, value } = view
  const [tab, setTab] = useState('draw')
  const [ink, setInk] = useState(false)
  const [name, setName] = useState('')
  const { busy, failed, save, scanning } = useCaptureSave(view, 'signature.png', close)
  const drawing = useRef<HTMLCanvasElement>(null)
  const writing = useRef<HTMLCanvasElement>(null)
  const mode = props.requireDrawn ? 'draw' : tab
  const typed = name.trim()
  const ready = mode === 'draw' ? ink : typed.length > 0
  function submit() {
    const surface = mode === 'draw' ? drawing.current : writing.current
    if (!ready || !surface) return
    void save(() => {
      if (mode === 'type') typedSignature(surface, typed, props.penColor)
      return surface
    })
  }

  const pad = <InkPad width={width} height={height} color={props.penColor} label={t('form.signatureCanvas')}
    instructions={t('form.signatureInstructions')} undo={t('form.undoStroke')} clear={t('form.clearSignature')}
    disabled={busy || failed} canvas={drawing} setInk={setInk} />
  return <Dialog.Content portalContainer={document.body}
    onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (busy) event.preventDefault() }} className="[inline-size:min(37rem,calc(100%-2rem))]!">
    <header className="grid min-w-0 gap-1">
      <Dialog.Title>{t(value ? 'form.replaceSignature' : 'form.addSignature')}</Dialog.Title>
      <Dialog.Description>{t(props.requireDrawn ? 'form.signatureDrawOnly' : 'form.signatureMethods')}</Dialog.Description>
    </header>
    <form className="grid min-w-0 gap-4" onSubmit={event => { event.preventDefault(); submit() }}>
      {props.requireDrawn ? pad : <Tabs.Root value={tab} onValueChange={setTab} className="grid min-w-0 gap-3">
        <Tabs.List aria-label={t('form.signatureMethod')}>
          <Tabs.Trigger value="draw" disabled={busy || failed}>{t('form.drawSignature')}</Tabs.Trigger>
          <Tabs.Trigger value="type" disabled={busy || failed}>{t('form.typeSignature')}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="draw" forceMount className="data-[state=inactive]:hidden">{pad}</Tabs.Content>
        <Tabs.Content value="type" forceMount className="grid min-w-0 gap-3 data-[state=inactive]:hidden">
          <Field label={t('form.signatureName')}>{control => <Input {...control} disabled={busy || failed} value={name} autoComplete="name"
            onChange={event => setName(event.currentTarget.value)} />}</Field>
          <div className="grid min-h-24 min-w-0 place-items-center rounded-xl border border-(--wf-color-border) bg-white p-3"
            aria-hidden="true"><span className="min-w-0 break-all text-center font-serif text-3xl italic" style={{ color: props.penColor }}>{typed}</span></div>
          <canvas ref={writing} hidden width={width} height={height} aria-hidden="true" />
        </Tabs.Content>
      </Tabs.Root>}
      {failed && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('form.signatureSaveFailed')}</p>}
      <footer className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={busy}>{t('form.cancelSignature')}</Button></Dialog.Close>
        <Button type="submit" disabled={busy || !ready}>
          <span aria-live="polite">{t(scanning ? 'form.scanningFile' : busy ? 'form.filesAttaching' : failed ? 'form.retryFileTransfer' : 'form.saveSignature')}</span>
        </Button>
      </footer>
    </form>
  </Dialog.Content>
}
