import { parseRuleParameters } from '@wrongform/builder-core'
import type { AvailableValidator, FieldNode, ValidationRef } from '@wrongform/builder-core'
import { Accordion, AddIcon, Badge, Button, Dialog, DropdownMenu, Field, IconButton, ShieldIcon, Switch, Textarea, TrashIcon } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { initialValue, optionLabel, PropertyControl, readOption } from './field-options.js'
import type { Edit } from './field-options.js'
import { PageVisualCondition } from './page-visual-condition.js'
import type { PageVisualConditionOptions } from './page-visual-condition.js'
import { WfxField } from './wfx-field.js'
import type { WfxReferenceProps } from './wfx-field.js'

interface ValidationSettingsProps extends WfxReferenceProps {
  readonly node: FieldNode
  readonly validators: readonly AvailableValidator[]
  readonly visual: Pick<PageVisualConditionOptions, 'fields' | 'emptyChecks'>
  readonly checkExpressions: (rules: readonly ValidationRef[], index: number) => ReadonlySet<'when' | 'params'>
  readonly save: (previous: readonly ValidationRef[], next: readonly ValidationRef[], label: string) => boolean
}

interface Selection {
  readonly validator: AvailableValidator
  readonly previous: readonly ValidationRef[]
  readonly index?: number
}

function ruleName(id: string, t: WfxReferenceProps['t'], source?: 'tenant'): string {
  if (source === 'tenant') return id.slice('tenant/'.length)
  if (!id.startsWith('core-validators/')) return id
  const key = `builder.validator.${id.slice('core-validators/'.length)}`
  const translated = t(key)
  return translated === key ? id : translated
}

function expressionSource(value: unknown): string | undefined {
  if (typeof value === 'object' && value !== null && '$expr' in value && typeof value.$expr === 'string') return value.$expr
}

