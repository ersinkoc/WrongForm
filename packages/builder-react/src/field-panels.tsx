import { paletteEntries, paletteLabel } from '@wrongform/builder-core'
import type { BuilderField, BuilderProperty, FormSchema, Node, NodeDefinition, NodeId, Op, PaletteEntry, SelectionMode } from '@wrongform/builder-core'
import type { FieldData } from '@wrongform/plugin-sdk/client'
import type { FormViewProps } from '@wrongform/renderer'
import { Accordion, AddIcon, Button, CalendarIcon, CheckIcon, ClockIcon, DropdownMenu, Field, FileIcon, GridIcon, IconButton, Input, LayersIcon, MailIcon, MoreIcon, NumberIcon, PhoneIcon, SearchIcon, Select, StarIcon, Switch, Tabs, Textarea, TextIcon, ToggleIcon, TrashIcon } from '@wrongform/ui'
import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { DraggableField } from './canvas.js'
import type { BuilderMediaLibrary } from './media-picker.js'
import { FieldOptions } from './field-options.js'
import { DatasetBinding, datasetSource } from './dataset-binding.js'
import type { DatasetLoader } from './dataset-binding.js'
import { NodeSettings } from './node-settings.js'
import { Outline } from './outline.js'
import type { WfxReferenceProps } from './wfx-field.js'
import styles from './builder.module.css'
import type { ScoreSourceOption } from './score-questions.js'

type Translate = FormViewProps['t']
export type FieldAction = 'duplicate' | 'remove'
const kindIcons = { calendar: CalendarIcon, check: CheckIcon, clock: ClockIcon, grid: GridIcon, mail: MailIcon, number: NumberIcon,
  phone: PhoneIcon, star: StarIcon, text: TextIcon, toggle: ToggleIcon, layers: LayersIcon } as const
const categories = ['basic', 'choice', 'date', 'media', 'structure', 'computed', 'display', 'locale', 'payment', 'other'] as const

function paletteGroups(fields: readonly PaletteEntry[], locale: string, query: string, t: Translate) {
  const groups = new Map<string, { heading: string; fields: PaletteEntry[] }>()
  for (const field of fields) {
    const category = categories.find(item => item === field.category) ?? 'other'
    const heading = t(`builder.category.${category}`)
    const matches = [paletteLabel(field.label, locale), field.id.split('/').at(-1) ?? '', heading]
      .some(value => value.toLocaleLowerCase(locale).includes(query))
    if (!matches) continue
    const group = groups.get(category)
    if (group) group.fields.push(field)
    else groups.set(category, { heading, fields: [field] })
  }
  return categories.flatMap(category => {
    const group = groups.get(category)
    return group ? [{ ...group, category }] : []
  })
}

function FieldPalette({ fields, locale, add, drag, t }: {
  readonly fields: readonly BuilderField[]
  readonly locale: string
  readonly add: (field: BuilderField) => void
  readonly drag: boolean
  readonly t: Translate
}) {
  const [search, setSearch] = useState('')
  const headingId = useId()
  const query = search.trim().toLocaleLowerCase(locale)
  const groups = paletteGroups(paletteEntries(fields), locale, query, t)
  return <div className="grid min-w-0 gap-4">
    <Field label={t('builder.searchFields')} className={styles.searchLabel}>{control => <span className={styles.searchBox}>
      <SearchIcon width={16} height={16} />
      <Input {...control} aria-label={t('builder.searchFields')} placeholder={t('builder.searchFields')} type="search"
        value={search} onChange={event => setSearch(event.currentTarget.value)} data-field-search aria-keyshortcuts="/" />
      {drag && <kbd aria-hidden="true">/</kbd>}
    </span>}</Field>
    {groups.length ? groups.map(({ category, fields, heading }) =>
      <section key={category} aria-labelledby={`${headingId}-${category}`}>
        <h2 className={styles.paletteGroupTitle} id={`${headingId}-${category}`}>{heading}</h2>
        <ul className={styles.items}>{fields.map(field => {
          const label = paletteLabel(field.label, locale)
          const Icon = field.icon && Object.hasOwn(kindIcons, field.icon) ? kindIcons[field.icon as keyof typeof kindIcons] : FileIcon
          const button = <button type="button" className={styles.paletteItem} onClick={() => add(field)} aria-label={t('builder.addField', { field: label })}>
            <span className={styles.fieldIcon}><Icon width={17} height={17} /></span>
            <span>{label}</span><AddIcon className={styles.trailingIcon} width={16} height={16} />
          </button>
          return drag
            ? <DraggableField key={field.key} id={field.key} label={t('builder.dragField', { field: label })}
              instructions={t('builder.moveInstructions')}>{button}</DraggableField>
            : <li key={field.key}>{button}</li>
        })}</ul>
      </section>,
    ) : <p className={styles.hint} role="status">{t(query ? 'builder.noMatches' : 'builder.noFields')}</p>}
  </div>
}

