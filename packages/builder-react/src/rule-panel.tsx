import { comparisonOperators, emptyOperators, equalityOperators, membershipOperators, paletteLabel, printVisualRule, printVisualRuleGroup, readRuleConstant, readVisualRule, readVisualRuleGroup, ruleSyntaxIssue } from '@wrongform/builder-core'
import type { Node, NodeId, RuleError, RuleField, RuleReference, RuleSetting, VisualRule, VisualRuleGroup } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Accordion, AddIcon, Button, Field, IconButton, Input, Select, Tabs, TrashIcon } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { completionRange, insertRuleReference } from './wfx-completion.js'
import type { CompletionRange } from './wfx-completion.js'
import { WfxInput } from './wfx-input.js'
import { WfxReferenceMenu } from './wfx-reference-menu.js'

interface FieldLogicProps {
  readonly logic: Node['logic']
  readonly fields: readonly RuleField[]
  readonly emptyChecks: readonly (typeof emptyOperators)[number][]
  readonly locale: string
  readonly references: () => readonly RuleReference[]
  readonly highlightReference: (nodeId: NodeId | undefined) => void
  readonly apply: (setting: RuleSetting, value: boolean | string, label: string) => RuleError | null
  readonly t: FormViewProps['t']
}

const rulePanels = [
  { setting: 'visible', title: 'builder.visibility', modeLabel: 'builder.showField', active: 'builder.showAlways',
    inactive: 'builder.showNever', applyLabel: 'builder.applyVisibility', defaultValue: true },
  { setting: 'required', title: 'builder.requirement', modeLabel: 'builder.requireField', active: 'builder.showAlways',
    inactive: 'builder.requireOptional', applyLabel: 'builder.applyRequirement', defaultValue: false },
  { setting: 'enabled', title: 'builder.availability', modeLabel: 'builder.enableField', active: 'builder.showAlways',
    inactive: 'builder.disableField', applyLabel: 'builder.applyAvailability', defaultValue: true },
  { setting: 'readonly', title: 'builder.fieldReadOnly', modeLabel: 'builder.lockField', active: 'builder.showAlways',
    inactive: 'builder.keepEditable', applyLabel: 'builder.applyReadOnly', defaultValue: false },
] as const

interface RulePanelProps extends Omit<FieldLogicProps, 'logic' | 'apply'> {
  readonly panel: typeof rulePanels[number]
  readonly current: boolean | string | undefined
  readonly apply: (value: boolean | string) => RuleError | null
}

const operationLabels = {
  '==': 'equals', '!=': 'notEqual', '<': 'less', '<=': 'atMost', '>': 'greater', '>=': 'atLeast',
  in: 'includes', 'not in': 'excludes',
  isEmpty: 'isEmpty', isFilled: 'isFilled',
} as const

function comparisons(field: RuleField) {
  if (field.type === 'list') return membershipOperators
  return field.type === 'number' ? comparisonOperators : equalityOperators
}

function visualCondition(field: RuleField, operator: string, value: string, original?: VisualRule): VisualRule | undefined {
  const fieldKey = field.node.key
  const empty = emptyOperators.find(check => check === operator)
  if (empty) return { field: fieldKey, operator: empty }
  const comparison = comparisons(field).find(check => check === operator)
  if (!comparison) return
  if (field.type === 'boolean' && value !== 'true' && value !== 'false') return
  const retained = original?.field === fieldKey && original.operator === operator && 'value' in original && original.value === value
  if (field.options && !retained && !field.options.some(option => option.value === value)) return
  if (comparison === 'in' || comparison === 'not in') return { field: fieldKey, operator: comparison, value }
  const scalar = field.type === 'number' ? Number(value) : field.type === 'boolean' ? value === 'true' : value
  if (typeof scalar === 'number' && (!value.trim() || !Number.isFinite(scalar))) return
  return { field: fieldKey, operator: comparison, value: scalar }
}

function canEditCondition(rule: VisualRule, fields: readonly RuleField[], emptyChecks: FieldLogicProps['emptyChecks']) {
  const field = fields.find(item => item.node.key === rule.field)
  return field && ('value' in rule
    ? typeof rule.value === (field.type === 'list' ? 'string' : field.type) && comparisons(field).some(item => item === rule.operator)
    : emptyChecks.includes(rule.operator))
}

export function FieldLogic({ logic, fields, emptyChecks, locale, references, highlightReference, apply, t }: FieldLogicProps) {
  return <Accordion.Root type="single" collapsible defaultValue="visible">
    {rulePanels.map(panel => <Accordion.Item key={panel.setting} value={panel.setting}>
      <Accordion.Header><Accordion.Trigger>{t(panel.title)}</Accordion.Trigger></Accordion.Header>
      <Accordion.Content>
        <RulePanel panel={panel} current={logic?.[panel.setting]} fields={fields} emptyChecks={emptyChecks} locale={locale} references={references}
          highlightReference={highlightReference} t={t}
          apply={value => apply(panel.setting, value, t(panel.applyLabel))} />
      </Accordion.Content>
    </Accordion.Item>)}
  </Accordion.Root>
}

