import { previewScenarios, previewScenarioValues, savePreviewScenario } from '@wrongform/builder-core'
import type { FormSchema, PreviewScenario } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Dialog, Field, Input, LayersIcon } from '@wrongform/ui'
import { useCallback, useEffect, useState } from 'react'

export function PreviewScenarios({ scope, schema, values, load, t }: {
  readonly scope: string
  readonly schema: FormSchema
  readonly values: () => unknown
  readonly load: (values: PreviewScenario['values']) => void
  readonly t: FormViewProps['t']
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [entries, setEntries] = useState<readonly PreviewScenario[]>([])
  const [feedback, setFeedback] = useState<'saved' | 'duplicate' | 'invalid' | 'storage'>()

  const refresh = useCallback(() => {
    try { setEntries(previewScenarios(window.localStorage, scope, schema)) } catch {
      setEntries([])
      setFeedback('storage')
    }
  }, [scope, schema])

  useEffect(() => {
    if (!open) return
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(scope)) refresh()
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [open, refresh, scope])

  function save() {
    try {
      const result = savePreviewScenario(window.localStorage, scope, schema, name, values())
      setFeedback(result)
      if (result === 'saved') {
        setName('')
        refresh()
      }
    } catch { setFeedback('storage') }
  }

  return <Dialog.Root open={open} onOpenChange={next => {
    setOpen(next)
    if (next) { setName(''); setFeedback(undefined); refresh() }
  }}>
    <Dialog.Trigger asChild><Button variant="secondary">
      <LayersIcon width={16} height={16} />{t('builder.previewScenarios')}
    </Button></Dialog.Trigger>
    <Dialog.Content portalContainer={document.body}>
      <header className="grid gap-1">
        <Dialog.Title>{t('builder.previewScenarios')}</Dialog.Title>
        <Dialog.Description>{t('builder.previewScenariosDescription')}</Dialog.Description>
      </header>
      {entries.length ? <ul className="m-0 list-none divide-y divide-(--wf-color-border) rounded-xl border border-(--wf-color-border) p-0">
        {entries.map(entry => <li key={entry.name} className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-2.5">
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{entry.name}</span>
          <Button variant="ghost" aria-label={t('builder.loadScenarioNamed', { name: entry.name })} onClick={() => {
            load(previewScenarioValues(schema, entry.values))
            setOpen(false)
          }}>{t('builder.loadScenario')}</Button>
        </li>)}
      </ul> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('builder.emptyScenarios')}</p>}
      <form className="grid min-w-0 gap-3" onSubmit={event => {
        event.preventDefault()
        save()
      }}>
        <Field label={t('builder.previewScenarioName')} required>{control => <Input {...control} value={name} maxLength={200}
          onChange={event => { setName(event.currentTarget.value); setFeedback(undefined) }} />}</Field>
        {feedback && <p className="m-0 text-sm" role={feedback === 'saved' ? 'status' : 'alert'}>
          {t(`builder.previewScenarioFeedback.${feedback}`)}
        </p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close>
          <Button type="submit" disabled={!name.trim()}>{t('builder.saveScenario')}</Button>
        </div>
      </form>
    </Dialog.Content>
  </Dialog.Root>
}