export function Tools({ fields, locale, schema, page, selected, label, add, pick, edit, drag = false, outline, onOutline, t }: {
  readonly fields: readonly BuilderField[]
  readonly locale: string
  readonly schema: FormSchema
  readonly page: FormSchema['pages'][number] | undefined
  readonly selected: ReadonlySet<NodeId>
  readonly label: (node: Node) => string
  readonly add: (field: BuilderField) => void
  readonly pick: (id: NodeId, selection: SelectionMode) => void
  readonly edit: boolean
  readonly drag?: boolean
  readonly outline: boolean
  readonly onOutline: (outline: boolean) => void
  readonly t: Translate
}) {
  return <Tabs.Root value={!edit || outline ? 'outline' : 'fields'} onValueChange={value => onOutline(value === 'outline')}>
    <Tabs.List aria-label={t('builder.tools')} className={styles.toolTabs}>
      {edit && <Tabs.Trigger value="fields">{t('builder.fields')}</Tabs.Trigger>}
      <Tabs.Trigger value="outline">{t('builder.outline')}</Tabs.Trigger>
    </Tabs.List>
    {edit && <Tabs.Content value="fields" className={styles.toolPanel}><FieldPalette fields={fields} locale={locale} add={add} drag={drag} t={t} /></Tabs.Content>}
    <Tabs.Content value="outline" className={styles.toolPanel}>
      <Outline schema={schema} page={page} selected={selected} label={label} pick={pick} drag={drag} t={t} />
    </Tabs.Content>
  </Tabs.Root>
}

const sizes = [3, 4, 6, 8, 12] as const

export function FieldActions({ enabled, act, focusAfterRemove, t }: {
  readonly enabled: boolean
  readonly act: (action: FieldAction) => void
  readonly focusAfterRemove: () => void
  readonly t: Translate
}) {
  const removed = useRef(false)
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <IconButton label={t('builder.fieldActions')} disabled={!enabled} hidden={!enabled} title={t('builder.fieldActions')}>
        <MoreIcon width={19} height={19} />
      </IconButton>
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" onCloseAutoFocus={event => {
      if (!removed.current) return
      event.preventDefault()
      removed.current = false
      focusAfterRemove()
    }}>
      <DropdownMenu.Item onSelect={() => act('duplicate')}>
        <LayersIcon width={16} height={16} />{t('builder.duplicateField')}
      </DropdownMenu.Item>
      <DropdownMenu.Separator />
      <DropdownMenu.Item className={styles.removeAction} onSelect={() => { removed.current = true; act('remove') }}>
        <TrashIcon width={16} height={16} />{t('builder.removeField')}
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
}

