import { DragProvider, SortableContext, useSortable } from '@oxog/dragkit/react'
import { resolveText } from '@wrongform/plugin-sdk/client'
import type { PdfLayoutEditorProps } from '@wrongform/plugin-sdk/client'
import { Button, Field, GripIcon, IconButton, Input, Select, Tabs, Textarea } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { designedTemplateSchema } from '../model.js'
import type { DesignedBlock, DesignedTemplate } from '../model.js'
import { groupAt, moveBlock, replaceGroup } from './block-groups.js'
import type { GroupStep } from './block-groups.js'
import { blockLabels, layoutRepeatSources, newBlock, standardBlocks } from './palette.js'
import type { BlockType } from './palette.js'
import { printableFields } from './starter.js'

const regions = ['body', 'header', 'footer', 'firstPageHeader'] as const
type Region = (typeof regions)[number]

const copies = {
  en: {
    paper: 'Paper', format: 'Size', orientation: 'Orientation', portrait: 'Portrait', landscape: 'Landscape',
    top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left', margins: 'Margins (mm)',
    body: 'Body', header: 'Header', footer: 'Footer', firstPageHeader: 'First page', blocks: 'Blocks', add: 'Add block', type: 'Block type',
    content: 'Content', up: 'Move up', down: 'Move down', remove: 'Remove', empty: 'Add a block to this section.',
    repeat: 'Use repeating header', invalid: 'This template could not be opened.', fieldLabel: 'Form field',
    drag: 'Reorder', enter: 'Edit child blocks', column: 'Column', inspect: 'Block settings', condition: 'Condition', source: 'Repeat source', limit: 'The template has reached its block or nesting limit.',
  },
  tr: {
    paper: 'Kâğıt', format: 'Boyut', orientation: 'Yön', portrait: 'Dikey', landscape: 'Yatay',
    top: 'Üst', right: 'Sağ', bottom: 'Alt', left: 'Sol', margins: 'Kenar boşlukları (mm)',
    body: 'Gövde', header: 'Üstbilgi', footer: 'Altbilgi', firstPageHeader: 'İlk sayfa', blocks: 'Bloklar', add: 'Blok ekle', type: 'Blok türü',
    content: 'İçerik', up: 'Yukarı taşı', down: 'Aşağı taşı', remove: 'Kaldır', empty: 'Bu bölüme bir blok ekleyin.',
    repeat: 'Tekrarlanan üstbilgiyi kullan', invalid: 'Bu şablon açılamadı.', fieldLabel: 'Form alanı',
    drag: 'Sırala', enter: 'Alt blokları düzenle', column: 'Sütun', inspect: 'Blok ayarları', condition: 'Koşul', source: 'Tekrar kaynağı', limit: 'Şablon blok veya iç içe grup sınırına ulaştı.',
  },
} as const

function isBlockType(value: string): value is BlockType {
  return standardBlocks.some(type => type === value)
}

function BlockRow({ id, label, detail, selected, drag, choose }: {
  readonly id: string; readonly label: string; readonly detail: string; readonly selected: boolean
  readonly drag: string; readonly choose: () => void
}) {
  const { setNodeRef, isDragging, isOver, listeners } = useSortable({ id, handle: '[data-pdf-drag]' })
  return <li ref={setNodeRef} className="flex items-center gap-1 rounded-xl border border-transparent bg-(--wf-color-background) px-1
    data-[selected=true]:border-indigo-300 data-[selected=true]:bg-indigo-50 dark:data-[selected=true]:bg-indigo-950
    data-[over=true]:border-indigo-500 data-[dragging=true]:opacity-60"
    data-selected={selected} data-dragging={isDragging} data-over={isOver && !isDragging}>
    <IconButton label={drag} {...listeners} data-pdf-drag={id} className="shrink-0 touch-none"><GripIcon width={16} height={16} /></IconButton>
    <button type="button" className="grid min-w-0 flex-1 gap-0.5 rounded-lg px-2 py-2 text-start"
      aria-pressed={selected} onClick={choose}>
      <span className="truncate text-sm font-semibold">{label}</span>
      {detail && <span className="truncate text-xs text-(--wf-color-muted)">{detail}</span>}
    </button>
  </li>
}

export function PdfLayoutEditor(props: PdfLayoutEditorProps) {
  const copy = props.locale.startsWith('tr') ? copies.tr : copies.en
  const parsed = designedTemplateSchema.safeParse(props.definition)
  return parsed.success ? <EditableLayout {...props} template={parsed.data} copy={copy} />
    : <p role="alert" className="text-sm">{copy.invalid}</p>
}

