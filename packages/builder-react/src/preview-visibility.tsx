import type { FormSchema, Node, NodeId } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Accordion, Badge, Button, Dialog, Field, InfoIcon, Select } from '@wrongform/ui'
import { useMemo, useState } from 'react'

type Engine = FormViewProps['engine']
type Translate = FormViewProps['t']
type Trace = NonNullable<NonNullable<ReturnType<Engine['explain']>>['trace']>
type Value = ReturnType<Engine['getState']>['values'][string]

interface VisibilityProps {
  readonly schema: FormSchema
  readonly engine: Engine
  readonly registry: FormViewProps['registry']
  readonly selected: NodeId | undefined
  readonly t: Translate
}

function addressParts(value: string) {
  const index = value.lastIndexOf('@')
  if (index < 0) return { base: value, suffix: '', row: [] }
  const row = value.slice(index + 1).split('.').map(part => /^\d+$/u.test(part) ? Number(part) : part)
  return { base: value.slice(0, index), suffix: value.slice(index), row }
}

function displayValue(value: Value | undefined, t: Translate): string {
  if (value === undefined || value === null || value === '') return t('builder.explainEmpty')
  if (typeof value === 'boolean') return t(value ? 'builder.optionYes' : 'builder.optionNo')
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function TraceRows({ steps, t }: { readonly steps: readonly Trace[]; readonly t: Translate }) {
  return <ul className="m-0 grid min-w-0 list-none gap-1 border-s border-(--wf-color-border) ps-2">
    {steps.map((step, index) => <li key={index} className="grid min-w-0 gap-1">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-1 text-xs">
        <code className="[overflow-wrap:anywhere]">{step.source}</code>
        <span className="text-(--wf-color-muted) [overflow-wrap:anywhere]">
          {step.evaluations === 0 ? t('builder.explainSkipped') : displayValue(step.value, t)}
          {step.evaluations > 1 && <span className="ms-2 tabular-nums">×{step.evaluations}</span>}
        </span>
      </div>
      {step.children.length > 0 && step.evaluations > 0 && <TraceRows steps={step.children} t={t} />}
    </li>)}
  </ul>
}

export function PreviewVisibility(props: VisibilityProps) {
  const [requested, setRequested] = useState('')
  const { t } = props
  return <Dialog.Root>
    <Dialog.Trigger asChild><Button variant="secondary">
      <InfoIcon width={16} height={16} />{t('builder.explainVisibility')}
    </Button></Dialog.Trigger>
    <Dialog.Content portalContainer={document.body}>
      <header className="grid gap-1">
        <Dialog.Title>{t('builder.explainVisibilityTitle')}</Dialog.Title>
        <Dialog.Description>{t('builder.explainVisibilityDescription')}</Dialog.Description>
      </header>
      <VisibilityDetails {...props} requested={requested} choose={setRequested} />
      <footer className="flex justify-end">
        <Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close>
      </footer>
    </Dialog.Content>
  </Dialog.Root>
}

function VisibilityDetails({ schema, engine, registry, selected, requested, choose, t }: VisibilityProps & {
  readonly requested: string
  readonly choose: (value: string) => void
}) {
  const nodes = useMemo(() => new Map<string, Node>(Object.values(schema.nodes).map(node => [node.id, node])), [schema.nodes])
  const current = useMemo(() => engine.getState().nodes, [engine])

  function nodeLabel(node: Node, row: ReturnType<typeof addressParts>['row']) {
    const label = (node.label && engine.interpolate(node.label, row))
      || ('key' in node ? node.key : t('builder.explainUnnamed'))
    const numbers = row.filter(part => typeof part === 'number').map(index => index + 1)
    return numbers.length ? t('builder.explainRow', { label, row: numbers.join(' / ') }) : label
  }

  const options = [...current.keys()].flatMap(value => {
    const { base, row } = addressParts(value)
    const node = nodes.get(base)
    return node ? [{ value, label: nodeLabel(node, row) }] : []
  })
  const value = options.find(option => option.value === requested)?.value
    ?? options.find(option => option.value === selected)?.value ?? options[0]?.value
  if (!value) return <p role="status">{t('builder.explainNoFields')}</p>
  const { base, suffix } = addressParts(value)
  const node = nodes.get(base)
  const explanation = engine.explain(`${base}.visible${suffix}`)
  const print = engine.explain(`${base}.printHidden${suffix}`)
  const hiddenByDisplay = node?.kind === 'field' && registry.designOnly(node)
  const visible = explanation?.value === true && !hiddenByDisplay
  const dependencies = (explanation?.dependencies ?? []).filter(({ address, value }) =>
    address.startsWith('$var.') || /\.value(?:@|$)/u.test(address) || value === false && /\.(?:visible|enabled)(?:@|$)/u.test(address))
  const cause = hiddenByDisplay ? 'builder.explainHiddenDisplay'
    : !visible && explanation?.trace?.value === true ? 'builder.explainHiddenParent' : undefined

  function dependencyLabel(address: string) {
    if (address.startsWith('$var.')) return address
    const { base, row } = addressParts(address)
    const id = base.split('.')[0] ?? ''
    const node = nodes.get(id)
    if (node) return nodeLabel(node, row)
    const page = schema.pages.findIndex(item => item.id === id)
    if (page < 0) return address
    const title = schema.pages[page]?.title
    return (title && engine.interpolate(title)) || t('builder.page', { number: page + 1 })
  }

  return <div className="grid min-w-0 gap-4">
    <Field label={t('builder.explainField')}>{control => <Select value={value} triggerProps={control} options={options} onValueChange={choose} />}</Field>
    {explanation && <div className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={visible ? 'success' : 'neutral'}>{t(visible ? 'builder.explainVisible' : 'builder.explainHidden')}</Badge>
        {cause && <span className="text-sm text-(--wf-color-muted)">{t(cause)}</span>}
      </div>
      {typeof explanation.source === 'string' && <code className="rounded-lg bg-(--wf-color-background) p-2 text-sm [overflow-wrap:anywhere]">
        {explanation.source}
      </code>}
      {dependencies.length > 0 && <dl className="m-0 grid gap-1 text-sm">
        {dependencies.map(({ address, value }) => <div key={address} className="flex min-w-0 flex-wrap justify-between gap-x-3 gap-y-1">
          <dt className="min-w-0 [overflow-wrap:anywhere]">{dependencyLabel(address)}</dt>
          <dd className="m-0 font-medium [overflow-wrap:anywhere]">{displayValue(value, t)}</dd>
        </div>)}
      </dl>}
      {explanation.trace && explanation.trace.children.length > 0 && <Accordion.Root type="single" collapsible>
        <Accordion.Item value="trace">
          <Accordion.Header><Accordion.Trigger>{t('builder.explainSteps')}</Accordion.Trigger></Accordion.Header>
          <Accordion.Content><TraceRows steps={explanation.trace.children} t={t} /></Accordion.Content>
        </Accordion.Item>
      </Accordion.Root>}
    </div>}
    {print && <div className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) p-3">
      <Badge tone={print.value === true ? 'neutral' : 'success'} className="justify-self-start">
        {t(print.value === true ? 'builder.explainPrintHidden' : 'builder.explainPrintShown')}
      </Badge>
      {typeof print.source === 'string' && <code className="rounded-lg bg-(--wf-color-background) p-2 text-sm [overflow-wrap:anywhere]">
        {print.source}
      </code>}
    </div>}
  </div>
}
