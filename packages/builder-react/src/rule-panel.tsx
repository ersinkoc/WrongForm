import { comparisonOperators, emptyOperators, equalityOperators, membershipOperators, paletteLabel, printVisualRule, readRuleConstant, readVisualRule } from '@wrongform/builder-core'
import type { Node, RuleError, RuleField, RuleSetting, VisualRule } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Accordion, Button, Field, Input, Select, Textarea } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import { useState } from 'react'

interface FieldLogicProps {
  readonly logic: Node['logic']
  readonly fields: readonly RuleField[]
  readonly emptyChecks: readonly (typeof emptyOperators)[number][]
  readonly locale: string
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

function conditionSource(field: RuleField, operator: string, value: string): string | undefined {
  const fieldKey = field.node.key
  const empty = emptyOperators.find(check => check === operator)
  if (empty) return printVisualRule({ field: fieldKey, operator: empty })
  const comparison = comparisons(field).find(check => check === operator)
  if (!comparison) return
  if (field.type === 'boolean' && value !== 'true' && value !== 'false') return
  if (field.options && !field.options.some(option => option.value === value)) return
  if (comparison === 'in' || comparison === 'not in') return printVisualRule({ field: fieldKey, operator: comparison, value })
  const scalar = field.type === 'number' ? Number(value) : field.type === 'boolean' ? value === 'true' : value
  if (typeof scalar === 'number' && (!value.trim() || !Number.isFinite(scalar))) return
  return printVisualRule({ field: fieldKey, operator: comparison, value: scalar })
}

export function FieldLogic({ logic, fields, emptyChecks, locale, apply, t }: FieldLogicProps) {
  return <Accordion.Root type="single" collapsible defaultValue="visible">
    {rulePanels.map(panel => <Accordion.Item key={panel.setting} value={panel.setting}>
      <Accordion.Header><Accordion.Trigger>{t(panel.title)}</Accordion.Trigger></Accordion.Header>
      <Accordion.Content>
        <RulePanel panel={panel} current={logic?.[panel.setting]} fields={fields} emptyChecks={emptyChecks} locale={locale} t={t}
          apply={value => apply(panel.setting, value, t(panel.applyLabel))} />
      </Accordion.Content>
    </Accordion.Item>)}
  </Accordion.Root>
}

function RulePanel(props: RulePanelProps) {
  const { current, fields, emptyChecks, t } = props
  const constant = readRuleConstant(current)
  const rule = typeof current === 'string' && constant === undefined ? readVisualRule(current) : undefined
  if (typeof current === 'string' && constant === undefined) {
    const field = fields.find(item => item.node.key === rule?.field)
    const supported = field && rule && ('value' in rule
      ? typeof rule.value === (field.type === 'list' ? 'string' : field.type) && comparisons(field).some(item => item === rule.operator)
      : emptyChecks.includes(rule.operator))
    if (!supported) {
      return <div className="grid gap-3">
        <p className="text-sm text-(--wf-color-muted)">{t('builder.ruleRequiresExpression')}</p>
        <Field label={t('builder.ruleExpression')}>{control => <Textarea {...control} rows={3} value={current} readOnly />}</Field>
      </div>
    }
  }
  return <RuleForm key={String(current)} {...props} rule={rule} constant={constant} />
}

function RuleForm({ panel, fields, emptyChecks, locale, apply, t, rule, constant }: RulePanelProps & {
  readonly rule: VisualRule | undefined
  readonly constant: boolean | undefined
}) {
  const priorMode = constant ?? panel.defaultValue
  const previous = rule ? printVisualRule(rule) : priorMode
  const initialMode = rule ? 'when' : priorMode ? 'always' : 'off'
  const [mode, setMode] = useState(initialMode)
  const [reference, setReference] = useState(rule?.field ?? '')
  const [operator, setOperator] = useState(rule?.operator ?? '==')
  const [value, setValue] = useState(rule && 'value' in rule ? String(rule.value) : '')
  const [error, setError] = useState<RuleError | null>(null)
  const field = fields.find(item => item.node.key === reference)
  const operators = field ? [...comparisons(field), ...emptyChecks] : []
  const needsValue = field && comparisons(field).some(op => op === operator)
  const source = mode === 'when' ? field && conditionSource(field, operator, value) : mode === 'always'
  const labels = fields.map(({ node }) => ({
    value: node.key, label: node.label ? paletteLabel(node.label, locale) || node.key : node.key,
  }))
  const choices = field?.options?.map(option => ({ value: option.value, label: paletteLabel(option.label, locale) || option.value }))
  const valueOptions: ChoiceOption[] | undefined = field?.type === 'boolean'
    ? [{ value: 'true', label: t('builder.optionYes') }, { value: 'false', label: t('builder.optionNo') }]
    : choices?.map((option, index) => ({ ...option, label: choices.some(other => other !== option && other.label === option.label)
      ? `${option.label} (${index + 1})` : option.label }))
  if (valueOptions && value && !valueOptions.some(option => option.value === value)) {
    valueOptions.push({ value, label: t('builder.ruleRemovedOption'), disabled: true })
  }

  return <form className="grid min-w-0 gap-3" onSubmit={event => {
    event.preventDefault()
    if (source !== undefined) setError(apply(source))
  }}>
    <Field label={t(panel.modeLabel)}>{control => <Select value={mode} triggerProps={control} options={[
      { value: 'always', label: t(panel.active) },
      { value: 'off', label: t(panel.inactive) },
      { value: 'when', label: t('builder.showWhen'), disabled: !fields.length },
    ]} onValueChange={next => { setError(null); setMode(next) }} />}</Field>
    {mode === 'when' && <>
      <Field label={t('builder.ruleField')}>{control => <Select value={reference} triggerProps={control} placeholder={t('builder.chooseRuleField')}
        options={labels.map(option => ({ ...option, label: labels.some(item => item.value !== option.value && item.label === option.label)
          ? `${option.label} (${option.value})` : option.label }))}
        onValueChange={next => {
          setError(null)
          setReference(next)
          setOperator(fields.find(item => item.node.key === next)?.type === 'list' ? 'in' : '==')
          setValue('')
        }} />}</Field>
      {field && <Field label={t('builder.ruleCondition')}>{control => <Select value={operator} triggerProps={control}
        options={operators.map(item => ({ value: item, label: t(`builder.ruleOperator.${operationLabels[item]}`) }))}
        onValueChange={next => {
          const found = operators.find(item => item === next)
          if (found) { setError(null); setOperator(found) }
        }} />}</Field>}
      {field && needsValue && <Field label={t('builder.ruleValue')}>{control => valueOptions
        ? <Select value={value} triggerProps={control} placeholder={t('builder.chooseRuleValue')}
          options={valueOptions}
          onValueChange={next => { setError(null); setValue(next) }} />
        : <Input {...control} type={field.type === 'number' ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined}
          value={value} onChange={event => { setError(null); setValue(event.currentTarget.value) }} />}
      </Field>}
    </>}
    {error && <p role="alert" className="text-sm text-(--wf-color-danger)">
      {t(error === 'cycle' ? 'builder.ruleCycle' : 'builder.ruleInvalid')}
    </p>}
    <Button className="justify-self-start" variant="secondary" type="submit" disabled={source === undefined || source === previous}>
      {t(panel.applyLabel)}
    </Button>
  </form>
}
