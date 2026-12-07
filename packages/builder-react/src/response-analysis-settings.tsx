import { formSettingsSchema, nodesInScope } from '@wrongform/builder-core'
import type { FormSchema, Node, Op } from '@wrongform/builder-core'
import type { createDesignEngine, FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, Checkbox, CheckboxGroup, CloseIcon, Dialog, Field, IconButton, Input, Switch } from '@wrongform/ui'
import { useId, useState } from 'react'

type AiSettings = NonNullable<FormSchema['settings']['ai']>
type TextSettings = Pick<AiSettings, 'summarize' | 'classify'>
type Classification = NonNullable<AiSettings['classify']>
type CategoryDraft = Classification['labels'][number] & { readonly id: string }
export type ResponseAnalysisRegistry = Pick<Parameters<typeof createDesignEngine>[1], 'fields'>

const summaryDefault = { sources: [], maxWords: 120, autoRun: false } satisfies NonNullable<AiSettings['summarize']>
const classificationDefault = { sources: [], labels: [], autoRun: false, applyAsTag: false } satisfies Classification
const panel = 'm-0 grid min-w-0 gap-4 rounded-xl border border-(--wf-color-border)/65 p-4'
const labelStyle = 'flex min-h-8 items-center gap-2 text-sm'

function eligibleFields(schema: FormSchema, registry: ResponseAnalysisRegistry) {
  return [...nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))].flatMap(node => {
    if (node.kind !== 'field') return []
    const definition = registry.fields.get(node.type)
    if (!definition || (definition.version !== undefined && definition.version !== node.typeVersion)) return []
    const properties = definition.propsSchema?.safeParse(node.props)
    if (properties && !properties.success) return []
    const type = typeof definition.exprType === 'function' ? definition.exprType(node.props) : definition.exprType
    return type === 'string' ? [node] : []
  })
}

function configuration(schema: FormSchema): TextSettings {
  const { summarize, classify } = schema.settings.ai ?? {}
  return { ...(summarize && { summarize }), ...(classify && { classify }) }
}

function sameConfiguration(a: TextSettings, b: TextSettings) {
  const sameSources = (first: readonly string[], second: readonly string[]) => first.length === second.length && first.every((key, index) => key === second[index])
  const firstSummary = a.summarize
  const secondSummary = b.summarize
  const firstClassification = a.classify
  const secondClassification = b.classify
  return firstSummary?.maxWords === secondSummary?.maxWords && firstSummary?.autoRun === secondSummary?.autoRun &&
    sameSources(firstSummary?.sources ?? [], secondSummary?.sources ?? []) &&
    firstClassification?.autoRun === secondClassification?.autoRun && firstClassification?.applyAsTag === secondClassification?.applyAsTag &&
    sameSources(firstClassification?.sources ?? [], secondClassification?.sources ?? []) &&
    (firstClassification?.labels.length ?? 0) === (secondClassification?.labels.length ?? 0) &&
    (firstClassification?.labels.every(({ key, description }, index) => {
      const label = secondClassification?.labels[index]
      return key === label?.key && description === label.description
    }) ?? true)
}

function validConfiguration(schema: FormSchema, registry: ResponseAnalysisRegistry, next: TextSettings) {
  const eligible = new Set(eligibleFields(schema, registry).map(node => node.key))
  const { summarize, classify } = next
  const validSources = (sources: readonly string[]) => sources.length > 0 && sources.every(key => eligible.has(key))
  if (summarize && (!validSources(summarize.sources) || !Number.isSafeInteger(summarize.maxWords) || summarize.maxWords < 1)) return false
  if (classify && (!validSources(classify.sources) || !classify.labels.length ||
    new Set(classify.labels.map(label => label.key)).size !== classify.labels.length ||
    classify.labels.some(label => !label.key || label.key.length > 64 || label.key.includes('\0') || !label.description))) return false
  return true
}

