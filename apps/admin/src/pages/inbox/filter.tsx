import { parseSubmissionFilter } from '@wrongform/sdk'
import type { Cond, QueryField, QueryKind, SubmissionQueryField } from '@wrongform/sdk'
import { Button, Checkbox, Dialog, Field, Input, Select } from '@wrongform/ui'
import { useState } from 'react'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { optionText } from './response-display.js'
import styles from './filter.module.css'

type Leaf = Extract<Cond, { field: QueryField }>
type Operator = Leaf['op']
type Draft = Clause | Group
interface Node { readonly id: string; readonly negated: boolean }
interface Clause extends Node {
  readonly kind: 'clause'
  readonly field: QueryField
  readonly op: Operator
  readonly value: string
  readonly upper: string
  readonly original: Leaf | null
}
interface Group extends Node {
  readonly kind: 'group'
  readonly logic: 'and' | 'or'
  readonly children: readonly Draft[]
}

const operatorLabels = {
  eq: 'inbox.filterEqual', neq: 'inbox.filterNotEqual', lt: 'inbox.filterBelow', lte: 'inbox.filterAtMost',
  gt: 'inbox.filterAbove', gte: 'inbox.filterAtLeast', in: 'inbox.filterIn', contains: 'inbox.filterContains',
  startsWith: 'inbox.filterStarts', isEmpty: 'inbox.filterEmpty', isNotEmpty: 'inbox.filterFilled', between: 'inbox.filterBetween',
} as const satisfies Record<Operator, Message>

const emptyOps = ['isEmpty', 'isNotEmpty'] as const
const textOps = ['eq', 'neq', 'contains', 'startsWith', 'in', ...emptyOps] as const
const orderedOps = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'between', 'in', ...emptyOps] as const
const byKind: Record<QueryKind, readonly Operator[]> = {
  number: orderedOps, date: orderedOps, timestamp: orderedOps, text: textOps, email: textOps,
  boolean: ['eq', 'neq', ...emptyOps], tags: ['contains', ...emptyOps], textList: ['contains', ...emptyOps], json: emptyOps,
}

function stringValue(value: unknown): string {
  if (typeof value === 'string') return value
  return value == null ? '' : JSON.stringify(value)
}

function draftFrom(filter: Cond): Draft {
  if ('not' in filter) {
    const child = draftFrom(filter.not)
    return { ...child, negated: !child.negated }
  }
  const id = crypto.randomUUID()
  if ('and' in filter || 'or' in filter) {
    return 'and' in filter
      ? { id, kind: 'group', negated: false, logic: 'and', children: filter.and.map(draftFrom) }
      : { id, kind: 'group', negated: false, logic: 'or', children: filter.or.map(draftFrom) }
  }
  const pair = filter.op === 'between' ? filter.value : null
  const value = pair ? stringValue(pair[0]) : filter.op === 'in' ? filter.value.map(stringValue).join(', ')
    : 'value' in filter ? stringValue(filter.value) : ''
  return { id, kind: 'clause', negated: false, field: filter.field, op: filter.op,
    value, upper: pair ? stringValue(pair[1]) : '', original: filter }
}

function blankClause(field: SubmissionQueryField): Clause {
  return { id: crypto.randomUUID(), kind: 'clause', negated: false, field: field.field, op: byKind[field.kind][0] ?? 'isEmpty',
    value: field.kind === 'boolean' ? 'true' : field.options?.[0]?.value ?? '', upper: '', original: null }
}

function newGroup(children: readonly Draft[] = []): Group {
  return { id: crypto.randomUUID(), kind: 'group', logic: 'and', negated: false, children }
}

