import { comparisonOperators, emptyOperators, equalityOperators, membershipOperators, paletteLabel, printVisualRuleTree } from '@wrongform/builder-core'
import type { RuleError, RuleField, VisualRule, VisualRuleGroup, VisualRuleTree } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, Field, IconButton, Input, LayersIcon, Select, Switch, TrashIcon } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { RuleExplanation } from './logic/rule-explanation.js'

type Translate = FormViewProps['t']
type EmptyChecks = readonly (typeof emptyOperators)[number][]
type Join = VisualRuleGroup['operator']

const operationLabels = {
  '==': 'equals', '!=': 'notEqual', '<': 'less', '<=': 'atMost', '>': 'greater', '>=': 'atLeast',
  in: 'includes', 'not in': 'excludes',
  isEmpty: 'isEmpty', isFilled: 'isFilled',
} as const

interface DraftCondition {
  readonly kind: 'condition'
  readonly id: string
  readonly reference: string
  readonly operator: string
  readonly value: string
  readonly negated: boolean
  readonly original?: VisualRule
}

interface DraftGroup {
  readonly kind: 'group'
  readonly id: string
  readonly operator: Join
  readonly terms: readonly DraftTerm[]
  readonly negated: boolean
}

type DraftTerm = DraftCondition | DraftGroup

export interface VisualRuleField {
  readonly node: Pick<RuleField['node'], 'key' | 'label'>
  readonly type: RuleField['type']
  readonly options?: RuleField['options']
}

function comparisons(field: VisualRuleField) {
  if (field.type === 'list') return membershipOperators
  return field.type === 'number' ? comparisonOperators : equalityOperators
}

export function canEditVisualRule(rule: VisualRuleTree, fields: readonly VisualRuleField[], emptyChecks: EmptyChecks): boolean {
  if ('rules' in rule) return rule.rules.every(child => canEditVisualRule(child, fields, emptyChecks))
  const field = fields.find(item => item.node.key === rule.field)
  return Boolean(field && ('value' in rule
    ? typeof rule.value === (field.type === 'list' ? 'string' : field.type) && comparisons(field).some(item => item === rule.operator)
    : emptyChecks.includes(rule.operator)))
}

function draftCondition(id: string, rule?: VisualRule & { readonly negated?: true }): DraftCondition {
  return {
    id, kind: 'condition', reference: rule?.field ?? '', operator: rule?.operator ?? '==',
    value: rule && 'value' in rule ? String(rule.value) : '', negated: rule?.negated ?? false, ...(rule && { original: rule }),
  }
}

function draftTerm(id: string, rule: VisualRuleTree): DraftTerm {
  return 'rules' in rule ? {
    id, kind: 'group', operator: rule.operator, negated: rule.negated ?? false,
    terms: rule.rules.map((child, index) => draftTerm(`${id}-${index}`, child)),
  } : draftCondition(id, rule)
}

function initialGroup(rule: VisualRuleTree | undefined): DraftGroup {
  const term = rule ? draftTerm('initial', rule) : draftCondition('initial')
  return term.kind === 'group' ? term : { kind: 'group', id: 'root', operator: 'and', negated: false, terms: [term] }
}

function compactGroup(group: DraftGroup): DraftTerm {
  const [first, second] = group.terms
  return first && !second ? { ...first, negated: first.negated !== group.negated } : group
}

function completeCondition({ reference, operator, value, original }: DraftCondition, fields: readonly VisualRuleField[]): VisualRule | undefined {
  const field = fields.find(item => item.node.key === reference)
  if (!field) return
  const empty = emptyOperators.find(check => check === operator)
  if (empty) return { field: reference, operator: empty }
  const comparison = comparisons(field).find(check => check === operator)
  if (!comparison) return
  if (field.type === 'boolean' && value !== 'true' && value !== 'false') return
  const retained = original?.field === reference && original.operator === operator && 'value' in original && original.value === value
  if (field.options && !retained && !field.options.some(option => option.value === value)) return
  if (comparison === 'in' || comparison === 'not in') return { field: reference, operator: comparison, value }
  const scalar = field.type === 'number' ? Number(value) : field.type === 'boolean' ? value === 'true' : value
  if (typeof scalar === 'number' && (!value.trim() || !Number.isFinite(scalar))) return
  return { field: reference, operator: comparison, value: scalar }
}

function completeTree(term: DraftTerm, fields: readonly VisualRuleField[]): VisualRuleTree | undefined {
  if (term.kind === 'condition') {
    const rule = completeCondition(term, fields)
    if (rule) return term.negated ? { ...rule, negated: true } : rule
    return
  }
  const single = compactGroup(term)
  if (single !== term) return completeTree(single, fields)
  const complete = term.terms.flatMap(child => {
    const rule = completeTree(child, fields)
    return rule ? [rule] : []
  })
  const [first, second, ...rest] = complete
  if (first && second && complete.length === term.terms.length) {
    return { operator: term.operator, rules: [first, second, ...rest], ...(term.negated && { negated: true }) }
  }
}

