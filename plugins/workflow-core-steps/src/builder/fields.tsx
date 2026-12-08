import { useEffect, useState } from 'react'
import { Button, Field, Input, MultiSelect, Select, Switch, Textarea } from '@wrongform/ui'
import type { WorkflowInspectorOption, WorkflowInspectorProps } from '@wrongform/plugin-sdk/client'

export type Config = Readonly<Record<string, unknown>>
export type Translate = (en: string, tr: string) => string

export function object(value: unknown): Config {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Config : {}
}

export function string(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

interface ValueField {
  readonly label: string
  readonly value: unknown
  change(value: unknown): void
}

export function TextField({ label, value, change, multiline }: ValueField & { readonly multiline?: boolean }) {
  const Component = multiline ? Textarea : Input
  return <Field label={label}>{control =>
    <Component {...control} value={string(value)} onChange={event => change(event.currentTarget.value)} />
  }</Field>
}

export function ChoiceField({ label, value, change, options, placeholder }: ValueField & {
  readonly options: readonly WorkflowInspectorOption[]
  readonly placeholder?: string
}) {
  return <Field label={label}>{control =>
    <Select value={string(value)} options={options} onValueChange={change} triggerProps={control} {...(placeholder && { placeholder })} />
  }</Field>
}

export function ManyField({ label, value, change, options, locale, placeholder }: ValueField & {
  readonly options: readonly WorkflowInspectorOption[]
  readonly locale: string
  readonly placeholder: string
}) {
  const selected = strings(value)
  const missing = selected.filter(key => !options.some(option => option.value === key))
  return <Field label={label}>{control => <MultiSelect value={selected}
    options={[...options, ...missing.map(key => ({ value: key, label: key }))]}
    locale={locale} placeholder={placeholder} onValueChange={change} triggerProps={control} />}</Field>
}

export function ToggleField({ label, value, change }: ValueField) {
  return <Field label={label} className="flex items-center justify-between gap-3">{({ id, ...control }) =>
    <Switch id={id} {...control} checked={value === true} onCheckedChange={change} />
  }</Field>
}

type Directory = Pick<WorkflowInspectorProps, 'findMembers' | 'members' | 'roles'>
type AssigneeProps = ValueField & { readonly t: Translate; readonly directory?: Directory; readonly membersOnly?: boolean }

function MemberField({ value, change, t, find, members }: Omit<ValueField, 'label'> & {
  readonly t: Translate; readonly find: NonNullable<Directory['findMembers']>; readonly members: Directory['members']
}) {
  const selected = string(value)
  const [query, search] = useState('')
  const [entries, setEntries] = useState<readonly WorkflowInspectorOption[]>(members ?? [])
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      void find(query, selected, AbortSignal.timeout(6_000)).then(result => {
        if (!current) return
        setEntries(result)
        setFailed(false)
      }, () => {
        if (current) setFailed(true)
      })
    }, query ? 180 : 0)
    return () => { clearTimeout(timer); current = false }
  }, [find, query, selected, attempt])
  const options = selected && !entries.some(entry => entry.value === selected)
    ? [{ value: selected, label: t('Current member', 'Seçili üye') }, ...entries] : entries
  return <div className="grid gap-2 sm:grid-cols-2">
    <Field label={t('Search members', 'Üye ara')}>{control => <Input {...control} value={query} maxLength={120}
      onChange={event => search(event.currentTarget.value)} />}</Field>
    <ChoiceField label={t('Member', 'Üye')} value={selected} options={options} change={change}
      placeholder={t('Choose a member', 'Üye seç')} />
    {failed && <Button variant="secondary" className="justify-self-start" onClick={() => retry(value => value + 1)}>
      {t('Retry member search', 'Üye aramasını yinele')}
    </Button>}
  </div>
}

