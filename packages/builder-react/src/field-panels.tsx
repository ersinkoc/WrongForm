import { paletteLabel } from '@wrongform/builder-core'
import type { BuilderField, BuilderProperty, Node, NodeDefinition, NodeId, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, ClockIcon, DropdownMenu, Field, FileIcon, IconButton, Input, LayersIcon, MoreIcon, NumberIcon, SearchIcon, Select, StarIcon, Switch, Tabs, TextIcon, TrashIcon } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { DraggableField } from './canvas.js'
import { FieldOptions } from './field-options.js'
import styles from './builder.module.css'

type Translate = FormViewProps['t']
export interface OutlineEntry { readonly node: Node; readonly depth: number }
export type FieldAction = 'duplicate' | 'remove'
const kindIcons = { clock: ClockIcon, number: NumberIcon, star: StarIcon, text: TextIcon } as const

function FieldPalette({ fields, locale, add, drag, t }: {
  readonly fields: readonly BuilderField[]
  readonly locale: string
  readonly add: (field: BuilderField) => void
  readonly drag: boolean
  readonly t: Translate
}) {
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase(locale)
  const visible = fields.filter(field => paletteLabel(field.label, locale).toLocaleLowerCase(locale).includes(query))
  return <div className="grid min-w-0 gap-4">
    <Field label={t('builder.searchFields')} className={styles.searchLabel}>{control => <span className={styles.searchBox}>
      <SearchIcon width={16} height={16} />
      <Input {...control} aria-label={t('builder.searchFields')} placeholder={t('builder.searchFields')} type="search"
        value={search} onChange={event => setSearch(event.currentTarget.value)} />
    </span>}</Field>
    {visible.length ? <ul className={styles.items}>{visible.map(field => {
      const label = paletteLabel(field.label, locale)
      const Icon = field.icon && Object.hasOwn(kindIcons, field.icon) ? kindIcons[field.icon as keyof typeof kindIcons] : FileIcon
      const button = <button type="button" className={styles.paletteItem} onClick={() => add(field)} aria-label={t('builder.addField', { field: label })}>
          <span className={styles.fieldIcon}><Icon width={17} height={17} /></span>
          <span>{label}</span><AddIcon className={styles.trailingIcon} width={16} height={16} />
        </button>
      return drag
        ? <DraggableField key={field.id} id={field.id} label={t('builder.dragField', { field: label })}
          instructions={t('builder.moveInstructions')}>{button}</DraggableField>
        : <li key={field.id}>{button}</li>
    })}</ul> : <p className={styles.hint}>{t(query ? 'builder.noMatches' : 'builder.noFields')}</p>}
  </div>
}

