import { createDesignEngine, FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import type { FormSchema } from '@wrongform/sdk'
import { Field, Select } from '@wrongform/ui'
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import '@wrongform/renderer/styles.css'
import { createAdminI18n, languageOf, useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import type { loadBuilderModules } from './builder-modules.js'

export type FormPreviewModules = Awaited<ReturnType<typeof loadBuilderModules>>
const uploads: FormViewProps['uploads'] = { async upload() { throw new Error('Form previews are read only') } }
const dataSource: FormViewProps['dataSource'] = async () => []

export function FormSnapshotPreview({ schema, capturedAt, modules, label, heading, unavailable, onReady }: {
  readonly schema: FormSchema
  readonly capturedAt: string
  readonly modules: FormPreviewModules
  readonly label: string
  readonly heading: ReactNode
  readonly unavailable: string
  readonly onReady?: (ready: boolean) => void
}) {
  const { t } = useMessages()
  const locale = schema.settings.defaultLocale
  const engine = useMemo(() => createDesignEngine(schema, modules.engineRegistry, { now: capturedAt, timezone: 'UTC', locale }),
    [schema, modules.engineRegistry, capturedAt, locale])
  const translations = useMemo(() => createAdminI18n(languageOf(locale)), [locale])
  const translate: FormViewProps['t'] = (key, parameters) => {
    const values = Object.fromEntries(Object.entries(parameters ?? {}).flatMap(([name, value]) =>
      typeof value === 'string' || typeof value === 'number' ? [[name, value] as const] : []))
    return modules.messages.get(locale)?.get(key) ?? modules.messages.get(locale.split('-')[0] ?? locale)?.get(key)
      ?? translations.t(key as Message, values)
  }
  const pages = engine?.getState().pages
  const options = schema.pages.flatMap(({ id, title }, index) => pages?.get(id)?.visible
    ? [{ value: id, label: title?.[locale] || t('forms.comparePage', { position: index + 1 }) }] : [])
  const [requested, setRequested] = useState('')
  const selected = options.find(page => page.value === requested)?.value ?? options[0]?.value
  const ready = Boolean(engine && selected)
  useEffect(() => { onReady?.(ready) }, [onReady, ready])
  return <article aria-label={label} className="grid min-w-0 content-start gap-4 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4">
    <header className="flex min-w-0 flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">{heading}</div>
      {options.length > 1 && <Field label={t('forms.versionPreviewPage')}>
        {control => <Select triggerProps={control} value={selected} options={options} onValueChange={setRequested} />}
      </Field>}
    </header>
    {engine && selected ? <FormView mode="readonly" schema={schema} engine={engine} registry={modules.fieldRegistry}
      pageId={selected} uploads={uploads} dataSource={dataSource} locale={locale} t={translate} />
      : <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm">{unavailable}</p>}
  </article>
}
