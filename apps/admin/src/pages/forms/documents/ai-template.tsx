import { WrongformApiError } from '@wrongform/sdk'
import { Button, Dialog, Field, Textarea } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { RequestError, useApi } from '../../../api.js'

const labels = {
  en: {
    title: 'Design with AI', description: 'Describe a new PDF layout for this form.',
    instruction: 'Layout instructions', placeholder: 'For example, use a letterhead and put the date in the top-right corner.',
    cancel: 'Cancel', generate: 'Generate layout', running: 'Generating layout…', ready: 'Your layout is ready.',
    review: 'Open it as a new draft to edit it and check the print preview.', open: 'Open as new draft',
    stale: 'The form draft has changed. Reload the page to use the latest revision.',
  },
  tr: {
    title: 'AI ile tasarla', description: 'Bu form için nasıl bir PDF düzeni istediğini yaz.',
    instruction: 'Yerleşim talimatı', placeholder: 'Örneğin antetli olsun, tarih sağ üst köşede yer alsın.',
    cancel: 'Vazgeç', generate: 'Yerleşim üret', running: 'Yerleşim hazırlanıyor…', ready: 'Yerleşim hazır.',
    review: 'Baskı önizlemesini görmek ve düzenlemek için yeni taslak olarak aç.', open: 'Yeni taslak olarak aç',
    stale: 'Form taslağı değişti. Güncel sürümü kullanmak için sayfayı yenile.',
  },
}

interface AiTemplateProps {
  readonly formId: string
  readonly rev: number
  readonly documentLocale: string
  readonly locale: string
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly beforeOpen: () => boolean
  readonly disabled: boolean
  readonly apply: (definition: Record<string, unknown>) => void
}

export function AiTemplateDialog(props: AiTemplateProps) {
  const copy = props.locale.startsWith('tr') ? labels.tr : labels.en
  return <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
    <Dialog.Trigger asChild><Button variant="secondary" disabled={props.disabled} onClick={event => {
      if (!props.beforeOpen()) event.preventDefault()
    }}>{copy.title}</Button></Dialog.Trigger>
    {props.open && <AiTemplateContent {...props} copy={copy} />}
  </Dialog.Root>
}

function AiTemplateContent({ formId, rev, documentLocale, apply, copy }: AiTemplateProps & { readonly copy: typeof labels.en }) {
  const client = useApi()
  const [instruction, setInstruction] = useState('')
  const [definition, setDefinition] = useState<Record<string, unknown>>()
  const [error, setError] = useState<unknown>()
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => { if (definition) openButton.current?.focus() }, [definition])

  async function generate() {
    const prompt = instruction.trim()
    if (!prompt || pending.current || stale) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError(undefined)
    try {
      const proposed = await client.proposeFormPdfTemplate(formId, { rev, locale: documentLocale, instruction: prompt }, controller.signal)
      if (proposed.rev !== rev) throw new Error('Unexpected PDF template revision')
      if (!controller.signal.aborted) setDefinition(proposed.definition)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure)
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  return <Dialog.Content className="grid gap-5">
    <div className="grid gap-1">
      <Dialog.Title>{copy.title}</Dialog.Title>
      <Dialog.Description>{copy.description}</Dialog.Description>
    </div>
    {definition
      ? <div role="status" className="grid gap-1 rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-4">
        <p className="m-0 text-sm font-semibold">{copy.ready}</p>
        <p className="m-0 text-sm text-(--wf-color-muted)">{copy.review}</p>
      </div>
      : <Field label={copy.instruction}>{control => <Textarea {...control} rows={4} maxLength={2000}
        placeholder={copy.placeholder} value={instruction} disabled={busy || stale} onChange={event => setInstruction(event.currentTarget.value)} />
      }</Field>}
    {error != null && (stale ? <p role="alert" className="m-0 text-sm text-(--wf-color-muted)">{copy.stale}</p> : <RequestError error={error} />)}
    {busy && <span role="status" className="sr-only">{copy.running}</span>}
    <div className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild><Button variant="secondary">{copy.cancel}</Button></Dialog.Close>
      {definition
        ? <Button ref={openButton} onClick={() => apply(definition)}>{copy.open}</Button>
        : <Button disabled={busy || stale || !instruction.trim()} onClick={() => { void generate() }}>{busy ? copy.running : copy.generate}</Button>}
    </div>
  </Dialog.Content>
}