export function Inspector({ node, label, locale, properties, definition, logic, validation, dataKey, fieldType, fieldData, linkedBlock, references, highlightReference, planOptions, checkPrintLabel, save, media, loadDatasets, sensitiveFieldOptions, scoreSources, t }: WfxReferenceProps & {
  readonly node: Node | undefined
  readonly label: string
  readonly properties: readonly BuilderProperty[] | undefined
  readonly definition: NodeDefinition | undefined
  readonly logic: ReactNode
  readonly validation: ReactNode
  readonly dataKey: ReactNode
  readonly fieldType: ReactNode
  readonly fieldData: FieldData | undefined
  readonly linkedBlock: ReactNode
  readonly media?: BuilderMediaLibrary
  readonly sensitiveFieldOptions?: readonly { readonly value: string; readonly label: string }[] | undefined
  readonly scoreSources?: readonly ScoreSourceOption[] | undefined
  readonly loadDatasets?: DatasetLoader
  readonly planOptions: (props: Node['props']) => { readonly ops: readonly Op[] } | { readonly error: string }
  readonly checkPrintLabel: (value: string) => boolean
  readonly save: (ops: readonly Op[], label: string) => void
}) {
  if (!node) return <div className={styles.inspectorEmpty}>
    <span className={styles.fieldIcon}><FileIcon width={19} height={19} /></span>
    <p>{t('builder.selectField')}</p>
  </div>
  const span = node.layout.span
  const widths = [...new Set([...sizes, span])].sort((a, b) => a - b)
  const general = <div className="grid min-w-0 gap-5">
    {linkedBlock}
    <FieldTextEditor key={node.id} node={node} label={label} locale={locale} save={save} t={t} />
    {fieldType}
    {dataKey}
    <div className={styles.inspectorSection}>
      <h3>{t('builder.layout')}</h3>
      <Field label={t('builder.width')}>{control => <Select value={String(span)} triggerProps={control}
        options={widths.map(value => ({ value: String(value), label: t('builder.columns', { count: value }) }))}
        onValueChange={value => {
          const next = widths.find(item => String(item) === value)
          if (next) save([{ kind: 'node.set', nodeId: node.id, path: ['layout', 'span'], value: next }], t('builder.width'))
        }} />}</Field>
      <Field label={t('builder.startNewRow')}>{control => <Switch {...control} checked={node.layout.newRow === true}
        onCheckedChange={value => save([{ kind: 'node.set', nodeId: node.id, path: ['layout', 'newRow'], value }], t('builder.startNewRow'))} />}</Field>
      {node.kind === 'field' && <Field label={t('builder.required')}
        {...(typeof node.logic?.required === 'string' && { description: t('builder.requiredByRule') })}>
        {control => <Switch {...control} checked={node.logic?.required === true} disabled={typeof node.logic?.required === 'string'}
          onCheckedChange={value => save([{ kind: 'node.set', nodeId: node.id, path: ['logic', 'required'], value }], t('builder.required'))} />}
      </Field>}
    </div>
    <NodeSettings key={`settings/${node.id}`} node={node} locale={locale} checkPrintLabel={checkPrintLabel} save={save} t={t} />
  </div>
  const source = datasetSource(node.props)
  const dataset = loadDatasets && node.kind === 'field' && properties?.some(property => property.kind === 'choices')
    ? <DatasetBinding key={JSON.stringify(source ?? null)} node={node} load={loadDatasets} planOptions={planOptions}
      save={save} locale={locale} references={references} highlightReference={highlightReference} t={t} />
    : null
  const editProperties = source?.kind === 'dataset'
    ? properties?.filter(property => property.kind !== 'choices' && property.name !== 'searchable') : properties
  const controls = editProperties?.length && definition
    ? <FieldOptions node={node} properties={editProperties} definition={definition} locale={locale} fieldData={fieldData}
      references={references} highlightReference={highlightReference} sensitiveFieldOptions={sensitiveFieldOptions} scoreSources={scoreSources}
      planOptions={planOptions} save={save} {...(media && { media })} t={t} />
    : null
  const options = dataset || controls ? <div className="grid min-w-0 gap-4">{dataset}{controls}</div> : null
  return options || validation || logic ? <Tabs.Root key={node.id} defaultValue="general">
    <Tabs.List aria-label={t('builder.inspector')} className={styles.toolTabs}>
      <Tabs.Trigger value="general">{t('builder.general')}</Tabs.Trigger>
      {options && <Tabs.Trigger value="options">{t('builder.fieldOptions')}</Tabs.Trigger>}
      {validation && <Tabs.Trigger value="validation">{t('builder.validation')}</Tabs.Trigger>}
      {logic && <Tabs.Trigger value="logic">{t('builder.logic')}</Tabs.Trigger>}
    </Tabs.List>
    <Tabs.Content value="general" className={styles.toolPanel}>{general}</Tabs.Content>
    {options && <Tabs.Content value="options" className={styles.toolPanel}>{options}</Tabs.Content>}
    {validation && <Tabs.Content value="validation" className={styles.toolPanel}>{validation}</Tabs.Content>}
    {logic && <Tabs.Content value="logic" className={styles.toolPanel}>{logic}</Tabs.Content>}
  </Tabs.Root> : general
}

