import { readRuleConstant, readVisualRuleTree, ruleSyntaxIssue } from '@wrongform/builder-core'
import type { emptyOperators, Node, FieldRuleSetting, NodeId, RuleError, RuleField, RuleReference } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Accordion, Button, Tabs } from '@wrongform/ui'
import { useMemo, useState } from 'react'
import { DescribeRule } from './logic/describe-rule.js'
import type { RuleAssistant } from './logic/describe-rule.js'
import { RuleExplanation } from './logic/rule-explanation.js'
import { canEditVisualRule, VisualRuleForm } from './visual-rule-form.js'
import { WfxField } from './wfx-field.js'
import type { WfxReferenceProps } from './wfx-field.js'

interface FieldLogicProps {
  readonly logic: Node['logic']
  readonly printHidden: boolean | string | undefined
  readonly assistant?: RuleAssistant
  readonly fields: readonly RuleField[]
  readonly explain: (source: string) => string | undefined
  readonly emptyChecks: readonly (typeof emptyOperators)[number][]
  readonly locale: string
  readonly references: () => readonly RuleReference[]
  readonly highlightReference: (nodeId: NodeId | undefined) => void
  readonly apply: (setting: FieldRuleSetting, value: boolean | string, label: string) => RuleError | null
  readonly valueFormula?: { readonly source: string; readonly apply: (value: string) => RuleError | null }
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
  { setting: 'printHidden', title: 'builder.printVisibility', modeLabel: 'builder.hideInPrint', active: 'builder.showAlways',
    inactive: 'builder.printShown', applyLabel: 'builder.applyPrintRule', defaultValue: false },
] as const

interface RulePanelProps extends Omit<FieldLogicProps, 'logic' | 'printHidden' | 'apply' | 'valueFormula'> {
  readonly panel: typeof rulePanels[number]
  readonly current: boolean | string | undefined
  readonly apply: (value: boolean | string) => RuleError | null
}

export function FieldLogic({ logic, printHidden, assistant, fields, explain, emptyChecks, locale, references, highlightReference, apply, t, valueFormula }: FieldLogicProps) {
  return <Accordion.Root type="single" collapsible defaultValue={valueFormula ? 'formula' : 'visible'}>
    {valueFormula && <Accordion.Item value="formula">
      <Accordion.Header><Accordion.Trigger>{t('builder.valueFormulaTitle')}</Accordion.Trigger></Accordion.Header>
      <Accordion.Content>
        <ValueFormula key={valueFormula.source} {...valueFormula}
          locale={locale} references={references} highlightReference={highlightReference} t={t} />
      </Accordion.Content>
    </Accordion.Item>}
    {rulePanels.map(panel => <Accordion.Item key={panel.setting} value={panel.setting}>
      <Accordion.Header><Accordion.Trigger>{t(panel.title)}</Accordion.Trigger></Accordion.Header>
      <Accordion.Content>
        <RulePanel panel={panel} current={panel.setting === 'printHidden' ? printHidden : logic?.[panel.setting]} fields={fields} explain={explain} emptyChecks={emptyChecks} locale={locale} references={references}
          highlightReference={highlightReference} t={t} {...(assistant && { assistant })}
          apply={value => apply(panel.setting, value, t(panel.applyLabel))} />
      </Accordion.Content>
    </Accordion.Item>)}
  </Accordion.Root>
}

function ValueFormula({ source, apply, t, ...controls }: WfxReferenceProps & {
  readonly source: string
  readonly apply: (value: string) => RuleError | null
}) {
  const [value, setValue] = useState(source)
  const [error, setError] = useState<RuleError | null>(null)
  const invalid = !value.trim() || Boolean(ruleSyntaxIssue(value))
  const feedback = error ? t(error === 'cycle' ? 'builder.ruleCycle' : 'builder.invalidValueFormula') : undefined
  return <form className="grid gap-3" onSubmit={event => {
    event.preventDefault()
    if (!invalid && value !== source) setError(apply(value))
  }}>
    <WfxField {...controls} t={t} label={t('builder.valueFormula')} value={value} required allowEmpty rows={3}
      error={feedback} change={next => { setValue(next); setError(null) }} />
    <Button className="justify-self-start" variant="secondary" type="submit" disabled={invalid || value === source}>
      {t('builder.saveValueFormula')}
    </Button>
  </form>
}

function RulePanel(props: RulePanelProps) {
  const { current, fields, emptyChecks, panel, t } = props
  const [tab, setTab] = useState('visual')
  const constant = readRuleConstant(current)
  const rule = useMemo(() => typeof current === 'string' && constant === undefined ? readVisualRuleTree(current) : undefined, [current, constant])
  const canEditVisually = typeof current !== 'string' || constant !== undefined || Boolean(rule && canEditVisualRule(rule, fields, emptyChecks))
  const source = typeof current === 'string' ? current : String(constant ?? panel.defaultValue)
  return <Tabs.Root value={canEditVisually ? tab : 'expression'} onValueChange={setTab} className="grid min-w-0 gap-3">
    <Tabs.List aria-label={t('builder.ruleEditor')}>
      <Tabs.Trigger value="visual" disabled={!canEditVisually}>{t('builder.ruleVisual')}</Tabs.Trigger>
      <Tabs.Trigger value="expression">{t('builder.ruleSource')}</Tabs.Trigger>
    </Tabs.List>
    {props.assistant && panel.setting !== 'printHidden' && <DescribeRule assistant={props.assistant} setting={panel.setting} title={t(panel.title)} label={t(panel.applyLabel)} t={t} />}
    {canEditVisually && <Tabs.Content value="visual">
      <VisualRuleForm key={String(current)} panel={panel} fields={fields} emptyChecks={emptyChecks} locale={props.locale}
        apply={props.apply} explain={props.explain} t={t} rule={rule} constant={constant} />
    </Tabs.Content>}
    <Tabs.Content value="expression">
      <RuleExpression key={source} source={source} visual={canEditVisually} explain={props.explain} apply={props.apply} label={t(panel.applyLabel)}
        locale={props.locale} references={props.references} highlightReference={props.highlightReference} t={t} />
    </Tabs.Content>
  </Tabs.Root>
}


function RuleExpression({ source, visual, explain, apply, label, locale, references, highlightReference, t }: {
  readonly source: string
  readonly visual: boolean
  readonly explain: FieldLogicProps['explain']
  readonly apply: RulePanelProps['apply']
  readonly label: string
  readonly locale: string
  readonly references: FieldLogicProps['references']
  readonly highlightReference: FieldLogicProps['highlightReference']
  readonly t: FormViewProps['t']
}) {
  const [value, setValue] = useState(source)
  const [error, setError] = useState<RuleError | null>(null)
  const issue = ruleSyntaxIssue(value)
  const feedback = error ? t(error === 'cycle' ? 'builder.ruleCycle' : 'builder.ruleExpressionType') : undefined

  return <form className="grid gap-3" onSubmit={event => {
    event.preventDefault()
    if (!issue && value !== source) setError(apply(value))
  }}>
    <WfxField label={t('builder.ruleExpression')} value={value} error={feedback}
      description={visual ? undefined : t('builder.ruleRequiresExpression')}
      change={next => { setValue(next); setError(null) }} locale={locale} references={references} highlightReference={highlightReference} t={t}
      actions={<Button variant="secondary" type="submit" disabled={issue !== undefined || value === source}>{label}</Button>} />
    {!issue && <RuleExplanation text={explain(value)} t={t} />}
  </form>
}
