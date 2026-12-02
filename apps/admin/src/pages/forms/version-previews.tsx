import { createDesignEngine, FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import type { FormVersionDetail } from '@wrongform/sdk'
import { Button, Field, Select } from '@wrongform/ui'
import { useCallback, useMemo, useState } from 'react'
import '@wrongform/renderer/styles.css'
import { RequestError, useApi, useResource } from '../../api.js'
import { createAdminI18n, languageOf, useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { loadBuilderModules } from './builder-modules.js'

type Modules = Awaited<ReturnType<typeof loadBuilderModules>>
const uploads: FormViewProps['uploads'] = { async upload() { throw new Error('Published versions are read only') } }
const dataSource: FormViewProps['dataSource'] = async () => []

export function VersionPreviews({ formId, before, after }: { readonly formId: string; readonly before: string; readonly after: string }) {
  const { t } = useMessages()
  const api = useApi()
  const load = useCallback(async (signal: AbortSignal) => {
    const left = api.formVersion(formId, before, signal)
    const [older, newer, modules] = await Promise.all([left, before === after ? left : api.formVersion(formId, after, signal),
      loadBuilderModules(signal, formId)])
    return { older, newer, modules }
  }, [api, formId, before, after])
  const [result, retry] = useResource(load)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid gap-3">
    <RequestError error={result.error} /><Button variant="secondary" className="justify-self-start" onClick={retry}>{t('app.retry')}</Button>
  </div>
  const { older, newer, modules } = result.value
  return <div className="grid min-w-0 gap-4 min-[56rem]:grid-cols-2" aria-label={t('forms.versionPreviews')}>
    <VersionPreview key={`before/${older.id}`} version={older} side="before" modules={modules} />
    <VersionPreview key={`after/${newer.id}`} version={newer} side="after" modules={modules} />
  </div>
}

function VersionPreview({ version, side, modules }: {
  readonly version: FormVersionDetail
  readonly side: 'before' | 'after'
  readonly modules: Modules
}) {
  const { t } = useMessages()
  const { schema, publishedAt } = version
  const locale = schema.settings.defaultLocale
  const engine = useMemo(() => createDesignEngine(schema, modules.engineRegistry, { now: publishedAt, timezone: 'UTC', locale }),
    [schema, modules.engineRegistry, publishedAt, locale])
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
  const title = t('forms.versionNumber', { version: version.version })
  const position = t(side === 'before' ? 'forms.compareBefore' : 'forms.compareAfter')
  return <article aria-label={`${position} · ${title}`} className="grid min-w-0 content-start gap-4 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4">
    <header className="flex min-w-0 flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">
        <p className="m-0 text-xs font-medium text-(--wf-color-muted)">{position}</p>
        <h3 className="m-0 truncate text-lg font-semibold">{title}</h3>
      </div>
      {options.length > 1 && <Field label={t('forms.versionPreviewPage')}>
        {control => <Select triggerProps={control} value={selected} options={options} onValueChange={setRequested} />}
      </Field>}
    </header>
    {engine && selected ? <FormView mode="readonly" schema={schema} engine={engine} registry={modules.fieldRegistry}
      pageId={selected} uploads={uploads} dataSource={dataSource} locale={locale} t={translate} />
      : <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm">{t('forms.versionPreviewUnavailable')}</p>}
  </article>
}