export function AssigneeField({ label, value, change, t, directory, membersOnly = false }: AssigneeProps) {
  const valueRecord = object(value)
  const kind = string(valueRecord.kind) || 'submitter'
  const options = [
    { value: 'submitter', label: t('Form respondent', 'Formu dolduran') }, { value: 'user', label: t('Organization user', 'Kuruluş üyesi') },
    { value: 'role', label: t('Organization role', 'Kuruluş rolü') }, { value: 'email', label: t('Email address', 'E-posta adresi') },
    { value: 'expr', label: t('Expression', 'İfade') }, { value: 'dataset', label: t('Dataset', 'Veri kümesi') },
  ].filter(option => !membersOnly || (option.value !== 'email' && option.value !== 'submitter'))
  const fields: Readonly<Record<string, readonly [string, string][]>> = {
    user: [['userId', t('User ID', 'Üye kimliği')]], role: [['roleKey', t('Role key', 'Rol anahtarı')]],
    email: [['email', t('Email address', 'E-posta adresi')]], expr: [['expr', t('Expression', 'İfade')]],
    dataset: [['datasetKey', t('Dataset key', 'Veri kümesi anahtarı')], ['keyExpr', t('Lookup expression', 'Arama ifadesi')],
      ['column', t('Result column', 'Sonuç sütunu')]],
  }
  return <div className="grid gap-3">
    <ChoiceField label={label} value={options.some(option => option.value === kind) ? kind : undefined} options={options} change={next => {
      const key = string(next)
      const details = Object.fromEntries((fields[key] ?? []).map(([field]) => [field, '']))
      change({ kind: key, ...details, ...(key === 'role' && { mode: membersOnly ? 'each' : 'shared' }) })
    }} />
    {(fields[kind] ?? []).map(([key, text]) => {
      const onChange = (next: unknown) => change({ ...valueRecord, [key]: next })
      if (key === 'userId' && directory?.findMembers) return <MemberField key={key} value={valueRecord[key]}
        change={onChange} t={t} find={directory.findMembers} members={directory.members} />
      if (key === 'roleKey' && directory?.roles) {
        const selected = string(valueRecord[key])
        const roles = selected && !directory.roles.some(role => role.value === selected)
          ? [{ value: selected, label: selected }, ...directory.roles] : directory.roles
        return <ChoiceField key={key} label={t('Role', 'Rol')} value={selected} options={roles} change={onChange} />
      }
      return <TextField key={key} label={text} value={valueRecord[key]} change={onChange} />
    })}
    {kind === 'role' && !membersOnly && <ChoiceField label={t('Role assignment', 'Rol ataması')} value={valueRecord.mode}
      options={[{ value: 'shared', label: t('Anyone in the role', 'Roldeki herhangi biri') },
        { value: 'each', label: t('Everyone in the role', 'Roldeki herkes') }]}
      change={mode => change({ ...valueRecord, mode })} />}
  </div>
}

export function AssigneesField({ label, value, change, t, directory, membersOnly = false }: AssigneeProps) {
  const entries: readonly unknown[] = Array.isArray(value) ? value : []
  return <fieldset className="grid gap-3 rounded-xl border border-[var(--wf-border)] p-3">
    <legend className="px-1 text-sm font-medium">{label}</legend>
    {entries.map((assignee, index) => <div key={index} className="grid gap-2">
      <AssigneeField label={t('Recipient', 'Alıcı') + ' ' + (index + 1)} value={assignee} t={t} membersOnly={membersOnly} {...(directory && { directory })}
        change={next => change(entries.map((entry, position) => position === index ? next : entry))} />
      {entries.length > 1 && <Button variant="ghost" className="justify-self-start" onClick={() => change(entries.filter((_, position) => position !== index))}>
        {t('Remove recipient', 'Alıcıyı kaldır')}
      </Button>}
    </div>)}
    <Button variant="secondary" className="justify-self-start" onClick={() => change([...entries, membersOnly ? { kind: 'role', roleKey: 'owner', mode: 'each' } : { kind: 'submitter' }])}>
      {t('Add recipient', 'Alıcı ekle')}
    </Button>
  </fieldset>
}

export function ExpressionMap({ label, value, change, options, t }: ValueField & {
  readonly options?: readonly WorkflowInspectorOption[]
  readonly t: Translate
}) {
  const entries = object(value)
  const [selected, setSelected] = useState('')
  const remaining = options?.filter(option => !Object.hasOwn(entries, option.value))
  return <fieldset className="grid gap-3 rounded-xl border border-[var(--wf-border)] p-3">
    <legend className="px-1 text-sm font-medium">{label}</legend>
    {Object.entries(entries).map(([field, expression]) => <div key={field} className="grid gap-1">
      <TextField label={options?.find(option => option.value === field)?.label ?? field} value={expression}
        change={next => change({ ...entries, [field]: next })} />
      <Button variant="ghost" className="justify-self-start" onClick={() => {
        const next = { ...entries }
        delete next[field]
        change(next)
      }}>{t('Remove field', 'Alanı kaldır')}</Button>
    </div>)}
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
      {remaining ? <ChoiceField label={t('New field', 'Yeni alan')} value={selected} change={value => setSelected(string(value))}
        options={remaining} placeholder={t('Select a field', 'Alan seçin')} />
        : <TextField label={t('Payload key', 'Gövde anahtarı')} value={selected} change={value => setSelected(string(value))} />}
      <Button variant="secondary" disabled={!selected.trim() || Object.hasOwn(entries, selected.trim())}
        onClick={() => { change({ ...entries, [selected.trim()]: '' }); setSelected('') }}>{t('Add', 'Ekle')}</Button>
    </div>
  </fieldset>
}
