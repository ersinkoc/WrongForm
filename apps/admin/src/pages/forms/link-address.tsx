import { Button, createQrMatrix, Field, Input, QrCode } from '@wrongform/ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMessages } from '../../i18n.js'

export function LinkAddress({ url, selectOnMount = false }: { readonly url: string; readonly selectOnMount?: boolean }) {
  const { t } = useMessages()
  const input = useRef<HTMLInputElement>(null)
  const [qr, setQr] = useState(false)
  const [copy, setCopy] = useState<'copied' | 'selected' | null>(null)
  const matrix = useMemo(() => qr ? createQrMatrix(url) : undefined, [qr, url])
  useEffect(() => {
    if (selectOnMount) {
      input.current?.focus()
      input.current?.select()
    }
  }, [selectOnMount])
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url)
      setCopy('copied')
    } catch {
      input.current?.focus()
      input.current?.select()
      setCopy('selected')
    }
  }

  return <div className="grid min-w-0 gap-3">
    <Field label={t('share.address')}>{control => <Input {...control} ref={input} value={url} readOnly
      dir="ltr" className="min-w-0 font-mono text-sm" />}</Field>
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={() => { void copyLink() }}>{t('share.copy')}</Button>
      <Button variant="secondary" aria-expanded={qr} onClick={() => setQr(open => !open)}>{t(qr ? 'share.hideQr' : 'share.showQr')}</Button>
      {copy && <span className="text-sm text-(--wf-color-muted)" role="status">{t(copy === 'copied' ? 'share.copied' : 'share.selected')}</span>}
    </div>
    {qr && (matrix ? <QrCode matrix={matrix} label={t('share.qr')} className="size-auto max-w-full rounded-lg border border-(--wf-color-border)" />
      : <p className="m-0 text-sm" role="status">{t('share.qrUnavailable')}</p>)}
  </div>
}