const fieldTextKeys = ['label', 'placeholder', 'description', 'help'] as const
type FieldTextKey = typeof fieldTextKeys[number]

function FieldTextEditor({ node, label, locale, save, t }: {
  readonly node: Node
  readonly label: string
  readonly locale: string
  readonly save: (ops: readonly Op[], label: string) => void
  readonly t: Translate
}) {
  const [draft, setDraft] = useState<Partial<Record<FieldTextKey, string>>>({})
  const saved = {
    label,
    placeholder: node.kind === 'field' ? node.placeholder?.[locale] ?? '' : '',
    description: node.description?.[locale] ?? '',
    help: node.help?.[locale] ?? '',
  }
  const name = draft.label ?? saved.label
  const ops = fieldTextKeys.flatMap((key): Op[] => {
    const value = draft[key]?.trim()
    return value !== undefined && value !== saved[key] ? [{ kind: 'node.set', nodeId: node.id, path: [key, locale], value }] : []
  })

  function edit(key: FieldTextKey, value: string) {
    setDraft(current => ({ ...current, [key]: value }))
  }

  function commit() {
    if (!name.trim() || !Object.keys(draft).length) return
    if (ops.length) save(ops, t('builder.applyName'))
    setDraft({})
  }
  return <form className="grid gap-3" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) commit()
  }} onSubmit={event => {
    event.preventDefault()
    commit()
  }}>
    <Field label={t('builder.fieldName')} required>{control => <Input {...control} value={name} maxLength={200}
      onChange={event => edit('label', event.currentTarget.value)} />}</Field>
    {node.kind === 'field' && <Field label={t('builder.placeholder')}>{control => <Input {...control}
      value={draft.placeholder ?? saved.placeholder} maxLength={200} onChange={event => edit('placeholder', event.currentTarget.value)} />}</Field>}
    <Accordion.Root type="single" collapsible defaultValue={saved.description || saved.help ? 'guidance' : ''}>
      <Accordion.Item value="guidance">
        <Accordion.Header><Accordion.Trigger>{t('builder.fieldGuidance')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content className="grid gap-3">
          <Field label={t('builder.fieldDescription')}>{control => <Textarea {...control} rows={2}
            value={draft.description ?? saved.description} onChange={event => edit('description', event.currentTarget.value)} />}</Field>
          <Field label={t('builder.fieldHelp')}>{control => <Textarea {...control} rows={2}
            value={draft.help ?? saved.help} onChange={event => edit('help', event.currentTarget.value)} />}</Field>
        </Accordion.Content>
      </Accordion.Item>
    </Accordion.Root>
    <Button className="justify-self-start" type="submit" variant="secondary" disabled={!name.trim() || !ops.length}>{t('builder.applyName')}</Button>
  </form>
}
