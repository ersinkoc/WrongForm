import type { TenantScriptPreviewResult } from '@wrongform/sdk'
import { Button, Dialog, Textarea } from '@wrongform/ui'
import { useId, useState } from 'react'
import { RequestError, useAction, useApi } from '../../../api.js'
import { useMessages } from '../../../i18n.js'

function formatJson(text: string): string {
  try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text }
}

export function ScriptPreview({ source, disabled }: { readonly source: string; readonly disabled: boolean }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const id = useId()
  const [input, setInput] = useState('{}')
  const [result, setResult] = useState<TenantScriptPreviewResult | null>(null)
  const oversized = new TextEncoder().encode(input).length > 65_536
  return <Dialog.Root onOpenChange={open => { if (open) setResult(null) }}>
    <Dialog.Trigger asChild><Button variant="secondary" disabled={disabled}>{t('scripts.preview')}</Button></Dialog.Trigger>
    <Dialog.Content className="grid gap-4" portalContainer={document.body}>
      <Dialog.Title>{t('scripts.preview')}</Dialog.Title>
      <Dialog.Description>{t('scripts.previewDescription')}</Dialog.Description>
      <form className="grid min-w-0 gap-4" onSubmit={event => {
        event.preventDefault()
        setResult(null)
        void run(async () => setResult(await client.previewTenantScript({ source, locale, inputJson: input })))
      }}>
        <div className="grid min-w-0 gap-2">
          <label htmlFor={id} className="font-medium">{t('scripts.testInput')}</label>
          <Textarea id={id} dir="ltr" spellCheck={false} rows={6} value={input} disabled={busy} aria-invalid={oversized}
            className="font-mono text-sm" onChange={event => { setInput(event.currentTarget.value); setResult(null) }} />
        </div>
        {oversized && <p className="m-0 text-sm" role="alert">{t('scripts.inputTooLarge')}</p>}
        <div aria-live="polite">
          {result?.ok && <div className="grid min-w-0 gap-2">
            <h3 className="m-0 text-sm font-medium">{t('scripts.output')}</h3>
            <pre dir="ltr" className="m-0 max-h-60 overflow-auto rounded-xl bg-slate-950 p-4 text-sm text-slate-100">{formatJson(result.outputJson)}</pre>
          </div>}
          {result && !result.ok && <p className="m-0 text-sm" role="alert">{t(`scripts.previewError.${result.code}`)}</p>}
        </div>
        <RequestError error={error} />
        <footer className="flex flex-wrap justify-end gap-2">
          <Dialog.Close asChild><Button type="button" variant="secondary">{t('scripts.close')}</Button></Dialog.Close>
          <Button type="submit" disabled={busy || oversized || !input.trim()}>{t(busy ? 'scripts.running' : 'scripts.run')}</Button>
        </footer>
      </form>
    </Dialog.Content>
  </Dialog.Root>
}
