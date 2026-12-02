import { paletteLabel } from '@wrongform/builder-core'
import type { BuilderField, FieldNode, FieldTypeError } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Combobox, Dialog, Field } from '@wrongform/ui'
import { useState } from 'react'

type FieldIdentity = Pick<FieldNode, 'id' | 'type' | 'typeVersion'>

interface FieldTypeProps {
  readonly field: FieldIdentity
  readonly fields: readonly BuilderField[]
  readonly locale: string
  readonly apply: (original: FieldIdentity, choice: BuilderField) => FieldTypeError | null
  readonly t: FormViewProps['t']
}

export function FieldTypeSettings(props: FieldTypeProps) {
  const { field, fields, locale, t } = props
  const [open, setOpen] = useState(false)
  const current = fields.find(entry => entry.id === field.type)
  const types = fields.filter(entry => (!entry.kind || entry.kind === 'field')
    && (entry.id !== field.type || entry.version !== field.typeVersion))
  if (!types.length) return null
  return <section className="grid min-w-0 gap-1">
    <h3 className="m-0 text-sm font-medium">{t('builder.fieldType')}</h3>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <span className="min-w-0 text-sm text-(--wf-color-muted) [overflow-wrap:anywhere]">
        {current ? paletteLabel(current.label, locale) : field.type}
      </span>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><Button variant="ghost">{t('builder.changeFieldType')}</Button></Dialog.Trigger>
        <Dialog.Content portalContainer={document.body}>
          <ChangeTypeForm {...props} fields={types} close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Root>
    </div>
  </section>
}

function ChangeTypeForm({ field, fields, locale, apply, close, t }: FieldTypeProps & { readonly close: () => void }) {
  const [original] = useState(field)
  const [selected, setSelected] = useState('')
  const [error, setError] = useState<FieldTypeError>()
  const options = fields.map(entry => ({ value: entry.id, label: paletteLabel(entry.label, locale) }))
  const choice = fields.find(entry => entry.id === selected)
  return <>
    <header className="grid gap-1">
      <Dialog.Title>{t('builder.changeFieldType')}</Dialog.Title>
      <Dialog.Description>{t('builder.changeFieldTypeDescription')}</Dialog.Description>
    </header>
    <form className="grid min-w-0 gap-4" onSubmit={event => {
      event.preventDefault()
      if (!choice) return
      const failure = apply(original, choice)
      if (failure) setError(failure)
      else close()
    }}>
      <Field label={t('builder.newFieldType')} required error={error ? t(`builder.fieldTypeError.${error}`) : undefined}>
        {control => <Combobox {...control} options={options} value={selected} locale={locale}
          listLabel={t('builder.fieldTypes')} emptyMessage={t('builder.noMatches')}
          placeholder={t('builder.searchFields')} onValueChange={value => {
            setSelected(value)
            setError(undefined)
          }} />}
      </Field>
      <footer className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={!choice}>{t('builder.applyFieldType')}</Button>
      </footer>
    </form>
  </>
}