export function responseAnalysisOperations(schema: FormSchema, registry: ResponseAnalysisRegistry, previous: TextSettings, next: TextSettings): readonly Op[] | undefined {
  if (!sameConfiguration(configuration(schema), previous) || !validConfiguration(schema, registry, next)) return undefined
  if (sameConfiguration(previous, next)) return []
  const { extract } = schema.settings.ai ?? {}
  const ai = { ...(extract && { extract }), ...next }
  if (Object.keys(ai).length === 0) return [{ kind: 'form.unset', path: ['settings', 'ai'] }]
  return formSettingsSchema.safeParse({ ...schema.settings, ai }).success
    ? [{ kind: 'form.set', path: ['settings', 'ai'], value: ai }] : undefined
}

interface Props {
  readonly schema: FormSchema
  readonly registry: ResponseAnalysisRegistry
  readonly label: (node: Node) => string
  readonly t: FormViewProps['t']
  readonly save: (previous: TextSettings, next: TextSettings) => boolean
  readonly close: () => void
}

function categoryDraft(labels: readonly Classification['labels'][number][]): CategoryDraft[] {
  return labels.map(label => ({ ...label, id: crypto.randomUUID() }))
}

export function ResponseAnalysisSettings({ schema, registry, label, t, save, close }: Props) {
  const [original, setOriginal] = useState(() => configuration(schema))
  const [summary, setSummary] = useState(() => original.summarize ?? summaryDefault)
  const [classification, setClassification] = useState(() => original.classify ?? classificationDefault)
  const [labels, setLabels] = useState(() => categoryDraft(classification.labels))
  const [maxWords, setMaxWords] = useState(() => String(summary.maxWords))
  const [summaryEnabled, setSummaryEnabled] = useState(Boolean(original.summarize))
  const [classificationEnabled, setClassificationEnabled] = useState(Boolean(original.classify))
  const [stale, setStale] = useState(false)
  const summaryId = useId()
  const classificationId = useId()
  const autoSummaryId = useId()
  const autoClassificationId = useId()
  const tagsId = useId()
  const choices = eligibleFields(schema, registry).map(node => ({ value: node.key, label: label(node) }))
  const availableKeys = new Set(choices.map(choice => choice.value))
  const sourceChoices = (keys: readonly string[]) => [...choices, ...keys.filter(key => !availableKeys.has(key))
    .map(key => ({ value: key, label: t('builder.responseAnalysisUnavailableSource', { key }) }))]
  const next = {
    ...(summaryEnabled && { summarize: { ...summary, maxWords: Number(maxWords) } }),
    ...(classificationEnabled && { classify: { ...classification, labels: labels.map(({ key, description }) => ({ key: key.trim(), description: description.trim() })) } }),
  }
  const conflict = stale || !sameConfiguration(original, configuration(schema))
  const allowed = validConfiguration(schema, registry, next)

  function reload() {
    const latest = configuration(schema)
    setOriginal(latest)
    setSummary(latest.summarize ?? summaryDefault)
    setSummaryEnabled(Boolean(latest.summarize))
    setMaxWords(String(latest.summarize?.maxWords ?? summaryDefault.maxWords))
    setClassification(latest.classify ?? classificationDefault)
    setClassificationEnabled(Boolean(latest.classify))
    setLabels(categoryDraft(latest.classify?.labels ?? []))
    setStale(false)
  }

  function editLabel(id: string, field: 'key' | 'description', value: string) {
    setLabels(current => current.map(item => item.id === id ? { ...item, [field]: value } : item))
  }

  return <div className="grid min-w-0 gap-4">
    {conflict && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-(--wf-color-background) p-3 text-sm">
      <span>{t('builder.responseAnalysisChanged')}</span>
      <Button variant="secondary" onClick={reload}>{t('builder.responseAnalysisReload')}</Button>
    </div>}
    <fieldset className={panel}>
      <legend className="px-1 text-sm font-semibold">{t('builder.responseAnalysisSummary')}</legend>
      <label className={labelStyle} htmlFor={summaryId}>
        <Switch id={summaryId} checked={summaryEnabled} onCheckedChange={setSummaryEnabled} />
        {t('builder.responseAnalysisSummaryOn')}
      </label>
      {summaryEnabled && <>
        <CheckboxGroup options={sourceChoices(summary.sources)} value={summary.sources} columns={2} aria-label={t('builder.responseAnalysisSummarySources')}
          onValueChange={sources => setSummary(current => ({ ...current, sources }))} />
        <Field label={t('builder.responseAnalysisMaxWords')}>
          {control => <Input {...control} type="number" min="1" inputMode="numeric" value={maxWords} onChange={event => setMaxWords(event.currentTarget.value)} />}
        </Field>
        <label className={labelStyle} htmlFor={autoSummaryId}>
          <Checkbox id={autoSummaryId} checked={summary.autoRun} onCheckedChange={value => setSummary(current => ({ ...current, autoRun: value === true }))} />
          {t('builder.responseAnalysisAutoSummary')}
        </label>
      </>}
    </fieldset>
    <fieldset className={panel}>
      <legend className="px-1 text-sm font-semibold">{t('builder.responseAnalysisClassification')}</legend>
      <label className={labelStyle} htmlFor={classificationId}>
        <Switch id={classificationId} checked={classificationEnabled} onCheckedChange={setClassificationEnabled} />
        {t('builder.responseAnalysisClassificationOn')}
      </label>
      {classificationEnabled && <>
        <CheckboxGroup options={sourceChoices(classification.sources)} value={classification.sources} columns={2} aria-label={t('builder.responseAnalysisClassificationSources')}
          onValueChange={sources => setClassification(current => ({ ...current, sources }))} />
        {labels.map((item, index) => <div key={item.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg bg-(--wf-color-background) p-3 sm:grid-cols-[minmax(6rem,1fr)_minmax(0,2fr)_auto]">
          <Field label={t('builder.responseAnalysisLabelKey', { number: index + 1 })} className="col-span-2 sm:col-span-1">
            {control => <Input {...control} maxLength={64} value={item.key} onChange={event => editLabel(item.id, 'key', event.currentTarget.value)} />}
          </Field>
          <Field label={t('builder.responseAnalysisLabelDescription', { number: index + 1 })}>
            {control => <Input {...control} value={item.description} onChange={event => editLabel(item.id, 'description', event.currentTarget.value)} />}
          </Field>
          <IconButton variant="ghost" label={t('builder.responseAnalysisRemoveLabel', { number: index + 1 })}
            onClick={() => setLabels(current => current.filter(entry => entry.id !== item.id))}><CloseIcon width={16} height={16} /></IconButton>
        </div>)}
        <Button variant="secondary" className="justify-self-start" onClick={() => setLabels(current => [...current, ...categoryDraft([{ key: '', description: '' }])])}>
          <AddIcon width={16} height={16} />{t('builder.responseAnalysisAddLabel')}
        </Button>
        <label className={labelStyle} htmlFor={autoClassificationId}>
          <Checkbox id={autoClassificationId} checked={classification.autoRun}
            onCheckedChange={value => setClassification(current => ({ ...current, autoRun: value === true }))} />
          {t('builder.responseAnalysisAutoClassification')}
        </label>
        <label className={labelStyle} htmlFor={tagsId}>
          <Checkbox id={tagsId} checked={classification.applyAsTag}
            onCheckedChange={value => setClassification(current => ({ ...current, applyAsTag: value === true }))} />
          {t('builder.responseAnalysisApplyTag')}
        </label>
      </>}
    </fieldset>
    {!allowed && <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('builder.responseAnalysisInvalid')}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close>
      <Button disabled={!allowed || conflict || sameConfiguration(original, next)} onClick={() => {
        if (save(original, next)) close()
        else setStale(true)
      }}>{t('builder.responseAnalysisSave')}</Button>
    </div>
  </div>
}
