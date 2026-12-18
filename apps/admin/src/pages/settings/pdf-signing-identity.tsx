import { WrongformApiError } from '@wrongform/sdk'
import { Button, Field, Input } from '@wrongform/ui'
import { useState } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'

// Keep this limit aligned with the local signing provider (ADR 1407).
const maxBytes = 44 * 1024
const labels = {
  en: {
    file: 'PKCS#12 certificate', password: 'Certificate password', save: 'Save signing certificate',
    upload: 'Upload certificate', replace: 'Replace certificate', activate: 'Manage activation',
    help: 'Choose a .p12 or .pfx file with its private key. The file and password are stored in the organization’s secret vault.',
    limit: 'Choose a PKCS#12 file between 1 byte and 44 KiB.',
    invalid: 'Check the certificate file, its validity dates, and the password.',
  },
  tr: {
    file: 'PKCS#12 sertifikası', password: 'Sertifika parolası', save: 'İmza sertifikasını kaydet',
    upload: 'Sertifika yükle', replace: 'Sertifikayı değiştir', activate: 'Etkinleştirmeyi yönet',
    help: 'Özel anahtarı içeren bir .p12 veya .pfx dosyası seçin. Dosya ve parola kuruluşun sır kasasında saklanır.',
    limit: 'Boyutu 44 KiB’ı aşmayan, boş olmayan bir PKCS#12 dosyası seçin.',
    invalid: 'Sertifika dosyasını, geçerlilik tarihlerini ve parolayı kontrol edin.',
  },
} as const

export function pdfSigningIdentityLabel(locale: string) {
  return locale.startsWith('tr') ? labels.tr : labels.en
}

export function PdfSigningIdentity({ done }: { readonly done: () => void }) {
  const { locale } = useMessages()
  const copy = pdfSigningIdentityLabel(locale)
  const client = useApi()
  const action = useAction()
  const [picked, setPicked] = useState<File>()
  const invalidFile = picked !== undefined && (picked.size === 0 || picked.size > maxBytes)
  return <form className="grid gap-4" aria-busy={action.busy} onSubmit={event => {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get('password')
    if (!picked || invalidFile || typeof password !== 'string' || password.length === 0 || password.length > 256) return
    void action.run(async () => {
      const bytes = new Uint8Array(await picked.arrayBuffer())
      try {
        const pkcs12 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
        await client.putPluginSecret('signing-pades', 'identity', JSON.stringify({ pkcs12, password }))
        done()
      } finally {
        bytes.fill(0)
      }
    })
  }}>
    <p className="m-0 text-sm text-(--wf-color-muted)">{copy.help}</p>
    <Field label={copy.file} required error={invalidFile ? copy.limit : undefined}>{control => <Input {...control} type="file"
      accept=".p12,.pfx,application/x-pkcs12" required disabled={action.busy} onChange={event => setPicked(event.currentTarget.files?.[0])} />}</Field>
    <Field label={copy.password} required>{control => <Input {...control} name="password" type="password" autoComplete="new-password"
      maxLength={256} required disabled={action.busy} />}</Field>
    {action.error instanceof WrongformApiError && action.error.code === 'validation.plugin_secret'
      ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{copy.invalid}</p>
      : <RequestError error={action.error} />}
    <Button className="justify-self-start" type="submit" disabled={!picked || invalidFile || action.busy}>{copy.save}</Button>
  </form>
}
