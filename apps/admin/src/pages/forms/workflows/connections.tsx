import type { WorkflowStep } from '@wrongform/sdk'
import { Button, Field, Input, Select } from '@wrongform/ui'
import { useMessages } from '../../../i18n.js'

type Transition = WorkflowStep['transitions'][number]

interface Props {
  readonly step: WorkflowStep
  readonly steps: readonly WorkflowStep[]
  change(step: WorkflowStep): void
}

export function WorkflowConnections({ step, steps, change }: Props) {
  const { t, locale } = useMessages()
  const finish = { value: '$end', label: t('workflows.finish') }
  const targets = [...steps.map(target => ({ value: target.id,
    label: target.name[locale] ?? target.name[locale.split('-')[0] ?? 'en'] ?? target.name.en ?? Object.values(target.name)[0] ?? target.id,
  })), finish]
  const endings = ['completed', 'approved', 'rejected', 'cancelled'] as const
  const save = (transitions: WorkflowStep['transitions']) => change({ ...step, transitions })
  const replace = (index: number, entry: Transition) => save(step.transitions.map((current, position) => position === index ? entry : current))
  function move(index: number, distance: -1 | 1) {
    const changed = [...step.transitions]
    const before = changed[index]
    const after = changed[index + distance]
    if (!before || !after) return
    changed[index] = after
    changed[index + distance] = before
    save(changed)
  }
  return <section className="grid gap-3 rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-4">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold">{t('workflows.connections')}</h3>
      <Button variant="secondary" onClick={() => save([...step.transitions, {
        on: '*', to: steps.find(other => other.id !== step.id)?.id ?? '$end',
      }])}>{t('workflows.addConnection')}</Button>
    </div>
    {step.transitions.map((transition, index) => <fieldset key={index} className="grid gap-3 rounded-lg border border-(--wf-color-border) p-3">
      <legend className="px-1 text-sm font-medium">{t('workflows.connection')} {index + 1}</legend>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label={t('workflows.outcome')} description={t('workflows.outcomeWildcard')}>{control =>
          <Input {...control} value={transition.on} onChange={event => replace(index, { ...transition, on: event.currentTarget.value })} />
        }</Field>
        <Field label={t('workflows.target')}>{control =>
          <Select value={transition.to} options={targets} triggerProps={control} onValueChange={to => {
            const { endOutcome, ...remaining } = transition
            replace(index, { ...remaining, to, ...(to === '$end' && endOutcome && { endOutcome }) })
          }} />
        }</Field>
      </div>
      <Field label={t('workflows.condition')}>{control =>
        <Input {...control} value={transition.when ?? ''} onChange={event => {
          const { when: previous, ...remaining } = transition
          const when = event.currentTarget.value
          if (when !== previous) replace(index, { ...remaining, ...(when && { when }) })
        }} />
      }</Field>
      {transition.to === '$end' && <Field label={t('workflows.endOutcome')}>{control =>
        <Select value={transition.endOutcome ?? 'completed'} triggerProps={control}
          options={endings.map(value => ({ value, label: t(`workflows.outcome.${value}`) }))}
          onValueChange={value => {
            const endOutcome = endings.find(item => item === value)
            if (endOutcome) replace(index, { ...transition, endOutcome })
          }} />
      }</Field>}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" disabled={index === 0} onClick={() => move(index, -1)}>{t('workflows.moveEarlier')}</Button>
        <Button variant="ghost" disabled={index + 1 === step.transitions.length} onClick={() => move(index, 1)}>{t('workflows.moveLater')}</Button>
        <Button variant="ghost" onClick={() => save(step.transitions.filter((_, position) => position !== index))}>
          {t('workflows.removeConnection')}
        </Button>
      </div>
    </fieldset>)}
  </section>
}
