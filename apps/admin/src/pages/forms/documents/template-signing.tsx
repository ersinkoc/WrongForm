import { documentSigningPolicySchema } from '@wrongform/sdk'
import type { DocumentSigningPolicy } from '@wrongform/sdk'
import { Button, Checkbox, Dialog, Field, Input, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'

const localProvider = 'signing-pades/pades-local'
const unsigned = 'none'
const defaultRect = { xPt: 24, yPt: 24, wPt: 144, hPt: 36 }
const labels = {
  en: {
    title: 'PDF signature', local: 'Organization certificate', none: 'Unsigned PDF', provider: 'Signing provider',
    reason: 'Reason for signing', visible: 'Show the signature on the page', page: 'Page number',
    xPt: 'Left (pt)', yPt: 'Bottom (pt)', wPt: 'Width (pt)', hPt: 'Height (pt)',
    description: 'Apply these settings to the next published template version.',
    loading: 'Loading signing providers…', empty: 'Enable a signing provider in organization plugin settings.',
    unavailable: 'Unavailable', invalid: 'Check the signing reason and placement.', apply: 'Apply signature settings', cancel: 'Cancel',
  },
  tr: {
    title: 'PDF imzası', local: 'Kuruluş sertifikası', none: 'İmzasız PDF', provider: 'İmza sağlayıcısı',
    reason: 'İmza gerekçesi', visible: 'İmzayı sayfada göster', page: 'Sayfa numarası',
    xPt: 'Sol (pt)', yPt: 'Alt (pt)', wPt: 'Genişlik (pt)', hPt: 'Yükseklik (pt)',
    description: 'Bu ayarları şablonun yayımlanacak sonraki sürümüne uygula.',
    loading: 'İmza sağlayıcıları yükleniyor…', empty: 'Kuruluşun eklenti ayarlarından bir imza sağlayıcısını etkinleştirin.',
    unavailable: 'Kullanılamıyor', invalid: 'İmza gerekçesini ve konumunu kontrol edin.', apply: 'İmza ayarlarını uygula', cancel: 'Vazgeç',
  },
} as const
type Copy = (typeof labels)[keyof typeof labels]

function providerLabel(provider: string, copy: Copy) {
  return provider === localProvider ? copy.local : provider
}

export function signingPolicyChanged(value: DocumentSigningPolicy | null, previous: DocumentSigningPolicy | null) {
  return JSON.stringify(value) !== JSON.stringify(previous)
}

export function TemplateSigning({ formId, value, disabled, change }: {
  readonly formId: string
  readonly value: DocumentSigningPolicy | null
  readonly disabled?: boolean
  readonly change: (value: DocumentSigningPolicy | null) => void
}) {
  const { locale } = useMessages()
  const copy = locale.startsWith('tr') ? labels.tr : labels.en
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary" disabled={disabled}>
      {copy.title} · {value ? providerLabel(value.provider, copy) : copy.none}
    </Button></Dialog.Trigger>
    {open && <SigningFields formId={formId} value={value} copy={copy} apply={next => { change(next); setOpen(false) }} />}
  </Dialog.Root>
}

function SigningFields({ formId, value, copy, apply }: {
  readonly formId: string
  readonly value: DocumentSigningPolicy | null
  readonly copy: Copy
  readonly apply: (next: DocumentSigningPolicy | null) => void
}) {
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.documentSigningProviders(formId, signal), [client, formId])
  const [catalogue] = useResource(load)
  const [provider, setProvider] = useState(value?.provider ?? unsigned)
  const [reason, setReason] = useState(value?.reason ?? '')
  const [visible, setVisible] = useState(value?.visible !== undefined)
  const [page, setPage] = useState(value?.visible?.page ?? 1)
  const [rect, setRect] = useState(value?.visible?.rect ?? defaultRect)
  const [invalid, setInvalid] = useState(false)
  const providers = catalogue.kind === 'ready' ? catalogue.value.items : []
  const options = [{ value: unsigned, label: copy.none }, ...providers.map(value => ({ value, label: providerLabel(value, copy) }))]
  const unavailable = provider !== unsigned && !providers.includes(provider)
  return <Dialog.Content portalContainer={document.body} className="max-h-[90dvh] overflow-y-auto">
    <Dialog.Title>{copy.title}</Dialog.Title>
    <Dialog.Description>{copy.description}</Dialog.Description>
    <form className="grid min-w-0 gap-4" onSubmit={event => {
      event.preventDefault()
      event.stopPropagation()
      if (provider === unsigned) { apply(null); return }
      if (unavailable) return
      const policy = documentSigningPolicySchema.safeParse({ provider, reason, ...(visible && { visible: { page, rect } }) })
      if (!policy.success) { setInvalid(true); return }
      apply(policy.data)
    }}>
      <Field label={copy.provider}>{control => <Select triggerProps={control} value={provider}
        options={unavailable ? [...options, { value: provider, label: providerLabel(provider, copy) + ' · ' + copy.unavailable }] : options}
        onValueChange={setProvider} />}</Field>
      {catalogue.kind === 'loading' && <p className="m-0 text-sm" role="status">{copy.loading}</p>}
      {catalogue.kind === 'ready' && !providers.length && <p className="m-0 text-sm text-(--wf-color-muted)">{copy.empty}</p>}
      {catalogue.kind === 'error' && <RequestError error={catalogue.error} />}
      {provider !== unsigned && <>
        <Field label={copy.reason} required>{control => <Input {...control} value={reason} maxLength={240} required
          onChange={event => setReason(event.currentTarget.value)} />}</Field>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={visible} onCheckedChange={checked => setVisible(checked === true)} />
          {copy.visible}</label>
        {visible && <div className="grid grid-cols-2 gap-3">
          <Field label={copy.page} className="col-span-2" required>{control => <Input {...control} type="number" min={1} max={10000} required
            value={Number.isFinite(page) ? page : ''} onChange={event => setPage(event.currentTarget.valueAsNumber)} />}</Field>
          {(['xPt', 'yPt', 'wPt', 'hPt'] as const).map(key => <Field label={copy[key]} key={key} required>{control => <Input {...control}
            type="number" min={0} max={10000} step="any" required value={Number.isFinite(rect[key]) ? rect[key] : ''}
            onChange={event => { const number = event.currentTarget.valueAsNumber; setRect(previous => ({ ...previous, [key]: number })) }} />}</Field>)}
        </div>}
      </>}
      {invalid && <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{copy.invalid}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary">{copy.cancel}</Button></Dialog.Close>
        <Button type="submit" disabled={unavailable}>{copy.apply}</Button>
      </div>
    </form>
  </Dialog.Content>
}