export function Tools({ fields, locale, pageNodes, selected, label, add, pick, edit, drag = false, t }: {
  readonly fields: readonly BuilderField[]
  readonly locale: string
  readonly pageNodes: readonly OutlineEntry[]
  readonly selected: ReadonlySet<NodeId>
  readonly label: (node: Node) => string
  readonly add: (field: BuilderField) => void
  readonly pick: (id: NodeId) => void
  readonly edit: boolean
  readonly drag?: boolean
  readonly t: Translate
}) {
  const [tab, setTab] = useState('fields')
  return <Tabs.Root value={edit ? tab : 'outline'} onValueChange={setTab}>
    <Tabs.List aria-label={t('builder.tools')} className={styles.toolTabs}>
      {edit && <Tabs.Trigger value="fields">{t('builder.fields')}</Tabs.Trigger>}
      <Tabs.Trigger value="outline">{t('builder.outline')}</Tabs.Trigger>
    </Tabs.List>
    {edit && <Tabs.Content value="fields" className={styles.toolPanel}><FieldPalette fields={fields} locale={locale} add={add} drag={drag} t={t} /></Tabs.Content>}
    <Tabs.Content value="outline" className={styles.toolPanel}>
      {pageNodes.length ? <ul className={styles.items}>{pageNodes.map(({ node, depth }) => <li key={node.id}>
        <button type="button" className={styles.outlineItem} style={{ paddingInlineStart: `${.55 + Math.min(depth, 4) * .75}rem` }}
          aria-pressed={selected.has(node.id)} onClick={() => pick(node.id)}>
          <FileIcon width={16} height={16} />{label(node)}
        </button>
      </li>)}</ul> : <p className={styles.hint}>{t('builder.emptyOutline')}</p>}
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

export function Inspector({ node, label, locale, properties, definition, save, t }: {
  readonly node: Node | undefined
  readonly label: string
  readonly locale: string
  readonly properties: readonly BuilderProperty[] | undefined
  readonly definition: NodeDefinition | undefined
  readonly save: (ops: readonly Op[], label: string) => void
  readonly t: Translate
}) {
  if (!node) return <div className={styles.inspectorEmpty}>
    <span className={styles.fieldIcon}><FileIcon width={19} height={19} /></span>
    <p>{t('builder.selectField')}</p>
  </div>
  const span = node.layout.span
  const widths = [...new Set([...sizes, span])].sort((a, b) => a - b)
  const general = <div className="grid min-w-0 gap-5">
    <LabelEditor key={node.id} node={node} label={label} locale={locale} save={save} t={t} />
    <div className={styles.inspectorSection}>
      <h3>{t('builder.layout')}</h3>
      <Field label={t('builder.width')}>{control => <Select value={String(span)} triggerProps={control}
        options={widths.map(value => ({ value: String(value), label: t('builder.columns', { count: value }) }))}
        onValueChange={value => {
          const next = widths.find(item => String(item) === value)
          if (next) save([{ kind: 'node.set', nodeId: node.id, path: ['layout', 'span'], value: next }], t('builder.width'))
        }} />}</Field>
      {node.kind === 'field' && <Field label={t('builder.required')}>
        {control => <Switch {...control} checked={node.logic?.required === true} disabled={typeof node.logic?.required === 'string'}
          onCheckedChange={value => save([{ kind: 'node.set', nodeId: node.id, path: ['logic', 'required'], value }], t('builder.required'))} />}
      </Field>}
    </div>
  </div>
  return properties?.length && definition ? <Tabs.Root key={node.id} defaultValue="general">
    <Tabs.List aria-label={t('builder.inspector')} className={styles.toolTabs}>
      <Tabs.Trigger value="general">{t('builder.general')}</Tabs.Trigger>
      <Tabs.Trigger value="options">{t('builder.fieldOptions')}</Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value="general" className={styles.toolPanel}>{general}</Tabs.Content>
    <Tabs.Content value="options" className={styles.toolPanel}>
      <FieldOptions node={node} properties={properties} definition={definition} save={save} t={t} />
    </Tabs.Content>
  </Tabs.Root> : general
}

function LabelEditor({ node, label, locale, save, t }: {
  readonly node: Node
  readonly label: string
  readonly locale: string
  readonly save: (ops: readonly Op[], label: string) => void
  readonly t: Translate
}) {
  const [draftLabel, setLabel] = useState<string | null>(null)
  const [draftPlaceholder, setPlaceholder] = useState<string | null>(null)
  const placeholder = node.kind === 'field' ? node.placeholder?.[locale] ?? '' : ''
  const name = (draftLabel ?? label).trim()
  const hint = (draftPlaceholder ?? placeholder).trim()
  const dirty = name !== label || hint !== placeholder
  return <form className="grid gap-3" onSubmit={event => {
    event.preventDefault()
    if (!name || !dirty) return
    const ops: Op[] = []
    if (name !== label) ops.push({ kind: 'node.set', nodeId: node.id, path: ['label', locale], value: name })
    if (hint !== placeholder) ops.push({ kind: 'node.set', nodeId: node.id, path: ['placeholder', locale], value: hint })
    save(ops, t('builder.applyName'))
    setLabel(null)
    setPlaceholder(null)
  }}>
    <Field label={t('builder.fieldName')} required>{control => <Input {...control} value={draftLabel ?? label} maxLength={200}
      onChange={event => setLabel(event.currentTarget.value)} />}</Field>
    {node.kind === 'field' && <Field label={t('builder.placeholder')}>{control => <Input {...control}
      value={draftPlaceholder ?? placeholder} maxLength={200} onChange={event => setPlaceholder(event.currentTarget.value)} />}</Field>}
    <Button className="justify-self-start" type="submit" variant="secondary" disabled={!name || !dirty}>{t('builder.applyName')}</Button>
  </form>
}
