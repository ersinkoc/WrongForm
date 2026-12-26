import type { FormSchema } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, Checkbox, CheckboxGroup, CloseIcon, Field, IconButton, Input, Select } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import { useId } from 'react'

type ExtractSettings = NonNullable<NonNullable<FormSchema['settings']['ai']>['extract']>
export type DocumentAnalysisPlan = ExtractSettings[number] & { readonly draftId: string }
type Translate = FormViewProps['t']

interface SharedProps {
  readonly sources: readonly ChoiceOption[]
  readonly targets: readonly ChoiceOption[]
  readonly t: Translate
}

export function newDocumentAnalysisPlan(plan?: ExtractSettings[number]): DocumentAnalysisPlan {
  return { ...(plan ?? { name: '', sourceFileKey: '', targets: [], autoRun: false, autoApply: false }), draftId: crypto.randomUUID() }
}

function withUnavailable(options: readonly ChoiceOption[], prior: readonly string[], t: Translate) {
  const active = new Set(options.map(option => option.value))
  return [...options, ...prior.filter(key => key && !active.has(key))
    .map(key => ({ value: key, label: t('builder.responseAnalysisUnavailableSource', { key }) }))]
}

export function DocumentAnalysisSettings({ plans, update, ...shared }: SharedProps & {
  readonly plans: readonly DocumentAnalysisPlan[]
  readonly update: (next: readonly DocumentAnalysisPlan[]) => void
}) {
  const { t } = shared
  return <fieldset className="m-0 grid min-w-0 gap-4 rounded-xl border border-(--wf-color-control-border)/65 p-4">
    <legend className="px-1 text-sm font-semibold">{t('builder.responseAnalysisExtraction')}</legend>
    {!shared.sources.length && <p className="m-0 text-sm text-(--wf-color-muted)">{t('builder.responseAnalysisNoAttachments')}</p>}
    {plans.map((plan, index) => <DocumentPlan key={plan.draftId} {...shared} plan={plan} position={index + 1}
      edit={change => update(plans.map(item => item.draftId === plan.draftId ? { ...plan, ...change } : item))}
      remove={() => update(plans.filter(item => item.draftId !== plan.draftId))} />)}
    <Button className="justify-self-start" variant="secondary" disabled={!shared.sources.length}
      onClick={() => update([...plans, newDocumentAnalysisPlan()])}>
      <AddIcon width={16} height={16} />{t('builder.responseAnalysisAddExtraction')}
    </Button>
  </fieldset>
}

function DocumentPlan({ sources, targets, t, plan, position, edit, remove }: SharedProps & {
  readonly plan: DocumentAnalysisPlan
  readonly position: number
  readonly edit: (change: Partial<DocumentAnalysisPlan>) => void
  readonly remove: () => void
}) {
  const autoRun = useId()
  const autoApply = useId()
  const chosen = plan.targets.map(target => target.key)
  const labels = new Map(targets.map(target => [target.value, target.label]))
  const accessibleName = t('builder.responseAnalysisExtractionNumber', { number: position })
  return <section aria-label={accessibleName} className="grid min-w-0 gap-3 rounded-lg bg-(--wf-color-background) p-3">
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
      <Field label={t('builder.responseAnalysisExtractionName')}>
        {control => <Input {...control} maxLength={128} value={plan.name} onChange={event => edit({ name: event.currentTarget.value })} />}
      </Field>
      <IconButton variant="ghost" label={t('builder.responseAnalysisRemoveExtraction', { number: position })} onClick={remove}>
        <CloseIcon width={16} height={16} />
      </IconButton>
    </div>
    <Field label={t('builder.responseAnalysisExtractionSource')}>
      {control => <Select triggerProps={control} value={plan.sourceFileKey}
        placeholder={t('builder.responseAnalysisChooseAttachment')} options={withUnavailable(sources, [plan.sourceFileKey], t)}
        onValueChange={sourceFileKey => edit({ sourceFileKey })} />}
    </Field>
    <CheckboxGroup options={withUnavailable(targets, chosen, t)} value={chosen} columns={2} aria-label={t('builder.responseAnalysisExtractionTargets')}
      onValueChange={keys => edit({ targets: keys.map(key => plan.targets.find(target => target.key === key) ?? { key }) })} />
    {plan.targets.map(({ key, instruction }) => <Field key={key} label={t('builder.responseAnalysisExtractionInstruction', { field: labels.get(key) ?? key })}>
      {control => <Input {...control} maxLength={1_000} value={instruction ?? ''} onChange={event => {
        const value = event.currentTarget.value
        edit({ targets: plan.targets.map(target => target.key === key ? { key, ...(value && { instruction: value }) } : target) })
      }} />}
    </Field>)}
    <label className="flex min-h-8 items-center gap-2 text-sm" htmlFor={autoRun}>
      <Checkbox id={autoRun} checked={plan.autoRun} onCheckedChange={value => edit({ autoRun: value === true })} />
      {t('builder.responseAnalysisAutoExtract')}
    </label>
    <label className="flex min-h-8 items-center gap-2 text-sm" htmlFor={autoApply}>
      <Checkbox id={autoApply} checked={plan.autoApply} onCheckedChange={value => edit({ autoApply: value === true })} />
      {t('builder.responseAnalysisAutoApply')}
    </label>
  </section>
}
