import { Button, Field, Select, Textarea } from '@wrongform/ui'
import { useId, useRef, useState } from 'react'
import { useMessages } from '../../i18n.js'

const modes = ['inline', 'popup', 'slider'] as const
type Mode = typeof modes[number]

function quoteAttribute(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export function FormEmbedCode({ url, title, editorHref }: {
  readonly url: string
  readonly title: string
  readonly editorHref: string | undefined
}) {
  const { t, locale } = useMessages()
  const [mode, setMode] = useState<Mode>('inline')
  const [result, setResult] = useState<'copied' | 'selected'>()
  const source = useRef<HTMLTextAreaElement>(null)
  const embedOrigin = new URL(url).origin
  const script = '<script src="' + quoteAttribute(embedOrigin + '/embed.js') + '" async></script>'
  const form = '<wrongform-form\n  src="' + quoteAttribute(url) + '"\n  mode="' + mode +
    '"\n  title="' + quoteAttribute(title) + '"\n  lang="' + quoteAttribute(locale) + '"\n></wrongform-form>'
  const snippet = script + '\n' + form
  const statusId = useId()

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet)
      setResult('copied')
    } catch {
      source.current?.focus()
      source.current?.select()
      setResult('selected')
    }
  }

  return <section className="grid min-w-0 gap-4">
    <Field label={t('embed.mode')}>{control => <Select value={mode} triggerProps={control}
      options={modes.map(value => ({ value, label: t(`embed.mode.${value}`) }))}
      onValueChange={value => {
        const selected = modes.find(item => item === value)
        if (selected) { setMode(selected); setResult(undefined) }
      }} />}</Field>
    <Field label={t('embed.code')} description={t('embed.instructions')}>
      {control => <Textarea {...control} ref={source} readOnly rows={8} wrap="off" dir="ltr" spellCheck={false}
        className="min-w-0 font-mono text-sm" value={snippet} />}
    </Field>
    <div className="flex flex-wrap items-center gap-3">
      <Button onClick={() => { void copy() }} aria-describedby={result ? statusId : undefined}>{t('embed.copy')}</Button>
      <span id={statusId} role="status" className="text-sm text-(--wf-color-muted)">{result && t(`embed.${result}`)}</span>
    </div>
    {editorHref && <a className="w-fit text-sm font-medium underline underline-offset-2" href={editorHref}>{t('embed.editOrigins')}</a>}
  </section>
}
