import type { FormTemplateSummary } from '@wrongform/sdk'
import { Badge, Button, CheckIcon, Field, FileIcon, Input, SearchIcon, Select } from '@wrongform/ui'
import { useCallback, useDeferredValue, useState } from 'react'
import { collectPages, RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { loadTemplatePreviewModules } from './builder-modules.js'
import { FormSnapshotPreview } from './form-snapshot-preview.js'

const categoryLabels: ReadonlyMap<string, Message> = new Map([
  ['people', 'forms.templatePeople'], ['finance', 'forms.templateFinance'],
  ['service', 'forms.templateService'], ['operations', 'forms.templateOperations'],
])

export default function TemplateGallery({ selected, onSelect, disabled }: {
  readonly selected: FormTemplateSummary | undefined
  readonly onSelect: (template: FormTemplateSummary) => void
  readonly disabled: boolean
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => collectPages((cursor, pageSignal) => client.formTemplates(locale, cursor, pageSignal), signal), [client, locale])
  const [result, retry] = useResource(load)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const term = useDeferredValue(query).trim().toLocaleLowerCase(locale)
  if (result.kind === 'loading') return <p role="status" className="m-0">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid gap-2">
    <RequestError error={result.error} /><Button type="button" variant="secondary" className="justify-self-start" onClick={retry}>{t('app.retry')}</Button>
  </div>
  function displayCategory(category: string) {
    const key = categoryLabels.get(category)
    return key ? t(key) : category
  }
  const categories = [...new Set(result.value.map(template => template.category))].map(value => ({ value, label: displayCategory(value) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale))
  const visible = result.value.filter(template => (category === null || category === template.category)
    && template.name.toLocaleLowerCase(locale).includes(term)).toSorted((a, b) => a.name.localeCompare(b.name, locale))
  return <div className="grid min-w-0 items-start gap-4 min-[56rem]:grid-cols-[minmax(0,0.84fr)_minmax(0,1.16fr)]">
    <div className="grid min-w-0 content-start gap-3">
      <div className="grid min-w-0 gap-2 sm:grid-cols-2 min-[56rem]:grid-cols-1">
        <Field label={t('forms.templateSearch')}>{control => <span className="relative block">
          <SearchIcon width={16} height={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-(--wf-color-muted)" aria-hidden="true" />
          <Input {...control} type="search" value={query} className="ps-9" disabled={disabled} onChange={event => setQuery(event.currentTarget.value)} />
        </span>}</Field>
        {categories.length > 1 && <Field label={t('forms.templateCategory')}>{control => <Select triggerProps={control} disabled={disabled}
          value={category === null ? 'all' : `category/${category}`} options={[{ value: 'all', label: t('forms.templateAllCategories') },
            ...categories.map(({ value, label }) => ({ value: `category/${value}`, label }))]}
          onValueChange={value => setCategory(value === 'all' ? null : value.slice('category/'.length))} />}</Field>}
      </div>
      {visible.length ? <ul aria-label={t('forms.templateGallery')} className="m-0 grid max-h-56 min-w-0 list-none gap-1.5 overflow-y-auto p-1 min-[56rem]:max-h-72">
        {visible.map(template => {
          const active = selected?.id === template.id
          return <li key={template.id} className="min-w-0">
            <Button type="button" variant="secondary" disabled={disabled} aria-pressed={active} aria-label={template.name} aria-description={displayCategory(template.category)}
              className="grid! w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2! rounded-lg! px-3! py-2! text-start aria-pressed:border-(--wf-color-primary)!"
              onClick={() => onSelect(template)}>
              <span className="grid size-8 place-items-center rounded-lg bg-(--wf-color-background)" aria-hidden="true"><FileIcon width={16} height={16} /></span>
              <span className="grid min-w-0 gap-0.5 whitespace-normal [overflow-wrap:anywhere]">
                <span className="font-medium">{template.name}</span>
                <span className="text-xs font-normal text-(--wf-color-muted)">{displayCategory(template.category)}</span>
              </span>
              {active ? <CheckIcon width={16} height={16} aria-hidden="true" /> : <span aria-hidden="true" />}
            </Button>
          </li>
        })}
      </ul> : <p className="m-0 text-sm text-(--wf-color-muted)">{t(term || category !== null ? 'forms.templateNoMatches' : 'forms.templateEmpty')}</p>}
    </div>
    {selected ? <TemplatePreview key={selected.id} entry={selected} />
      : <p className="m-0 rounded-xl border border-dashed border-(--wf-color-border) bg-(--wf-color-background) p-5 text-sm text-(--wf-color-muted)">
        {t('forms.templateChoose')}
      </p>}
  </div>
}

function TemplatePreview({ entry }: { readonly entry: FormTemplateSummary }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback(async (signal: AbortSignal) => {
    const [template, modules] = await Promise.all([client.formTemplate(entry.id, signal), loadTemplatePreviewModules(signal)])
    return { template, modules, capturedAt: new Date().toISOString() }
  }, [client, entry.id])
  const [result, retry] = useResource(load)
  if (result.kind === 'loading') return <p role="status" className="m-0">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid gap-2">
    <RequestError error={result.error} /><Button type="button" variant="secondary" className="justify-self-start" onClick={retry}>{t('app.retry')}</Button>
  </div>
  const { template, modules, capturedAt } = result.value
  return <FormSnapshotPreview schema={template.schema} modules={modules} capturedAt={capturedAt}
    label={`${t('forms.templatePreview')} · ${template.name}`} unavailable={t('forms.templatePreviewUnavailable')} heading={<>
      <p className="m-0 text-xs font-medium text-(--wf-color-muted)">{t('forms.templatePreview')}</p>
      <h3 className="m-0 text-lg font-semibold [overflow-wrap:anywhere]">{template.name}</h3>
      {template.source === 'tenant' && <Badge>{t('forms.templateOrganization')}</Badge>}
    </>} />
}
