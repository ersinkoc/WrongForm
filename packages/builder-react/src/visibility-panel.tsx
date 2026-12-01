import { comparisonOperators, emptyOperators, equalityOperators, paletteLabel, printVisualRule, readVisualRule } from '@wrongform/builder-core'
import type { VisibilityError, VisibilityField, VisualRule } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Field, Input, Select, Textarea } from '@wrongform/ui'
import { useState } from 'react'

interface VisibilityPanelProps {
  readonly current: boolean | string | undefined
  readonly fields: readonly VisibilityField[]
  readonly emptyChecks: readonly (typeof emptyOperators)[number][]
  readonly locale: string
  readonly apply: (visibility: boolean | string) => VisibilityError | null
  readonly t: FormViewProps['t']
}

const operationLabels = {
  '==': 'equals', '!=': 'notEqual', '<': 'less', '<=': 'atMost', '>': 'greater', '>=': 'atLeast',
  isEmpty: 'isEmpty', isFilled: 'isFilled',
} as const

function comparisons(field: VisibilityField) {
  return field.type === 'number' ? comparisonOperators : equalityOperators
}

function conditionSource(field: VisibilityField, operator: string, value: string): string | undefined {
  const fieldKey = field.node.key
  const empty = emptyOperators.find(check => check === operator)
  if (empty) return printVisualRule({ field: fieldKey, operator: empty })
  const comparison = comparisons(field).find(check => check === operator)
  if (!comparison) return
  if (field.type === 'boolean' && value !== 'true' && value !== 'false') return
  const scalar = field.type === 'number' ? Number(value) : field.type === 'boolean' ? value === 'true' : value
  if (typeof scalar === 'number' && (!value.trim() || !Number.isFinite(scalar))) return
  return printVisualRule({ field: fieldKey, operator: comparison, value: scalar })
}

export function VisibilityPanel(props: VisibilityPanelProps) {
  const { current, fields, emptyChecks, t } = props
  const rule = typeof current === 'string' ? readVisualRule(current) : undefined
  if (typeof current === 'string') {
    const field = fields.find(item => item.node.key === rule?.field)
    const supported = field && rule && ('value' in rule
      ? typeof rule.value === field.type && comparisons(field).some(item => item === rule.operator)
      : emptyChecks.includes(rule.operator))
    if (!supported) {
      return <div className="grid gap-3">
        <p className="text-sm text-(--wf-color-muted)">{t('builder.ruleRequiresExpression')}</p>
        <Field label={t('builder.ruleExpression')}>{control => <Textarea {...control} rows={3} value={current} readOnly />}</Field>
      </div>
    }
  }
  return <VisibilityForm key={String(current)} {...props} rule={rule} />
}

function VisibilityForm({ current, fields, emptyChecks, locale, apply, t, rule }: VisibilityPanelProps & { readonly rule: VisualRule | undefined }) {
  const initialMode = rule ? 'when' : current === false ? 'hidden' : 'always'
  const [mode, setMode] = useState(initialMode)
  const [reference, setReference] = useState(rule?.field ?? '')
  const [operator, setOperator] = useState(rule?.operator ?? '==')
  const [value, setValue] = useState(rule && 'value' in rule ? String(rule.value) : '')
  const [error, setError] = useState<VisibilityError | null>(null)
  const field = fields.find(item => item.node.key === reference)
  const operators = field ? [...comparisons(field), ...emptyChecks] : []
  const needsValue = field && comparisons(field).some(op => op === operator)
  const source = mode === 'when' ? field && conditionSource(field, operator, value) : mode === 'always'
  const previous = rule ? printVisualRule(rule) : current !== false
  const labels = fields.map(({ node }) => ({
    value: node.key, label: node.label ? paletteLabel(node.label, locale) || node.key : node.key,
  }))

  return <form className="grid min-w-0 gap-3" onSubmit={event => {
    event.preventDefault()
    if (source !== undefined) setError(apply(source))
  }}>
    <Field label={t('builder.showField')}>{control => <Select value={mode} triggerProps={control} options={[
      { value: 'always', label: t('builder.showAlways') },
      { value: 'hidden', label: t('builder.showNever') },
      { value: 'when', label: t('builder.showWhen'), disabled: !fields.length },
    ]} onValueChange={next => { setError(null); setMode(next) }} />}</Field>
    {mode === 'when' && <>
      <Field label={t('builder.ruleField')}>{control => <Select value={reference} triggerProps={control} placeholder={t('builder.selectField')}
        options={labels.map(option => ({ ...option, label: labels.some(item => item.value !== option.value && item.label === option.label)
          ? `${option.label} (${option.value})` : option.label }))}
        onValueChange={next => { setError(null); setReference(next); setOperator('=='); setValue('') }} />}</Field>
      {field && <Field label={t('builder.ruleCondition')}>{control => <Select value={operator} triggerProps={control}
        options={operators.map(item => ({ value: item, label: t(`builder.ruleOperator.${operationLabels[item]}`) }))}
        onValueChange={next => {
          const found = operators.find(item => item === next)
          if (found) { setError(null); setOperator(found) }
        }} />}</Field>}
      {field && needsValue && <Field label={t('builder.ruleValue')}>{control => field.type === 'boolean'
        ? <Select value={value} triggerProps={control} placeholder={t('builder.chooseRuleValue')}
          options={[{ value: 'true', label: t('builder.optionYes') }, { value: 'false', label: t('builder.optionNo') }]}
          onValueChange={next => { setError(null); setValue(next) }} />
        : <Input {...control} type={field.type === 'number' ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined}
          value={value} onChange={event => { setError(null); setValue(event.currentTarget.value) }} />}
      </Field>}
    </>}
    {error && <p role="alert" className="text-sm text-(--wf-color-danger)">
      {t(error === 'cycle' ? 'builder.visibilityCycle' : 'builder.visibilityInvalid')}
    </p>}
    <Button className="justify-self-start" variant="secondary" type="submit" disabled={source === undefined || source === previous}>
      {t('builder.applyVisibility')}
    </Button>
  </form>
}
