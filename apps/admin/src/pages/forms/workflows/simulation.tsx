import type { WorkflowSimulationInput, WorkflowSimulationResult, WorkflowStepCatalogue } from '@wrongform/sdk'
import { Badge, Button, Dialog, Field, Input, Select, Switch } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'

interface Props {
  readonly formId: string
  readonly definition: WorkflowSimulationInput['definition']
  readonly catalogue: WorkflowStepCatalogue | undefined
}

const decisions = {
  approved: 'workflows.decisionApprove', rejected: 'workflows.decisionReject', changes_requested: 'workflows.decisionChanges',
  done: 'workflows.decisionDone', resubmitted: 'workflows.decisionResubmitted',
} as const
const actionLabels = {
  notification: 'workflows.simNotification', document: 'workflows.simDocument', webhook: 'workflows.simWebhook',
  classification: 'workflows.simClassification', response: 'workflows.simResponse',
} as const
const hour = 3_600_000
const resolveName = (label: Readonly<Record<string, string>>, locale: string) =>
  label[locale] ?? label[locale.split('-')[0] ?? 'en'] ?? label.en ?? Object.values(label)[0] ?? ''

export function WorkflowSimulation(props: Props) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button type="button" variant="secondary">{t('workflows.simulate')}</Button></Dialog.Trigger>
    {open && <SimulationPanel {...props} />}
  </Dialog.Root>
}