function inputValue(kind: QueryKind, value: string): string | number | boolean {
  if (kind === 'number') {
    const parsed = Number(value.trim())
    if (value.trim() === '' || !Number.isFinite(parsed)) throw new Error('Invalid number')
    return parsed
  }
  if (kind === 'boolean') return value === 'true'
  if (kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new Error('Invalid date')
  if (kind === 'timestamp') return new Date(value).toISOString()
  return value
}

function expression(draft: Draft, fields: readonly SubmissionQueryField[]): unknown {
  let condition: unknown
  if (draft.kind === 'group') {
    if (!draft.children.length) throw new Error('Empty group')
    condition = { [draft.logic]: draft.children.map(child => expression(child, fields)) }
  } else {
    const definition = fields.find(item => item.field === draft.field)
    if (!definition) throw new Error('Unavailable field')
    if (draft.original) condition = draft.original
    else {
      const field = { field: draft.field, op: draft.op }
      switch (draft.op) {
        case 'isEmpty': case 'isNotEmpty': condition = field; break
        case 'between': condition = { ...field, value: [inputValue(definition.kind, draft.value), inputValue(definition.kind, draft.upper)] }; break
        case 'in': condition = { ...field, value: draft.value.split(',').map(value => inputValue(definition.kind, value.trim())) }; break
        default: condition = { ...field, value: inputValue(definition.kind, draft.value) }
      }
    }
  }
  return draft.negated ? { not: condition } : condition
}

type Label = (field: QueryField, def?: SubmissionQueryField) => string

export function FilterDialog({ fields, filter, label, onApply }: {
  readonly fields: readonly SubmissionQueryField[]
  readonly filter: Cond | undefined
  readonly label: Label
  readonly onApply: (value: Cond | undefined) => void
}) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const apply = (value: Cond | undefined) => { onApply(value); setOpen(false) }
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('inbox.filters')}</Button></Dialog.Trigger>
    {open && <FilterEditor fields={fields} filter={filter} label={label} onApply={apply} />}
  </Dialog.Root>
}

function FilterEditor({ fields, filter, label, onApply }: {
  readonly fields: readonly SubmissionQueryField[]
  readonly filter: Cond | undefined
  readonly label: Label
  readonly onApply: (value: Cond | undefined) => void
}) {
  const { t } = useMessages()
  const [draft, setDraft] = useState(() => {
    const existing = filter ? draftFrom(filter) : null
    return existing?.kind === 'group' ? existing : newGroup(existing ? [existing] : [])
  })
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  async function apply() {
    if (!draft.children.length) { onApply(undefined); return }
    setBusy(true)
    try {
      const parsed = await parseSubmissionFilter(expression(draft, fields))
      if (parsed) { onApply(parsed); return }
      setError(true)
    } catch { setError(true) } finally { setBusy(false) }
  }

  return <Dialog.Content className={styles.editor ?? ''}>
    <Dialog.Title>{t('inbox.filters')}</Dialog.Title>
    <Dialog.Description>{t('inbox.filterDescription')}</Dialog.Description>
    <GroupEditor group={draft} depth={0} label={label} fields={fields} onChange={value => {
      setError(false)
      setDraft(value)
    }} />
    {error && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('inbox.filterInvalid')}</p>}
    <div className="flex flex-wrap justify-between gap-2">
      <Button variant="ghost" onClick={() => onApply(undefined)}>{t('inbox.clear')}</Button>
      <div className="flex gap-2">
        <Dialog.Close asChild><Button variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
        <Button disabled={busy} onClick={() => void apply()}>{t('inbox.applyFilters')}</Button>
      </div>
    </div>
  </Dialog.Content>
}

function GroupEditor({ group, depth, fields, label, onChange, onRemove }: {
  readonly group: Group
  readonly depth: number
  readonly fields: readonly SubmissionQueryField[]
  readonly label: Label
  readonly onChange: (group: Group) => void
  readonly onRemove?: () => void
}) {
  const { t } = useMessages()
  const first = fields.find(field => field.field === 'status') ?? fields[0]
  function update(child: Draft) {
    onChange({ ...group, children: group.children.map(item => item.id === child.id ? child : item) })
  }
  function remove(childId: string) {
    onChange({ ...group, children: group.children.filter(item => item.id !== childId) })
  }
  return <fieldset className="m-0 grid min-w-0 gap-3 rounded-xl border border-(--wf-color-control-border)/55 p-3">
    <legend className="px-1 text-sm font-medium">{t('inbox.conditionGroup')}</legend>
    <div className="flex flex-wrap items-end gap-3">
      <Field label={t('inbox.matchConditions')}>{control => <Select triggerProps={control} value={group.logic}
        onValueChange={value => onChange({ ...group, logic: value === 'or' ? 'or' : 'and' })}
        options={[{ value: 'and', label: t('inbox.allConditions') }, { value: 'or', label: t('inbox.anyCondition') }]} />}</Field>
      <label className="flex items-center gap-2 pb-2 text-sm"><Checkbox checked={group.negated}
        onCheckedChange={value => onChange({ ...group, negated: value === true })} />{t('inbox.negate')}</label>
      {onRemove && <Button variant="ghost" onClick={onRemove}>{t('inbox.removeGroup')}</Button>}
    </div>
    {group.children.map(child => child.kind === 'group'
      ? <GroupEditor key={child.id} group={child} depth={depth + 1} fields={fields} label={label}
        onChange={update} onRemove={() => remove(child.id)} />
      : <ClauseEditor key={child.id} clause={child} fields={fields} label={label} onChange={update} onRemove={() => remove(child.id)} />)}
    {first && <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => onChange({ ...group, children: [...group.children, blankClause(first)] })}>
        {t('inbox.addCondition')}
      </Button>
      {depth < 7 && <Button variant="ghost" onClick={() => onChange({ ...group, children: [...group.children, newGroup([blankClause(first)])] })}>
        {t('inbox.addGroup')}
      </Button>}
    </div>}
  </fieldset>
}

