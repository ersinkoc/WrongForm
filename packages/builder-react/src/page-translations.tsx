import { textSchema } from '@wrongform/builder-core'
import type { BuilderField, FormSchema, NodeId, Op, PageId, Text } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Badge, Button, Field, Select, Switch, Textarea } from '@wrongform/ui'
import { useRef, useState } from 'react'
import type { OutlineEntry } from './outline.js'
import { optionLabel } from './field-options.js'
import { languageName } from './language-name.js'

type Translate = FormViewProps['t']
type Source = { kind: 'page'; id: PageId; field: 'title' | 'description' }
  | { kind: 'node'; id: NodeId; field: 'label' | 'placeholder' | 'description' | 'help' | 'printLabel' }
  | { kind: 'property'; id: NodeId; field: string }

export type CheckPrintLabel = (node: NodeId, locale: string, value: string) => boolean

interface Entry {
  readonly id: string
  readonly owner: string
  readonly label: string
  readonly source: Source
  readonly original: string
  readonly translated: string | undefined
}

export interface TranslationPage {
  readonly page: FormSchema['pages'][number]
  readonly position: number
  readonly nodes: readonly OutlineEntry[]
  readonly fields: readonly BuilderField[]
  readonly checkProperty: (node: NodeId, property: string, locale: string, value: string) => boolean
}

function entries({ page, position, nodes, fields: catalog }: TranslationPage, base: string, target: string, t: Translate): Entry[] {
  const result: Entry[] = []
  function add(owner: string, label: string, source: Source, text: Text | undefined) {
    const original = text?.[base]
    if (original?.trim()) result.push({
      id: `${source.kind}/${source.id}/${source.field}`, owner, label, source, original, translated: text?.[target],
    })
  }
  const pageName = page.title?.[base] || t('builder.page', { number: position })
  add(pageName, t('builder.pageTitle'), { kind: 'page', id: page.id, field: 'title' }, page.title)
  add(pageName, t('builder.pageDescription'), { kind: 'page', id: page.id, field: 'description' }, page.description)

  for (const { node } of nodes) {
    const owner = node.label?.[base] || ('key' in node ? node.key : t('form.group'))
    const fields = [
      ['label', node.label, 'builder.fieldName'],
      ['placeholder', node.kind === 'field' ? node.placeholder : undefined, 'builder.placeholder'],
      ['description', node.description, 'builder.fieldDescription'],
      ['help', node.help, 'builder.fieldHelp'],
    ] as const
    for (const [field, text, label] of fields) add(owner, t(label), { kind: 'node', id: node.id, field }, text)
    if (node.print?.label) add(owner, t('builder.printLabel'), { kind: 'node', id: node.id, field: 'printLabel' },
      { ...node.print.label, [base]: node.print.label[base] || owner })
    const properties = catalog.find(field => field.id === node.type && field.version === node.typeVersion)?.properties ?? []
    for (const property of properties) {
      if (property.kind !== 'localizedText') continue
      add(owner, optionLabel(property, t), { kind: 'property', id: node.id, field: property.name }, textSchema.safeParse(node.props[property.name]).data)
    }
  }
  return result
}

function editTranslation({ source }: Entry, locale: string, value: string): Op {
  if (source.kind === 'page') {
    return value ? { kind: 'page.set', pageId: source.id, path: [source.field, locale], value }
      : { kind: 'page.unset', pageId: source.id, path: [source.field, locale] }
  }
  if (source.kind === 'property') return value
    ? { kind: 'node.set', nodeId: source.id, path: ['props', source.field, locale], value }
    : { kind: 'node.unset', nodeId: source.id, path: ['props', source.field, locale] }
  if (source.field === 'printLabel') return value
    ? { kind: 'node.set', nodeId: source.id, path: ['print', 'label', locale], value }
    : { kind: 'node.unset', nodeId: source.id, path: ['print', 'label', locale] }
  return value ? { kind: 'node.set', nodeId: source.id, path: [source.field, locale], value }
    : { kind: 'node.unset', nodeId: source.id, path: [source.field, locale] }
}