function RulePanel(props: RulePanelProps) {
  const { current, fields, emptyChecks, panel, t } = props
  const [tab, setTab] = useState('visual')
  const constant = readRuleConstant(current)
  const rule = typeof current === 'string' && constant === undefined ? readVisualRule(current) : undefined
  const group = typeof current === 'string' && constant === undefined && !rule ? readVisualRuleGroup(current) : undefined
  const rules = group?.rules ?? (rule ? [rule] : [])
  const canEditVisually = typeof current !== 'string' || constant !== undefined
    || rules.length > 0 && rules.every(condition => canEditCondition(condition, fields, emptyChecks))
  const source = typeof current === 'string' ? current : String(constant ?? panel.defaultValue)
  return <Tabs.Root value={canEditVisually ? tab : 'expression'} onValueChange={setTab} className="grid min-w-0 gap-3">
    <Tabs.List aria-label={t('builder.ruleEditor')}>
      <Tabs.Trigger value="visual" disabled={!canEditVisually}>{t('builder.ruleVisual')}</Tabs.Trigger>
      <Tabs.Trigger value="expression">{t('builder.ruleSource')}</Tabs.Trigger>
    </Tabs.List>
    {canEditVisually && <Tabs.Content value="visual">
      <RuleForm key={String(current)} {...props} rules={rules} join={group?.operator ?? 'and'} constant={constant} />
    </Tabs.Content>}
    <Tabs.Content value="expression">
      <RuleExpression key={source} source={source} visual={canEditVisually} apply={props.apply} label={t(panel.applyLabel)}
        locale={props.locale} references={props.references} highlightReference={props.highlightReference} t={t} />
    </Tabs.Content>
  </Tabs.Root>
}