function SimulationPanel({ formId, definition, catalogue }: Props) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.submissions(formId, { limit: 20 }, undefined, signal), [client, formId])
  const [samples] = useResource(load)
  const [sample, chooseSample] = useState('manual')
  const [values, setValues] = useState<WorkflowSimulationInput['values']>({})
  const [choice, setChoice] = useState<NonNullable<WorkflowSimulationInput['decisions']>>({})
  const [automatic, setAutomatic] = useState(true)
  const [startedAt] = useState(() => Date.now())
  const [hours, setHours] = useState('0')
  const [result, setResult] = useState<WorkflowSimulationResult>()
  const action = useAction()
  const validTime = hours !== '' && Number(hours) >= 0 && Number(hours) <= 8784
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const fields = catalogue?.conditionFields?.filter(field => field.type !== 'list') ?? []
  const human = new Set(catalogue?.steps.filter(step => step.category === 'human').map(step => step.type))
  const tasks = Object.values(definition.steps).filter(step => human.has(step.type))
  const options = samples.kind === 'ready' ? samples.value.items.map(row => ({ value: row.id, label: t('inbox.row', { number: row.number }) })) : []

  function update(key: string, value: string | number | boolean | undefined) {
    setResult(undefined)
    setValues(current => {
      const next = { ...current }
      if (value === undefined) delete next[key]
      else next[key] = value
      return next
    })
  }
  function run(at: string) {
    void action.run(async () => setResult(await client.simulateFormWorkflow(formId, {
      definition, values, ...(sample !== 'manual' && { submissionId: sample }),
      startedAt: new Date(startedAt).toISOString(), until: at, autoApprove: automatic, decisions: choice,
    })))
  }
  return <Dialog.Content portalContainer={document.body} className="grid max-h-[85dvh] gap-4 overflow-auto [inline-size:min(54rem,calc(100%-2rem))]">
    <header className="grid gap-1">
      <Dialog.Title>{t('workflows.simulate')}</Dialog.Title>
      <Dialog.Description>{t('workflows.simDescription')}</Dialog.Description>
    </header>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault()
      event.stopPropagation()
      if (validTime) run(new Date(startedAt + Number(hours) * hour).toISOString())
    }}>
      {options.length > 0 && <Field label={t('workflows.simSample')}>{control => <Select triggerProps={control} disabled={action.busy}
        value={sample} options={[{ value: 'manual', label: t('workflows.simManual') }, ...options]} onValueChange={value => { setResult(undefined); chooseSample(value) }} />}</Field>}
      {fields.length > 0 && <details open={sample === 'manual'} className="rounded-xl border border-(--wf-color-border) p-3">
        <summary className="cursor-pointer text-sm font-medium">{t('workflows.simValues')}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {fields.map(({ node, type, options: choices }) => <Field key={node.key} label={node.label ? resolveName(node.label, locale) || node.key : node.key}>{control => {
            const value = values[node.key]
            if (type === 'boolean' || choices?.length) {
              const options = type === 'boolean' ? [
                { value: 'true', label: t('builder.optionYes') }, { value: 'false', label: t('builder.optionNo') },
              ] : choices?.map(option => ({ value: option.value, label: resolveName(option.label, locale) || option.value })) ?? []
              const selected = options.findIndex(option => option.value === String(value))
              return <Select triggerProps={control} disabled={action.busy} value={selected < 0 ? 'unset' : String(selected)}
                options={[{ value: 'unset', label: t('workflows.simUnspecified') }, ...options.map((option, index) => ({
                  value: String(index), label: option.label,
                }))]} onValueChange={raw => {
                  const choice = options[Number(raw)]?.value
                  update(node.key, choice === undefined ? undefined : type === 'boolean' ? choice === 'true' : choice)
                }} />
            }
            return <Input {...control} disabled={action.busy} type={type === 'number' ? 'number' : 'text'}
              value={typeof value === 'string' || typeof value === 'number' ? value : ''}
              onChange={event => update(node.key, event.currentTarget.value === '' ? undefined
                : type === 'number' ? event.currentTarget.valueAsNumber : event.currentTarget.value)} />
          }}</Field>)}
        </div>
      </details>}
      {tasks.length > 0 && <div className="grid gap-3 rounded-xl border border-(--wf-color-border) p-3">
        <Field label={t('workflows.simAutoApprove')} className="flex items-center justify-between gap-2">{control =>
          <Switch {...control} checked={automatic} onCheckedChange={checked => { setResult(undefined); setAutomatic(checked) }} disabled={action.busy} />}
        </Field>
        {tasks.map(step => {
          const allowed = step.type.endsWith('/approval') ? ['approved', 'rejected', 'changes_requested'] as const
            : step.type.endsWith('/review') ? ['resubmitted'] as const : ['done'] as const
          return <Field key={step.id} label={resolveName(step.name, locale)}>{control => <Select triggerProps={control} disabled={action.busy}
            value={choice[step.id] ?? 'automatic'} options={[{ value: 'automatic', label: t('workflows.simDefaultDecision') },
              ...allowed.map(value => ({ value, label: t(decisions[value]) }))]}
            onValueChange={value => {
              setResult(undefined)
              setChoice(current => {
                const next = { ...current }
                const decision = allowed.find(item => item === value)
                if (decision) next[step.id] = decision
                else delete next[step.id]
                return next
              })
            }} />}</Field>
        })}
      </div>}
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('workflows.simHours')} description={t('workflows.simStarted', { date: date.format(startedAt) })} className="flex-1">{control =>
          <Input {...control} disabled={action.busy} type="number" min="0" max="8784" step="any" value={hours} onChange={event => { setResult(undefined); setHours(event.currentTarget.value) }} />}
        </Field>
        <Button type="submit" disabled={action.busy || !validTime}>{t('workflows.simRun')}</Button>
      </div>
      <RequestError error={action.error} />
    </form>
    {result && <section aria-label={t('workflows.simResults')} className="grid gap-2 rounded-xl border border-(--wf-color-border) p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('workflows.simResults')}</h3>
        <Badge>{result.failure ? t('workflows.runFailed') : result.outcome ? t(`workflows.outcome.${result.outcome}`)
          : result.active.length ? t('workflows.runWaiting') : t('workflows.simNotStarted')}</Badge>
      </div>
      {result.failure && <p className="text-sm text-(--wf-color-muted)">{result.failure}</p>}
      <ol className="m-0 list-none divide-y divide-(--wf-color-border) p-0">
        {[...result.history, ...result.active].map((step, index) => <li key={`${step.stepId}/${index}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="font-medium">{resolveName(step.name, locale)}</span>
          <span className="text-sm text-(--wf-color-muted)">{'outcome' in step
            ? Object.hasOwn(decisions, step.outcome) ? t(decisions[step.outcome as keyof typeof decisions]) : step.outcome
            : t('workflows.runWaiting')} · {date.format(new Date(step.at))}</span>
        </li>)}
      </ol>
      {!!result.effects.length && <ul className="m-0 ps-4 text-sm text-(--wf-color-muted)">
        {result.effects.map((effect, index) => <li key={`${effect.stepId}/${index}`}>{t(actionLabels[effect.kind])} · {resolveName(effect.name, locale)}</li>)}
      </ul>}
      {result.nextAt && <Button type="button" disabled={action.busy} variant="secondary" className="justify-self-start" onClick={() => {
        if (!result.nextAt) return
        setHours(String((Date.parse(result.nextAt) - startedAt) / hour))
        run(result.nextAt)
      }}>{t('workflows.simAdvance')}</Button>}
    </section>}
    <footer className="flex justify-end"><Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close></footer>
  </Dialog.Content>
}
