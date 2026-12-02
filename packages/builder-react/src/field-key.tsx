import type { FieldKeyError } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Dialog, Field, Input } from '@wrongform/ui'
import { useState } from 'react'

interface FieldKeyProps {
  readonly fieldKey: string
  readonly published: boolean
  readonly apply: (original: string, value: string) => FieldKeyError | null
  readonly t: FormViewProps['t']
}

export function FieldDataKey(props: FieldKeyProps) {
  const [open, setOpen] = useState(false)
  const { fieldKey, t } = props
  return <section className="grid min-w-0 gap-1">
    <h3 className="m-0 text-sm font-medium">{t('builder.dataKey')}</h3>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <code className="min-w-0 text-xs text-(--wf-color-muted) [overflow-wrap:anywhere]" dir="ltr">{fieldKey}</code>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><Button variant="ghost">{t('builder.editDataKey')}</Button></Dialog.Trigger>
        <Dialog.Content portalContainer={document.body}>
          <EditFieldKey {...props} close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Root>
    </div>
  </section>
}

function EditFieldKey({ fieldKey, published, apply, close, t }: FieldKeyProps & { readonly close: () => void }) {
  const [original] = useState(fieldKey)
  const [value, setValue] = useState(fieldKey)
  const [error, setError] = useState<FieldKeyError>()
  return <>
    <header className="grid gap-1">
      <Dialog.Title>{t('builder.editDataKey')}</Dialog.Title>
      <Dialog.Description>{t('builder.dataKeyDescription')}</Dialog.Description>
    </header>
    {published && <p className="m-0 rounded-lg bg-(--wf-color-background) p-2 text-sm">{t('builder.publishedDataKey')}</p>}
    <form className="grid min-w-0 gap-3" noValidate onSubmit={event => {
      event.preventDefault()
      const failure = apply(original, value)
      if (failure) setError(failure)
      else close()
    }}>
      <Field label={t('builder.dataKey')} required error={error ? t(`builder.dataKeyError.${error}`) : undefined}>
        {control => <Input {...control} value={value} maxLength={64} spellCheck={false} autoCapitalize="none" dir="ltr"
          className="font-mono" onChange={event => { setValue(event.currentTarget.value); setError(undefined) }} />}
      </Field>
      <footer className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={!value.trim() || value.trim() === original}>{t('builder.saveDataKey')}</Button>
      </footer>
    </form>
  </>
}