function RuleExpression({ source, visual, apply, label, locale, references, highlightReference, t }: {
  readonly source: string
  readonly visual: boolean
  readonly apply: RulePanelProps['apply']
  readonly label: string
  readonly locale: string
  readonly references: FieldLogicProps['references']
  readonly highlightReference: FieldLogicProps['highlightReference']
  readonly t: FormViewProps['t']
}) {
  const [value, setValue] = useState(source)
  const [error, setError] = useState<RuleError | null>(null)
  const [completion, setCompletion] = useState<{ range: CompletionRange; choices: readonly RuleReference[] } | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const returnSelection = useRef<{ start: number; end: number } | null>(null)
  useEffect(() => () => highlightReference(undefined), [highlightReference])
  const issue = ruleSyntaxIssue(value)
  let feedback: string | undefined
  if (issue) {
    const lines = value.slice(0, issue.start).split('\n')
    feedback = t('builder.ruleSyntax', { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 })
  } else if (error) feedback = t(error === 'cycle' ? 'builder.ruleCycle' : 'builder.ruleExpressionType')

  function showReferences(complete: boolean) {
    const start = input.current?.selectionStart ?? value.length
    const end = input.current?.selectionEnd ?? start
    const range = completionRange(value, start, end, complete)
    const prefix = range.prefix.toLowerCase()
    returnSelection.current = complete ? { start, end } : null
    setCompletion({ range, choices: references().filter(reference => reference.name.toLowerCase().startsWith(prefix)) })
  }

  function chooseReference(reference: RuleReference) {
    if (!completion) return
    const next = insertRuleReference(value, completion.range, reference)
    setValue(next.value)
    setError(null)
    returnSelection.current = { start: next.caret, end: next.caret }
  }

  function restoreCaret(event: Event) {
    const selection = returnSelection.current
    const control = input.current
    returnSelection.current = null
    if (!selection || !control) return
    event.preventDefault()
    control.focus()
    control.setSelectionRange(selection.start, selection.end)
  }

  return <form className="grid min-w-0 gap-3" onSubmit={event => {
    event.preventDefault()
    if (!issue && value !== source) setError(apply(value))
  }}>
    <Field label={t('builder.ruleExpression')} error={feedback}
      description={visual ? undefined : t('builder.ruleRequiresExpression')}>
      {control => <WfxInput {...control} ref={input} value={value} highlight={issue?.code !== 'expr.too_long'}
        aria-keyshortcuts="Control+Space" onChange={event => {
          setValue(event.currentTarget.value)
          setError(null)
        }} onKeyDown={event => {
          if (event.code !== 'Space' || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          if (!event.repeat) showReferences(true)
        }} />}
    </Field>
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" type="submit" disabled={issue !== undefined || value === source}>{label}</Button>
      <WfxReferenceMenu open={completion !== null} references={completion?.choices ?? []} locale={locale} t={t}
        onOpenChange={open => {
          if (open) showReferences(false)
          else { setCompletion(null); highlightReference(undefined) }
        }}
        onChoose={chooseReference} onHighlight={highlightReference} onCloseAutoFocus={restoreCaret} />
    </div>
  </form>
}

interface ConditionDraft {
  readonly id: number
  readonly reference: string
  readonly operator: string
  readonly value: string
}

function newCondition(id: number, rule?: VisualRule): ConditionDraft {
  return { id, reference: rule?.field ?? '', operator: rule?.operator ?? '==', value: rule && 'value' in rule ? String(rule.value) : '' }
}

function groupSource(rules: readonly VisualRule[], join: VisualRuleGroup['operator']): string | undefined {
  const [first, second, ...rest] = rules
  if (!first) return
  return second ? printVisualRuleGroup({ operator: join, rules: [first, second, ...rest] }) : printVisualRule(first)
}

function RuleForm({ panel, fields, emptyChecks, locale, apply, t, rules, join, constant }: RulePanelProps & {
  readonly rules: readonly VisualRule[]
  readonly join: VisualRuleGroup['operator']
  readonly constant: boolean | undefined
}) {
  const priorMode = constant ?? panel.defaultValue
  const previous = groupSource(rules, join) ?? priorMode
  const [mode, setMode] = useState(rules.length ? 'when' : priorMode ? 'always' : 'off')
  const [operator, setOperator] = useState(join)
  const [conditions, setConditions] = useState(() => rules.length ? rules.map((rule, id) => newCondition(id, rule)) : [newCondition(0)])
  const [error, setError] = useState<RuleError | null>(null)
  const nextId = useRef(conditions.length)
  const form = useRef<HTMLFormElement>(null)
  const grouped = conditions.length > 1
  const complete = conditions.flatMap(({ id, reference, operator, value }) => {
    const field = fields.find(item => item.node.key === reference)
    const rule = field && visualCondition(field, operator, value, rules[id])
    return rule ? [rule] : []
  })
  const source = mode === 'when'
    ? complete.length === conditions.length ? groupSource(complete, operator) : undefined
    : mode === 'always'
  const labels = fields.map(({ node }) => ({
    value: node.key, label: node.label ? paletteLabel(node.label, locale) || node.key : node.key,
  }))
  const fieldOptions = labels.map(option => ({ ...option, label: labels.some(item => item.value !== option.value && item.label === option.label)
    ? `${option.label} (${option.value})` : option.label }))

  function focusCondition(id: number) {
    requestAnimationFrame(() => form.current?.querySelector<HTMLButtonElement>(`[data-condition="${id}"] [role="combobox"]`)?.focus())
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
    {mode === 'when' && <>
      {grouped && <Field label={t('builder.ruleMatch')}>{control => <Select value={operator} triggerProps={control} options={[
        { value: 'and', label: t('builder.ruleMatchAll') }, { value: 'or', label: t('builder.ruleMatchAny') },
      ]} onValueChange={next => {
        if (next === 'and' || next === 'or') { setError(null); setOperator(next) }
      }} />}</Field>}
      {conditions.map((condition, index) => <fieldset key={condition.id} data-condition={condition.id}
        className={grouped ? 'grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) p-3' : 'grid min-w-0 gap-3 border-0 p-0'}>
        {grouped && <legend className="px-1 text-sm font-medium">{t('builder.ruleConditionNumber', { number: index + 1 })}</legend>}
        <RuleCondition condition={condition} fields={fields} emptyChecks={emptyChecks} fieldOptions={fieldOptions} locale={locale} t={t}
          update={change => {
            setError(null)
            setConditions(current => current.map(item => item.id === condition.id ? { ...item, ...change } : item))
          }} />
        {grouped && <IconButton className="justify-self-end" label={t('builder.ruleRemoveCondition', { number: index + 1 })} onClick={() => {
          const remaining = conditions.filter(item => item.id !== condition.id)
          const next = remaining[index] ?? remaining.at(-1)
          setError(null)
          setConditions(remaining)
          if (next) focusCondition(next.id)
        }}><TrashIcon width={16} height={16} /></IconButton>}
      </fieldset>)}
      <Button className="justify-self-start" variant="ghost" onClick={() => {
        const id = nextId.current++
        setError(null)
        setConditions(current => [...current, newCondition(id)])
        focusCondition(id)
      }}><AddIcon width={16} height={16} />{t('builder.ruleAddCondition')}</Button>
    </>}
    {error && <p role="alert" className="text-sm text-(--wf-color-danger)">
      {t(error === 'cycle' ? 'builder.ruleCycle' : 'builder.ruleInvalid')}
    </p>}
    <Button className="justify-self-start" variant="secondary" type="submit" disabled={source === undefined || source === previous}>
      {t(panel.applyLabel)}
    </Button>
  </form>
}

function RuleCondition({ condition, fields, emptyChecks, fieldOptions, locale, t, update }: Pick<RulePanelProps, 'fields' | 'emptyChecks' | 'locale' | 't'> & {
  readonly condition: ConditionDraft
  readonly fieldOptions: readonly ChoiceOption[]
  readonly update: (change: Partial<Omit<ConditionDraft, 'id'>>) => void
}) {
  const { reference, operator, value } = condition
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
  </>
}
