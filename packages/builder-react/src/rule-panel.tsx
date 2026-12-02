import { readRuleConstant, readVisualRuleTree, ruleSyntaxIssue } from '@wrongform/builder-core'
import type { emptyOperators, Node, NodeId, RuleError, RuleField, RuleReference, RuleSetting } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Accordion, Button, Field, Tabs } from '@wrongform/ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { canEditVisualRule, VisualRuleForm } from './visual-rule-form.js'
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
  const rule = useMemo(() => typeof current === 'string' && constant === undefined ? readVisualRuleTree(current) : undefined, [current, constant])
  const canEditVisually = typeof current !== 'string' || constant !== undefined || Boolean(rule && canEditVisualRule(rule, fields, emptyChecks))
  const source = typeof current === 'string' ? current : String(constant ?? panel.defaultValue)
  return <Tabs.Root value={canEditVisually ? tab : 'expression'} onValueChange={setTab} className="grid min-w-0 gap-3">
    <Tabs.List aria-label={t('builder.ruleEditor')}>
      <Tabs.Trigger value="visual" disabled={!canEditVisually}>{t('builder.ruleVisual')}</Tabs.Trigger>
      <Tabs.Trigger value="expression">{t('builder.ruleSource')}</Tabs.Trigger>
    </Tabs.List>
    {canEditVisually && <Tabs.Content value="visual">
      <VisualRuleForm key={String(current)} panel={panel} fields={fields} emptyChecks={emptyChecks} locale={props.locale}
        apply={props.apply} t={t} rule={rule} constant={constant} />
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