export function PageTranslations({ settings, scope, checkPrintLabel, save, t }: {
  readonly settings: FormSchema['settings']
  readonly scope: TranslationPage
  readonly checkPrintLabel: CheckPrintLabel
  readonly save: (op: Op) => void
  readonly t: Translate
}) {
  const [requestedLanguage, setLanguage] = useState('')
  const [missingOnly, setMissingOnly] = useState(false)
  const [requestedEntry, selectEntry] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const missingSwitch = useRef<HTMLButtonElement>(null)
  const { defaultLocale } = settings
  const targets = settings.locales.filter(locale => locale !== defaultLocale)
  const language = targets.find(locale => locale === requestedLanguage) ?? targets[0]
  if (!language) return null

  const available = entries(scope, defaultLocale, language, t)
  const visible = missingOnly ? available.filter(item => !item.translated?.trim()) : available
  const selected = visible.find(item => item.id === requestedEntry) ?? visible[0]

  return <section className="grid min-w-0 gap-4">
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t('builder.translationLanguage')}>{control => <Select triggerProps={control}
        options={targets.map(locale => ({ value: locale, label: languageName(locale) }))} value={language} onValueChange={setLanguage} />}</Field>
      <Field label={t('builder.onlyMissingTranslations')}>{control => <Switch {...control} ref={missingSwitch}
        checked={missingOnly} onCheckedChange={setMissingOnly} />}</Field>
    </div>
    {selected ? <div className="grid min-w-0 gap-4 min-[52rem]:grid-cols-[12.5rem_minmax(0,1fr)]">
      <ul className="m-0 max-h-40 min-w-0 list-none overflow-y-auto rounded-lg border border-(--wf-color-border) p-1 min-[52rem]:max-h-72" ref={list}>
        {visible.map(entry => <li key={entry.id}>
          <Button variant={entry.id === selected.id ? 'secondary' : 'ghost'} aria-pressed={entry.id === selected.id}
            className="my-0.5 min-w-0 w-full whitespace-normal text-start [justify-content:space-between]! [text-align:start]!"
            onClick={() => selectEntry(entry.id)}>
            <span className="grid min-w-0 gap-0.5 py-0.5 [overflow-wrap:anywhere]">
              <strong className="font-medium">{entry.owner}</strong>
              <span className="text-xs text-(--wf-color-muted)">{entry.label}</span>
            </span>
            {!missingOnly && !entry.translated?.trim() && <Badge>{t('builder.translationMissing')}</Badge>}
          </Button>
        </li>)}
      </ul>
      <TranslationEditor key={`${language}/${selected.id}`} entry={selected} base={defaultLocale} language={language} t={t}
        apply={value => {
          if (selected.source.field === 'printLabel' && !checkPrintLabel(selected.source.id, language, value)) return t('builder.invalidPrintLabel')
          if (selected.source.kind === 'property' && !scope.checkProperty(selected.source.id, selected.source.field, language, value)) {
            return t('builder.invalidOption', { field: selected.label })
          }
          save(editTranslation(selected, language, value))
          if (missingOnly && value) requestAnimationFrame(() => {
            const next = list.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
            const focus = next ?? missingSwitch.current
            focus?.focus()
          })
        }} />
    </div> : <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-4 text-sm">
      {t(available.length ? 'builder.noMissingTranslations' : 'builder.noTranslationText')}
    </p>}
  </section>
}

function TranslationEditor({ entry, base, language, apply, t }: {
  readonly entry: Entry
  readonly base: string
  readonly language: string
  readonly apply: (value: string) => string | undefined
  readonly t: Translate
}) {
  const [draft, setDraft] = useState<string>()
  const [error, setError] = useState<string>()
  const current = entry.translated ?? ''
  const value = draft ?? current
  const next = value.trim() ? value : ''
  const dirty = draft !== undefined && next !== current
  return <form className="grid min-w-0 content-start gap-3 rounded-lg border border-(--wf-color-border) p-3" onSubmit={event => {
    event.preventDefault()
    if (!dirty) return
    const invalid = apply(next)
    setError(invalid)
    if (invalid) return
    setDraft(undefined)
  }}>
    <h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{entry.owner} · {entry.label}</h3>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <Field label={languageName(base)}>{control => <Textarea {...control} lang={base} rows={4} readOnly value={entry.original}
        className="bg-(--wf-color-background)" />}</Field>
      <Field label={languageName(language)} error={error}>{control => <Textarea {...control} lang={language} rows={4} value={value}
        onChange={event => { setDraft(event.currentTarget.value); setError(undefined) }} />}</Field>
    </div>
    <Button className="justify-self-start" type="submit" disabled={!dirty}>{t('builder.saveTranslation')}</Button>
  </form>
}
