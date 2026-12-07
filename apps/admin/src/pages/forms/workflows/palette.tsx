import { AddIcon, Button, Dialog, Field, Select } from '@wrongform/ui'
import { useState } from 'react'
import { useMessages } from '../../../i18n.js'
import type { useApi } from '../../../api.js'

type Catalogue = Awaited<ReturnType<ReturnType<typeof useApi>['formWorkflowCatalogue']>>
type Entry = Catalogue['steps'][number]

function localized(label: Entry['label'], locale: string) {
  return label[locale] ?? label[locale.split('-')[0] ?? 'en'] ?? label.en ?? Object.values(label)[0] ?? ''
}

export function WorkflowPalette({ types, add }: { readonly types: readonly Entry[]; add(entry: Entry): void }) {
  const { t, locale } = useMessages()
  const [open, setOpen] = useState(false)
  const [type, setType] = useState('')
  const options = types.map(entry => ({ value: entry.type, label: localized(entry.label, locale) || entry.type }))
  const selected = types.find(entry => entry.type === type)
  return <Dialog.Root open={open} onOpenChange={next => { setOpen(next); if (!next) setType('') }}>
    <Dialog.Trigger asChild><Button variant="secondary" disabled={!options.length}>
      <AddIcon width={16} height={16} />{t('workflows.addStep')}
    </Button></Dialog.Trigger>
    <Dialog.Content title={t('workflows.addStep')}>
      <div className="grid gap-4">
        <Field label={t('workflows.stepType')}>{control => <Select value={type} onValueChange={setType} triggerProps={control}
          options={options} placeholder={t('workflows.chooseStepType')} />}</Field>
        <Button className="justify-self-end" disabled={!selected} onClick={() => {
          if (!selected) return
          add(selected)
          setOpen(false)
          setType('')
        }}>{t('workflows.addStep')}</Button>
      </div>
    </Dialog.Content>
  </Dialog.Root>
}
