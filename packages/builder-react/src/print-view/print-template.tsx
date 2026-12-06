import type { DraftPrintTemplate } from '@wrongform/builder-core/query'
import type { FormViewProps } from '@wrongform/renderer'
import { Field, Select } from '@wrongform/ui'
import { useEffect, useState } from 'react'

export type LoadPrintTemplates = (signal: AbortSignal) => Promise<readonly DraftPrintTemplate[]>

export function PrintTemplate({ value, load, disabled, change, t }: {
  readonly value: string | undefined
  readonly load: LoadPrintTemplates
  readonly disabled: boolean
  readonly change: (id: string | undefined) => void
  readonly t: FormViewProps['t']
}) {
  const [choices, setChoices] = useState<readonly DraftPrintTemplate[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setChoices(result)
        setFailed(false)
      }
    }, () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [load])

  const selected = choices?.find(item => item.id === value)
  const options = [{ value: 'automatic', label: t('builder.printAutomaticTemplate') },
    ...(value && !selected ? [{ value, label: t('builder.printUnknownTemplate'), disabled: true }] : []),
    ...(choices ?? []).map(item => ({ value: item.id, label: item.name }))]
  return <Field label={t('builder.printDefaultTemplate')} error={failed ? t('builder.printTemplateError') : undefined}>
    {control => <Select triggerProps={control} disabled={disabled || (choices === undefined && !failed)} options={options}
      value={value ?? 'automatic'} onValueChange={id => change(id === 'automatic' ? undefined : id)} />}
  </Field>
}