function EditableLayout({ schema, locale, template, copy, onChange }:
  PdfLayoutEditorProps & { readonly template: DesignedTemplate; readonly copy: (typeof copies)[keyof typeof copies] }) {
  const [region, setRegion] = useState<Region>('body')
  const [path, setPath] = useState<readonly GroupStep[]>([])
  const [selected, select] = useState(0)
  const [limit, setLimit] = useState(false)
  const [blockType, setBlockType] = useState<BlockType>('heading')
  const identities = useRef(new WeakMap<DesignedBlock, string>())
  const language = schema.settings.locales.includes(locale) ? locale : schema.settings.defaultLocale
  const names = locale.startsWith('tr') ? blockLabels.tr : blockLabels.en
  const fields = printableFields(schema).map(node => ({
    value: node.key,
    label: node.label ? resolveText(node.label, language, schema.settings.defaultLocale) || node.key : node.key,
  }))
  const repeats = layoutRepeatSources(schema, language).map(({ key, label }) => ({ value: key, label }))
  const root = template[region] ?? []
  const current = groupAt(root, path)
  const currentPath = current ? path : []
  const blocks = current ?? root
  const active = blocks[selected]
  const ids = blocks.map(block => {
    const known = identities.current.get(block)
    if (known) return known
    const id = crypto.randomUUID()
    identities.current.set(block, id)
    return id
  })
  const preset = newBlock(blockType, schema, language, names[blockType])

  function navigate(next: readonly GroupStep[]) {
    setPath(next)
    select(0)
  }
  function setBlocks(next: readonly DesignedBlock[]) {
    const candidate = { ...template, [region]: replaceGroup(root, currentPath, next) }
    const accepted = designedTemplateSchema.safeParse(candidate).success
    setLimit(!accepted)
    if (accepted) onChange(candidate)
    return accepted
  }
  function changeBlock(block: DesignedBlock) {
    if (active) {
      const known = identities.current.get(active)
      if (known) identities.current.set(block, known)
    }
    setBlocks(blocks.map((existing, position) => position === selected ? block : existing))
  }
  function move(from: number, to: number) {
    const reordered = moveBlock(blocks, from, to)
    if (reordered === blocks) return
    if (setBlocks(reordered)) select(to)
  }
  function describe(block: DesignedBlock) {
    if (block.type === 'text' || block.type === 'heading') return resolveText(block.content, language, schema.settings.defaultLocale)
    if (block.type === 'field') return fields.find(field => field.value === block.key)?.label ?? block.key
    if (block.type === 'fieldsGrid') return block.keys.map(key => fields.find(field => field.value === key)?.label ?? key).join(' · ')
    if (block.type === 'repeat' || block.type === 'table') return repeats.find(source => source.value === block.source.repeatKey)?.label ?? block.source.repeatKey
    if (block.type === 'conditional') return block.when
    return ''
  }

  return <div className="grid gap-6">
    <section className="grid gap-4 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5">
      <h2 className="text-base font-semibold">{copy.paper}</h2>
      <div className="grid grid-cols-2 gap-3">
        <Field label={copy.format}>{props => <Select value={template.paper} triggerProps={props}
          options={['A4', 'A5', 'Letter', 'Legal'].map(value => ({ value, label: value }))}
          onValueChange={paper => onChange({ ...template, paper })} />}</Field>
        <Field label={copy.orientation}>{props => <Select value={template.orientation} triggerProps={props}
          options={[{ value: 'portrait', label: copy.portrait }, { value: 'landscape', label: copy.landscape }]}
          onValueChange={orientation => onChange({ ...template, orientation })} />}</Field>
      </div>
      <fieldset className="grid grid-cols-2 gap-3 border-0 p-0 sm:grid-cols-4">
        <legend className="mb-2 text-sm font-medium">{copy.margins}</legend>
        {(['top', 'right', 'bottom', 'left'] as const).map(side => <Field label={copy[side]} key={side}>{props =>
          <Input {...props} type="number" min={0} max={90} value={template.marginsMm[side]} onChange={event => {
            const value = event.currentTarget.valueAsNumber
            if (Number.isFinite(value) && value >= 0 && value <= 90) onChange({ ...template, marginsMm: { ...template.marginsMm, [side]: value } })
          }} />}</Field>)}
      </fieldset>
    </section>
    <section className="grid gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5">
      <h2 className="text-base font-semibold">{copy.blocks}</h2>
      <Tabs.Root value={region} onValueChange={value => {
        const selected = regions.find(item => item === value)
        if (selected) { setRegion(selected); navigate([]) }
      }}>
        <Tabs.List aria-label={copy.blocks} className="flex flex-wrap">{regions.map(value =>
          <Tabs.Trigger value={value} key={value}>{copy[value]}</Tabs.Trigger>)}</Tabs.List>
        <Tabs.Content value={region} className="grid gap-3 pt-3">
          {currentPath.length > 0 && <nav aria-label={copy.blocks} className="flex flex-wrap items-center gap-1">
            <Button variant="ghost" onClick={() => navigate([])}>{copy[region]}</Button>
            {currentPath.map((step, index) => <Button variant="ghost" key={index} onClick={() => navigate(currentPath.slice(0, index + 1))}>
              {step.column === undefined ? copy.enter : `${copy.column} ${step.column + 1}`}
            </Button>)}
          </nav>}
          {region === 'firstPageHeader' && template.firstPageHeader && currentPath.length === 0 &&
            <Button variant="secondary" className="justify-self-start" onClick={() => {
              const repeating = { ...template }
              delete repeating.firstPageHeader
              onChange(repeating)
            }}>{copy.repeat}</Button>}
          {blocks.length === 0 ? <p className="rounded-xl border border-dashed border-(--wf-color-border) p-4 text-sm text-(--wf-color-muted)">{copy.empty}</p>
            : <DragProvider animation={false} autoScroll onDragEnd={({ draggable, droppable, dropped }) => {
              if (dropped && droppable) move(ids.indexOf(draggable.id), ids.indexOf(droppable.id))
            }}>
              <SortableContext id="pdf-layout-blocks" items={ids} strategy="vertical">
                <ul className="m-0 grid list-none gap-1.5 p-0">
                  {blocks.map((block, index) => {
                    const id = ids[index]
                    if (!id) return null
                    const label = isBlockType(block.type) ? names[block.type] : block.type
                    return <BlockRow key={id} id={id} label={label} detail={describe(block)} selected={selected === index}
                      drag={copy.drag + ' ' + label} choose={() => select(index)} />
                  })}
                </ul>
              </SortableContext>
            </DragProvider>}
          <div className="flex flex-wrap items-end gap-3">
            <Field label={copy.type}>{props => <Select value={blockType} triggerProps={props}
              options={standardBlocks.map(value => ({
                value, label: names[value], disabled: ((value === 'field' || value === 'fieldsGrid') && !fields.length)
                  || ((value === 'repeat' || value === 'table') && !repeats.length),
              }))} onValueChange={value => { if (isBlockType(value)) setBlockType(value) }} />}</Field>
            <Button type="button" variant="secondary" disabled={!preset || blocks.length >= 100} onClick={() => {
              if (preset && setBlocks([...blocks, preset])) select(blocks.length)
            }}>{copy.add}</Button>
          </div>
          {limit && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{copy.limit}</p>}
          {active && <div className="grid gap-3 border-t border-(--wf-color-border)/50 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-sm font-semibold">{copy.inspect}</h3>
              <div className="flex gap-1">
                <Button variant="secondary" aria-label={copy.up} disabled={selected === 0} onClick={() => move(selected, selected - 1)}>↑</Button>
                <Button variant="secondary" aria-label={copy.down} disabled={selected + 1 === blocks.length} onClick={() => move(selected, selected + 1)}>↓</Button>
                <Button variant="secondary" onClick={() => {
                  setBlocks(blocks.filter((_, position) => position !== selected))
                  select(Math.max(0, Math.min(selected, blocks.length - 2)))
                }}>{copy.remove}</Button>
              </div>
            </div>
            {(active.type === 'text' || active.type === 'heading') && <Field label={copy.content}>{props => <Textarea {...props}
              rows={active.type === 'heading' ? 1 : 3} value={resolveText(active.content, language, schema.settings.defaultLocale)}
              onChange={event => changeBlock({ ...active, content: { ...active.content, [language]: event.currentTarget.value } })} />}</Field>}
            {active.type === 'field' && <Field label={copy.fieldLabel}>{props => <Select value={active.key} triggerProps={props} options={fields}
              onValueChange={key => changeBlock({ ...active, key })} />}</Field>}
            {active.type === 'conditional' && <Field label={copy.condition}>{props => <Input {...props} type="text" value={active.when}
              onChange={event => { if (event.currentTarget.value.trim()) changeBlock({ ...active, when: event.currentTarget.value }) }} />}</Field>}
            {(active.type === 'repeat' || active.type === 'table') && <Field label={copy.source}>{props => <Select value={active.source.repeatKey}
              triggerProps={props} options={repeats} onValueChange={repeatKey => changeBlock({ ...active, source: { repeatKey } })} />}</Field>}
            {(active.type === 'conditional' || active.type === 'repeat') && <Button variant="secondary" className="justify-self-start"
              onClick={() => navigate([...currentPath, { index: selected }])}>{copy.enter}</Button>}
            {active.type === 'columns' && <div className="flex flex-wrap gap-2">
              {active.columns.map((_, column) => <Button variant="secondary" key={column}
                onClick={() => navigate([...currentPath, { index: selected, column }])}>{copy.column} {column + 1}</Button>)}
            </div>}
          </div>}
        </Tabs.Content>
      </Tabs.Root>
    </section>
  </div>
}