function conditionToFocus(term: DraftTerm): string | undefined {
  if (term.kind === 'condition') return term.id
  const first = term.terms[0]
  if (first) return conditionToFocus(first)
}

interface Controls {
  readonly fields: readonly VisualRuleField[]
  readonly emptyChecks: EmptyChecks
  readonly fieldOptions: readonly ChoiceOption[]
  readonly locale: string
  readonly t: Translate
  readonly makeId: () => string
  readonly focus: (term: DraftTerm) => void
}

export function VisualRuleForm({ panel, fields, emptyChecks, locale, apply, explain, t, rule, constant }: {
  readonly panel: {
    readonly defaultValue: boolean
    readonly modeLabel: string
    readonly active: string
    readonly inactive: string
    readonly applyLabel: string
  }
  readonly fields: Controls['fields']
  readonly emptyChecks: EmptyChecks
  readonly locale: string
  readonly apply: (value: string | boolean) => RuleError | null
  readonly explain?: (source: string) => string | undefined
  readonly t: Translate
  readonly rule: VisualRuleTree | undefined
  readonly constant: boolean | undefined
}) {
  const priorMode = constant ?? panel.defaultValue
  const previous = rule ? printVisualRuleTree(rule) : priorMode
  const [mode, setMode] = useState(rule ? 'when' : priorMode ? 'always' : 'off')
  const [group, setGroup] = useState(() => initialGroup(rule))
  const [error, setError] = useState<RuleError | null>(null)
  const nextId = useRef(0)
  const form = useRef<HTMLFormElement>(null)
  const complete = mode === 'when' ? completeTree(group, fields) : undefined
  const source = mode === 'when' ? complete && printVisualRuleTree(complete) : mode === 'always'
  const labels = fields.map(({ node }) => ({
    value: node.key, label: node.label ? paletteLabel(node.label, locale) || node.key : node.key,
  }))
  const fieldOptions = labels.map(option => ({ ...option, label: labels.some(item => item.value !== option.value && item.label === option.label)
    ? `${option.label} (${option.value})` : option.label }))
  const controls: Controls = { fields, emptyChecks, fieldOptions, locale, t,
    makeId: () => `local-${nextId.current++}`,
    focus(term) {
      const id = conditionToFocus(term)
      if (id) requestAnimationFrame(() => form.current?.querySelector<HTMLButtonElement>(`[data-condition="${id}"] [role="combobox"]`)?.focus())
    },
  }

  return <form ref={form} className="grid min-w-0 gap-3" onSubmit={event => {
    event.preventDefault()
    if (source !== undefined) setError(apply(source))
  }}>
    <Field label={t(panel.modeLabel)}>{control => <Select value={mode} triggerProps={control} options={[
      { value: 'always', label: t(panel.active) },
      { value: 'off', label: t(panel.inactive) },
      { value: 'when', label: t('builder.showWhen'), disabled: !fields.length },
    ]} onValueChange={next => { setError(null); setMode(next) }} />}</Field>
    {mode === 'when' && <GroupRows group={group} root controls={controls} change={next => {
      const compact = compactGroup(next)
      setGroup(compact.kind === 'group' ? compact : { ...next, terms: [compact], negated: false })
      setError(null)
    }} />}
    {explain && typeof source === 'string' && <RuleExplanation text={explain(source)} t={t} />}
    {error && <p role="alert" className="text-sm text-(--wf-color-danger)">
      {t(error === 'cycle' ? 'builder.ruleCycle' : 'builder.ruleInvalid')}
    </p>}
    <Button className="justify-self-start" variant="secondary" type="submit" disabled={source === undefined || source === previous}>
      {t(panel.applyLabel)}
    </Button>
  </form>
}