export function ValidationSettings({ node, validators, save, visual, checkExpressions, ...control }: ValidationSettingsProps) {
  const { t } = control
  const [selection, setSelection] = useState<Selection>()
  const [conflict, setConflict] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const focusReturn = useRef<HTMLButtonElement>(null)
  const rules = node.validations ?? []

  function open(validator: AvailableValidator, index?: number) {
    setConflict(false)
    setSelection({ validator, previous: rules, ...(index !== undefined && { index }) })
  }

  return <div className="grid min-w-0 gap-3">
    {rules.length > 0 && <ul className="m-0 list-none divide-y divide-(--wf-color-border) rounded-xl border border-(--wf-color-border) p-0">
      {rules.map((rule, index) => {
        const validator = validators.find(item => item.id === rule.id)
        const name = ruleName(rule.id, t, validator?.source)
        const expressions = Object.entries(rule.params ?? {}).filter(([, value]) => expressionSource(value) !== undefined)
        const editable = validator && (validator.source === 'tenant' || expressions.every(([name]) => name === validator.expressionParam?.name))
        const parameters = Object.values(rule.params ?? {}).filter(value => typeof value === 'number' || typeof value === 'string').join(' · ')
        return <li key={`${rule.id}-${index}`} className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2 text-sm font-medium">
              <ShieldIcon width={15} height={15} className="mt-0.5 shrink-0 text-(--wf-color-muted)" />
              <span className="[overflow-wrap:anywhere]">{name}</span>
            </div>
            <div className="ms-5 flex min-w-0 flex-wrap items-center gap-1">
              {parameters && <span className="min-w-0 text-xs text-(--wf-color-muted) [overflow-wrap:anywhere]">{parameters}</span>}
              {!validator && <Badge>{t('builder.unavailableValidation')}</Badge>}
              {expressions.length > 0 && <Badge>{t('builder.dynamicValidation')}</Badge>}
              {rule.when && <Badge>{t('builder.conditionalValidation')}</Badge>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {editable && <Button variant="ghost" className="px-2 text-sm" aria-label={t('builder.editValidation', { rule: name })}
              onClick={event => {
                focusReturn.current = event.currentTarget
                open(validator, index)
              }}>{t('builder.editRule')}</Button>}
            <IconButton label={t('builder.removeValidation', { rule: name })} onClick={() => {
              const accepted = save(rules, rules.toSpliced(index, 1), t('builder.removeValidation', { rule: name }))
              setConflict(!accepted)
              if (accepted) addButton.current?.focus()
            }}><TrashIcon width={16} height={16} /></IconButton>
          </div>
        </li>
      })}
    </ul>}
    {conflict && <p role="alert" className="text-sm text-(--wf-color-muted)">{t('builder.validationChanged')}</p>}
    {validators.length > 0 && <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild><Button ref={addButton} className="justify-self-start" variant="secondary">
        <AddIcon width={16} height={16} />{t('builder.addValidation')}
      </Button></DropdownMenu.Trigger>
      <DropdownMenu.Content align="start" onCloseAutoFocus={event => {
        if (focusReturn.current === addButton.current && focusReturn.current) event.preventDefault()
      }}>
        {validators.map(validator => <DropdownMenu.Item key={validator.id} onSelect={() => {
          focusReturn.current = addButton.current
          open(validator)
        }}>{ruleName(validator.id, t, validator.source)}</DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Root>}
    {selection && <Dialog.Root open onOpenChange={open => { if (!open) setSelection(undefined) }}>
      <Dialog.Content aria-describedby={undefined} portalContainer={document.body}
        onCloseAutoFocus={event => {
          event.preventDefault()
          focusReturn.current?.focus()
          focusReturn.current = null
        }}>
        <RuleEditor selection={selection} save={save} visual={visual} checkExpressions={checkExpressions}
          close={() => setSelection(undefined)} {...control} />
      </Dialog.Content>
    </Dialog.Root>}
  </div>
}

function RuleEditor({ selection: { validator, previous, index }, save, close, visual, checkExpressions, ...control }: WfxReferenceProps & {
  readonly selection: Selection
  readonly save: ValidationSettingsProps['save']
  readonly visual: ValidationSettingsProps['visual']
  readonly checkExpressions: ValidationSettingsProps['checkExpressions']
  readonly close: () => void
}) {
  const { locale, t } = control
  const rule = index === undefined ? undefined : previous[index]
  const params = rule?.params ?? {}
  const tenantScript = validator.source === 'tenant'
  const [parameters, setParameters] = useState(() => tenantScript ? JSON.stringify(params, null, 2) : '')
  const expressionParam = validator.expressionParam
  const savedFormula = expressionParam && expressionSource(params[expressionParam.name])
  const [values, setValues] = useState<Record<string, Edit>>({})
  const [message, setMessage] = useState(rule?.message?.[locale] ?? '')
  const predicate = expressionParam?.kind === 'validation-predicate'
  const [formulaEnabled, setFormulaEnabled] = useState(savedFormula !== undefined)
  const useFormula = predicate || formulaEnabled
  const [formula, setFormula] = useState(savedFormula ?? '')
  const [when, setWhen] = useState(rule?.when ?? '')
  const [conditionOpen, setConditionOpen] = useState(Boolean(rule?.when))
  const [invalidCondition, setInvalidCondition] = useState(false)
  const [invalidFormula, setInvalidFormula] = useState(false)
  const [error, setError] = useState<string>()
  const name = ruleName(validator.id, t, validator.source)

  function valueOf(field: AvailableValidator['properties'][number]): Edit {
    return Object.hasOwn(values, field.name) ? values[field.name]! : initialValue(field, params)
  }

  function changeCondition(value: string) {
    setWhen(value)
    setInvalidCondition(false)
  }

  function submit() {
    const updated = new Map(Object.entries(params))
    for (const field of validator.properties) {
      const derived = field.name === expressionParam?.name
      if (derived && useFormula) {
        updated.set(field.name, { $expr: formula })
        continue
      }
      if (rule && !(derived && savedFormula !== undefined) && !Object.hasOwn(values, field.name)) continue
      const input = valueOf(field)
      const value = readOption(field, input)
      if (value !== undefined) updated.set(field.name, value)
      else if (!field.required && input === '') updated.delete(field.name)
      else {
        setError(t('builder.invalidOption', { field: optionLabel(field, t) }))
        return
      }
    }
    const nextParams = tenantScript ? parseRuleParameters(parameters) : Object.fromEntries(updated)
    if (!nextParams) {
      setError(t('builder.invalidValidationParameters'))
      return
    }
    if (!useFormula && !validator.paramsSchema.safeParse(nextParams).success) {
      setError(t('builder.invalidValidation'))
      return
    }
    const messages = { ...rule?.message }
    if (message.trim()) messages[locale] = message.trim()
    else delete messages[locale]
    const condition = when.trim() ? when : undefined
    const next: ValidationRef = { id: validator.id,
      ...(Object.keys(nextParams).length > 0 && { params: nextParams }),
      ...(Object.keys(messages).length > 0 && { message: messages }),
      ...(condition !== undefined && { when: condition }),
    }
    const rules = index === undefined ? [...previous, next] : previous.with(index, next)
    const changedCondition = condition !== rule?.when
    if (useFormula || changedCondition) {
      const invalid = checkExpressions(rules, index ?? previous.length)
      const invalidValue = useFormula && invalid.has('params')
      const invalidWhen = changedCondition && invalid.has('when')
      if (invalidValue || invalidWhen) {
        setError(undefined)
        setInvalidFormula(invalidValue)
        setInvalidCondition(invalidWhen)
        if (invalidWhen) setConditionOpen(true)
        return
      }
    }
    const label = index === undefined ? t('builder.addValidation') : t('builder.editValidation', { rule: name })
    if (save(previous, rules, label)) close()
    else setError(t('builder.validationChanged'))
  }

  return <>
    <Dialog.Title>{name}</Dialog.Title>
    <form className="grid min-w-0 gap-4" noValidate onSubmit={event => { event.preventDefault(); submit() }}>
      {expressionParam && !predicate && <Field label={t('builder.validatorFormulaMode')} className="flex items-center justify-between gap-3">
        {props => <Switch {...props} checked={useFormula} onCheckedChange={value => {
          setFormulaEnabled(value)
          setError(undefined)
          setInvalidFormula(false)
        }} />}
      </Field>}
      {useFormula && expressionParam
        ? <WfxField {...control} label={optionLabel(expressionParam, t)} description={t(predicate ? 'builder.validatorPredicateHelp' : 'builder.validatorFormulaHelp')}
          value={formula} allowEmpty required rows={2} error={invalidFormula ? t(predicate ? 'builder.ruleExpressionType' : 'builder.validatorFormulaError') : undefined}
          change={value => { setFormula(value); setInvalidFormula(false) }} />
        : validator.properties.map(field => <PropertyControl key={field.name} field={field} value={valueOf(field)}
          countries={[]} count={false} change={value => {
            setValues(current => ({ ...current, [field.name]: value }))
            setError(undefined)
          }} {...control} />)}
      {tenantScript && <Field label={t('builder.validationParameters')}>{props => <Textarea {...props} rows={4}
        className="font-mono text-sm" spellCheck={false} value={parameters}
        onChange={event => { setParameters(event.currentTarget.value); setError(undefined) }} />}</Field>}
      <Field label={t('builder.validationMessage')}>{props => <Textarea {...props} rows={2}
        value={message} onChange={event => { setMessage(event.currentTarget.value); setError(undefined) }} />}</Field>
      <Accordion.Root type="single" collapsible value={conditionOpen ? 'condition' : ''} onValueChange={value => setConditionOpen(value === 'condition')}>
        <Accordion.Item value="condition">
          <Accordion.Header><Accordion.Trigger>{t('builder.validationCondition')}</Accordion.Trigger></Accordion.Header>
          <Accordion.Content>
            <WfxField {...control} label={t('builder.validationWhen')} description={t('builder.validationWhenHelp')}
              rows={2} allowEmpty value={when} change={changeCondition}
              error={invalidCondition ? t('builder.ruleExpressionType') : undefined}
              actions={<PageVisualCondition {...visual} locale={locale} t={t} value={when} allowEmpty change={changeCondition}
                title={t('builder.validationCondition')} labels={{ modeLabel: 'builder.validationConditionMode', inactive: 'builder.validationNever' }} />} />
          </Accordion.Content>
        </Accordion.Item>
      </Accordion.Root>
      {error && <p role="alert" className="text-sm text-(--wf-color-danger)">{error}</p>}
      <footer className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit">{t('builder.saveValidation')}</Button>
      </footer>
    </form>
  </>
}