function ClauseEditor({ clause, fields, label, onChange, onRemove }: {
  readonly clause: Clause
  readonly fields: readonly SubmissionQueryField[]
  readonly label: Label
  readonly onChange: (clause: Clause) => void
  readonly onRemove: () => void
}) {
  const { t, locale } = useMessages()
  const field = fields.find(item => item.field === clause.field)
  const operators = [...new Set([clause.op, ...(field ? byKind[field.kind] : emptyOps)])]
  const choices = field?.options && (clause.op === 'eq' || clause.op === 'neq' || (clause.op === 'contains' && field.kind === 'textList'))
    ? field.options.map(option => ({ value: option.value, label: optionText(option, locale) })) : undefined
  // Keeps a removed option or free text that an earlier filter used.
  if (choices && clause.value && !choices.some(({ value }) => value === clause.value)) choices.push({ value: clause.value, label: clause.value })
  const hasValue = clause.op !== 'isEmpty' && clause.op !== 'isNotEmpty'
  const inputType = clause.op === 'in' ? 'text' : field?.kind === 'number' ? 'number' : field?.kind === 'date' ? 'date' : 'text'
  const inputLabel = clause.op === 'between' ? t('inbox.filterLower') : t('inbox.filterValue')
  const description = clause.op === 'in' ? t('inbox.filterListHint') : field?.kind === 'timestamp' ? t('inbox.filterTimeHint') : undefined
  return <div className="grid gap-2 rounded-lg bg-(--wf-color-background) p-2.5">
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <Field label={t('inbox.filterField')}>{control => <Select triggerProps={control} value={clause.field}
        options={[...(!field ? [{ value: clause.field, label: clause.field }] : []), ...fields.map(def => ({ value: def.field, label: label(def.field, def) }))]}
        onValueChange={value => {
          const selected = fields.find(item => item.field === value)
          if (selected) onChange({ ...blankClause(selected), id: clause.id, negated: clause.negated })
        }} />}</Field>
      <Field label={t('inbox.filterOperation')}>{control => <Select triggerProps={control} value={clause.op}
        options={operators.map(op => ({ value: op, label: t(operatorLabels[op]) }))}
        onValueChange={value => {
          const op = operators.find(item => item === value)
          if (op) onChange({ ...clause, op, original: null })
        }} />}</Field>
      {hasValue && (field?.kind === 'boolean'
        ? <Field label={inputLabel}>{control => <Select triggerProps={control} value={clause.value} onValueChange={value => onChange({ ...clause, value, original: null })}
          options={[{ value: 'true', label: t('inbox.yes') }, { value: 'false', label: t('inbox.no') }]} />}</Field>
        : choices ? <Field label={inputLabel}>{control => <Select triggerProps={control} value={clause.value} options={choices}
          onValueChange={value => onChange({ ...clause, value, original: null })} />}</Field>
        : <Field label={inputLabel} description={description}>{control => <Input {...control} type={inputType} step="any"
          value={clause.value} onChange={event => onChange({ ...clause, value: event.target.value, original: null })} />}</Field>)}
      {clause.op === 'between' && <Field label={t('inbox.filterUpper')}>{control => <Input {...control} type={inputType} step="any"
        value={clause.upper} onChange={event => onChange({ ...clause, upper: event.target.value, original: null })} />}</Field>}
    </div>
    <div className="flex items-center justify-between gap-2">
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={clause.negated}
        onCheckedChange={value => onChange({ ...clause, negated: value === true })} />{t('inbox.negate')}</label>
      <Button variant="ghost" onClick={onRemove}>{t('inbox.removeCondition')}</Button>
    </div>
  </div>
}