function GroupRows({ group, root = false, controls, change }: {
  readonly group: DraftGroup
  readonly root?: boolean
  readonly controls: Controls
  readonly change: (group: DraftGroup) => void
}) {
  const { t, focus, makeId } = controls
  const grouped = group.terms.length > 1

  function updateTerm(index: number, entry: DraftTerm) {
    change({ ...group, terms: group.terms.with(index, entry) })
  }

  function addTerm(entry: DraftTerm) {
    change({ ...group, terms: [...group.terms, entry] })
    focus(entry)
  }

  return <div className="grid min-w-0 gap-3">
    {grouped && <>
      <Field label={t('builder.ruleMatch')}>{control => <Select value={group.operator} triggerProps={control} options={[
        { value: 'and', label: t('builder.ruleMatchAll') }, { value: 'or', label: t('builder.ruleMatchAny') },
      ]} onValueChange={operator => { if (operator === 'and' || operator === 'or') change({ ...group, operator }) }} />}</Field>
      <Field className="flex items-center justify-between gap-2 text-sm" label={t('builder.ruleInvertGroup')}>{control =>
        <Switch {...control} checked={group.negated} onCheckedChange={negated => change({ ...group, negated })} />
      }</Field>
    </>}
    {group.terms.map((term, index) => {
      const nested = term.kind === 'group'
      const name = t(nested ? 'builder.ruleGroupNumber' : 'builder.ruleConditionNumber', { number: index + 1 })
      return <fieldset key={term.id} data-condition={!nested ? term.id : undefined}
        className={grouped ? 'grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) p-2.5' : 'grid min-w-0 gap-3 border-0 p-0'}>
        {grouped && <legend className="px-1 text-sm font-medium">{name}</legend>}
        {nested ? <GroupRows group={term} controls={controls} change={next => updateTerm(index, compactGroup(next))} />
          : <ConditionRow condition={term} controls={controls} update={edit => updateTerm(index, { ...term, ...edit })} />}
        {grouped && <IconButton className="justify-self-end"
          label={t(nested ? 'builder.ruleRemoveGroup' : 'builder.ruleRemoveCondition', { number: index + 1 })} onClick={() => {
            const remaining = group.terms.toSpliced(index, 1)
            const next = remaining[index] ?? remaining.at(-1)
            change({ ...group, terms: remaining })
            if (next) focus(next)
          }}><TrashIcon width={16} height={16} /></IconButton>}
      </fieldset>
    })}
    <div className="flex flex-wrap gap-1">
      <Button variant="ghost" onClick={() => addTerm(draftCondition(makeId()))}>
        <AddIcon width={16} height={16} />{t('builder.ruleAddCondition')}
      </Button>
      {root && <Button variant="ghost" onClick={() => addTerm({
        id: makeId(), kind: 'group', operator: group.operator === 'and' ? 'or' : 'and', negated: false,
        terms: [draftCondition(makeId()), draftCondition(makeId())],
      })}><LayersIcon width={16} height={16} />{t('builder.ruleAddGroup')}</Button>}
    </div>
  </div>
}

function ConditionRow({ condition, controls, update }: {
  readonly condition: DraftCondition
  readonly controls: Controls
  readonly update: (change: Partial<Pick<DraftCondition, 'reference' | 'operator' | 'value' | 'negated'>>) => void
}) {
  const { fields, emptyChecks, fieldOptions, locale, t } = controls
  const { reference, operator, value, negated } = condition
  const field = fields.find(item => item.node.key === reference)
  const operators = field ? [...comparisons(field), ...emptyChecks] : []
  const needsValue = field && comparisons(field).some(op => op === operator)
  const choices = field?.options?.map(option => ({ value: option.value, label: paletteLabel(option.label, locale) || option.value }))
  const valueOptions: ChoiceOption[] | undefined = field?.type === 'boolean'
    ? [{ value: 'true', label: t('builder.optionYes') }, { value: 'false', label: t('builder.optionNo') }]
    : choices?.map((option, index) => ({ ...option, label: choices.some(other => other !== option && other.label === option.label)
      ? `${option.label} (${index + 1})` : option.label }))
  if (valueOptions && value && !valueOptions.some(option => option.value === value)) {
    valueOptions.push({ value, label: t('builder.ruleRemovedOption'), disabled: true })
  }

  return <>
    <Field label={t('builder.ruleField')}>{control => <Select value={reference} triggerProps={control} placeholder={t('builder.chooseRuleField')}
      options={fieldOptions} onValueChange={next => update({
        reference: next, operator: fields.find(item => item.node.key === next)?.type === 'list' ? 'in' : '==', value: '',
      })} />}</Field>
    {field && <Field label={t('builder.ruleCondition')}>{control => <Select value={operator} triggerProps={control}
      options={operators.map(item => ({ value: item, label: t(`builder.ruleOperator.${operationLabels[item]}`) }))}
      onValueChange={next => update({ operator: next })} />}</Field>}
    {field && needsValue && <Field label={t('builder.ruleValue')}>{control => valueOptions
      ? <Select value={value} triggerProps={control} placeholder={t('builder.chooseRuleValue')}
        options={valueOptions} onValueChange={next => update({ value: next })} />
      : <Input {...control} type={field.type === 'number' ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined}
        value={value} onChange={event => update({ value: event.currentTarget.value })} />}
    </Field>}
    {field && <Button className="justify-self-start" variant={negated ? 'secondary' : 'ghost'} aria-pressed={negated}
      onClick={() => update({ negated: !negated })}>{t('builder.ruleInvertCondition')}</Button>}
  </>
}
