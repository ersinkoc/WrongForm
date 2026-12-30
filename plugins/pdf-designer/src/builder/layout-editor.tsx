import { DragProvider, SortableContext } from '@oxog/dragkit/react'
import { resolveText } from '@wrongform/plugin-sdk/client'
import type { PdfLayoutEditorProps, PdfLayoutElementEditor } from '@wrongform/plugin-sdk/client'
import { Button, Field, Input, Select, Tabs } from '@wrongform/ui'
import { useCallback, useMemo, useRef, useState } from 'react'
import { designedTemplateSchema } from '../model.js'
import type { DesignedBlock, DesignedTemplate } from '../model.js'
import { groupAt, moveBlock, repeatAt, replaceGroup } from './block-groups.js'
import type { GroupStep } from './block-groups.js'
import { blockLabels, layoutRepeatSources, newBlock, standardBlocks } from './palette.js'
import type { BlockType } from './palette.js'
import { printableFields } from './starter.js'
import { BlockInspector } from './block-inspector.js'
import { BlockRow } from './block-row.js'
import { ColumnBoard } from './column-board.js'
import { moveColumnBlock } from './column-moves.js'
import { settingsText } from './settings-controls.js'
import { Typography } from './typography.js'

const regions = ['body', 'header', 'footer', 'firstPageHeader'] as const
type Region = (typeof regions)[number]

const copies = {
  en: {
    paper: 'Paper', format: 'Size', orientation: 'Orientation', portrait: 'Portrait', landscape: 'Landscape',
    top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left', margins: 'Margins (mm)',
    body: 'Body', header: 'Header', footer: 'Footer', firstPageHeader: 'First page', blocks: 'Blocks', add: 'Add block', type: 'Block type',
    up: 'Move up', down: 'Move down', remove: 'Remove', empty: 'Add a block to this section.',
    repeat: 'Use repeating header', invalid: 'This template could not be opened.',
    drop: 'Drop block here', moveColumn: 'Move to column',
    drag: 'Reorder', enter: 'Edit child blocks', column: 'Column', inspect: 'Block settings', limit: 'The template has reached its block or nesting limit.',
  },
  tr: {
    paper: 'Kâğıt', format: 'Boyut', orientation: 'Yön', portrait: 'Dikey', landscape: 'Yatay',
    top: 'Üst', right: 'Sağ', bottom: 'Alt', left: 'Sol', margins: 'Kenar boşlukları (mm)',
    body: 'Gövde', header: 'Üstbilgi', footer: 'Altbilgi', firstPageHeader: 'İlk sayfa', blocks: 'Bloklar', add: 'Blok ekle', type: 'Blok türü',
    up: 'Yukarı taşı', down: 'Aşağı taşı', remove: 'Kaldır', empty: 'Bu bölüme bir blok ekleyin.',
    repeat: 'Tekrarlanan üstbilgiyi kullan', invalid: 'Bu şablon açılamadı.',
    drop: 'Bloğu buraya bırak', moveColumn: 'Sütuna taşı',
    drag: 'Sırala', enter: 'Alt blokları düzenle', column: 'Sütun', inspect: 'Blok ayarları', limit: 'Şablon blok veya iç içe grup sınırına ulaştı.',
  },
} as const

function isBlockType(value: string): value is BlockType {
  return standardBlocks.some(type => type === value)
}

export function PdfLayoutEditor(props: PdfLayoutEditorProps) {
  const copy = props.locale.startsWith('tr') ? copies.tr : copies.en
  const lastChange = useRef<DesignedTemplate | null>(null)
  const template = useMemo(() => {
    if (props.definition === lastChange.current) return lastChange.current
    const parsed = designedTemplateSchema.safeParse(props.definition)
    return parsed.success ? parsed.data : null
  }, [props.definition])
  const change = useCallback((next: DesignedTemplate) => {
    lastChange.current = next
    props.onChange(next)
  }, [props.onChange])
  return template ? <EditableLayout {...props} template={template} copy={copy} onChange={change} />
    : <p role="alert" className="text-sm">{copy.invalid}</p>
}

function EditableLayout({ schema, locale, template, copy, onChange, listImages, contentLocale, elements = [] }:
  Omit<PdfLayoutEditorProps, 'onChange'> & { readonly template: DesignedTemplate; readonly copy: (typeof copies)[keyof typeof copies]
    readonly onChange: (template: DesignedTemplate) => void }) {
  const [region, setRegion] = useState<Region>('body')
  const [path, setPath] = useState<readonly GroupStep[]>([])
  const [selected, select] = useState(0)
  const [limit, setLimit] = useState(false)
  const [blockType, setBlockType] = useState<BlockType | PdfLayoutElementEditor['name']>('heading')
  const identities = useRef(new WeakMap<DesignedBlock, string>())
  const requestedLocale = contentLocale ?? locale
  const language = schema.settings.locales.includes(requestedLocale) ? requestedLocale : schema.settings.defaultLocale
  const turkish = locale.startsWith('tr')
  const names = turkish ? blockLabels.tr : blockLabels.en
  const inspector = turkish ? settingsText.tr : settingsText.en
  const root = template[region] ?? []
  const current = groupAt(root, path)
  const currentPath = current ? path : []
  const blocks = current ?? root
  const active = blocks[selected]
  const sources = layoutRepeatSources(schema, language)
  const repeatKey = repeatAt(root, currentPath)
  const scopeFields = repeatKey ? sources.find(source => source.key === repeatKey)?.fields ?? [] : printableFields(schema)
  const fields = scopeFields.map(node => ({
    value: node.key, type: node.type,
    label: node.label ? resolveText(node.label, language, schema.settings.defaultLocale) || node.key : node.key,
  }))
  const repeats = sources.map(({ key, label }) => ({ value: key, label }))
  const outerPath = currentPath.slice(0, -1)
  const step = currentPath.at(-1)
  const column = step?.column
  const outerGroup = step && column !== undefined ? groupAt(root, outerPath) : undefined
  const parent = step && outerGroup?.[step.index]
  function identify(block: DesignedBlock) {
    const known = identities.current.get(block)
    if (known) return known
    const id = crypto.randomUUID()
    identities.current.set(block, id)
    return id
  }
  const ids = blocks.map(identify)
  const extension = elements.find(element => element.name === blockType)
  const preset: DesignedBlock | undefined = isBlockType(blockType)
    ? newBlock(blockType, schema, language, names[blockType], scopeFields)
    : extension && { type: extension.name, props: structuredClone(extension.defaultProps) }
  const activeElement = elements.find(element => element.name === active?.type)

  function elementLabel(element: PdfLayoutElementEditor) {
    return resolveText(element.label, language, schema.settings.defaultLocale) || element.name
  }

  function navigate(next: readonly GroupStep[], index = 0) {
    setPath(next)
    select(index)
  }
  function setBlocks(next: readonly DesignedBlock[], at = currentPath) {
    const candidate = { ...template, [region]: replaceGroup(root, at, next) }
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
  function name(block: DesignedBlock) {
    if (isBlockType(block.type)) return names[block.type]
    const element = elements.find(entry => entry.name === block.type)
    return element ? elementLabel(element) : block.type
  }
  function moveToColumn(destination: string) {
    if (!step || column === undefined || !outerGroup || !parent || parent.type !== 'columns') return
    const target = Number(destination)
    const group = parent.columns[target]
    if (!group || column === target) return
    const columns = moveColumnBlock(parent.columns, { column, index: selected }, { column: target, index: group.length })
    if (columns && setBlocks(outerGroup.map((block, index) => index === step.index ? { ...parent, columns } : block), outerPath)) {
      select(Math.max(0, Math.min(selected, blocks.length - 2)))
    }
  }
  function describe(block: DesignedBlock) {
    if (block.type === 'text' || block.type === 'heading') return resolveText(block.content, language, schema.settings.defaultLocale)
    if (block.type === 'field') return fields.find(field => field.value === block.key)?.label ?? block.key
    if (block.type === 'fieldsGrid') return block.keys.map(key => fields.find(field => field.value === key)?.label ?? key).join(' · ')
    if (block.type === 'repeat' || block.type === 'table') return repeats.find(source => source.value === block.source.repeatKey)?.label ?? block.source.repeatKey
    if (block.type === 'conditional') return block.when
    return ''
  }

  return <div className="grid gap-4">
    <details className="rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface)">
      <summary className="cursor-pointer rounded-2xl px-5 py-3.5 text-sm font-semibold
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--wf-color-primary)">
        <span className="ms-1 inline-flex flex-wrap items-baseline gap-2">
          {copy.paper}<span className="font-normal text-(--wf-color-muted)"> · {template.paper} · {copy[template.orientation]}</span>
        </span>
      </summary>
      <div className="grid gap-4 border-t border-(--wf-color-border) px-5 py-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={copy.format}>{props => <Select value={template.paper} triggerProps={props}
            options={['A4', 'A5', 'Letter', 'Legal'].map(value => ({ value, label: value }))}
            onValueChange={paper => {
              if (paper === 'A4' || paper === 'A5' || paper === 'Letter' || paper === 'Legal') onChange({ ...template, paper })
            }} />}</Field>
          <Field label={copy.orientation}>{props => <Select value={template.orientation} triggerProps={props}
            options={[{ value: 'portrait', label: copy.portrait }, { value: 'landscape', label: copy.landscape }]}
            onValueChange={orientation => {
              if (orientation === 'portrait' || orientation === 'landscape') onChange({ ...template, orientation })
            }} />}</Field>
        </div>
        <fieldset className="grid grid-cols-2 gap-3 border-0 p-0 sm:grid-cols-4">
          <legend className="mb-2 text-sm font-medium">{copy.margins}</legend>
          {(['top', 'right', 'bottom', 'left'] as const).map(side => <Field label={copy[side]} key={side}>{props =>
            <Input {...props} type="number" min={0} max={90} value={template.marginsMm[side]} onChange={event => {
              const value = event.currentTarget.valueAsNumber
              if (Number.isFinite(value) && value >= 0 && value <= 90) onChange({ ...template, marginsMm: { ...template.marginsMm, [side]: value } })
            }} />}</Field>)}
        </fieldset>
        <Typography styles={template.styles} copy={inspector} change={styles => onChange({ ...template, styles })} />
      </div>
    </details>
    <section className="grid gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5">
      <h2 className="text-base font-semibold">{copy.blocks}</h2>
      <Tabs.Root value={region} onValueChange={value => {
        const selected = regions.find(item => item === value)
        if (selected) { setRegion(selected); navigate([]) }
      }}>
        <Tabs.List aria-label={copy.blocks} className="flex flex-wrap">{regions.map(value =>
          <Tabs.Trigger value={value} key={value} className="px-2! sm:px-3!">{copy[value]}</Tabs.Trigger>)}</Tabs.List>
        <Tabs.Content value={region} className="grid gap-3 px-0! pb-0!">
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
                    const label = name(block)
                    return <BlockRow key={id} id={id} label={label} detail={describe(block)} selected={selected === index}
                      drag={copy.drag + ' ' + label} choose={() => select(index)} />
                  })}
                </ul>
              </SortableContext>
            </DragProvider>}
          <div className="flex flex-wrap items-end gap-3">
            <Field label={copy.type}>{props => <Select value={blockType} triggerProps={props}
              options={[...standardBlocks.map(value => ({
                value, label: names[value], disabled: ((value === 'field' || value === 'fieldsGrid') && !fields.length)
                  || ((value === 'repeat' || value === 'table') && !repeats.length),
              })), ...elements.map(element => ({ value: element.name, label: elementLabel(element) }))]}
              onValueChange={value => {
                if (isBlockType(value)) setBlockType(value)
                else {
                  const entry = elements.find(element => element.name === value)
                  if (entry) setBlockType(entry.name)
                }
              }} />}</Field>
            <Button type="button" variant="secondary" disabled={!preset || blocks.length >= 100} onClick={() => {
              if (preset && setBlocks([...blocks, preset])) select(blocks.length)
            }}>{copy.add}</Button>
          </div>
          {limit && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{copy.limit}</p>}
          {active && <div className="grid gap-3 border-t border-(--wf-color-border) pt-4">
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
            <BlockInspector key={ids[selected] + ':' + language} block={active} change={changeBlock} copy={inspector} styles={template.styles}
              fields={fields} repeats={repeats} inRepeat={repeatKey !== undefined} inBand={region !== 'body'} locale={language} defaultLocale={schema.settings.defaultLocale} listImages={listImages} element={activeElement} />
            {(active.type === 'conditional' || active.type === 'repeat') && <Button variant="secondary" className="justify-self-start"
              onClick={() => navigate([...currentPath, { index: selected }])}>{copy.enter}</Button>}
            {parent && parent.type === 'columns' && parent.columns.length > 1 && <Field label={copy.moveColumn}>{control => <Select
              triggerProps={control} value="" placeholder={inspector.select} onValueChange={moveToColumn}
              options={parent.columns.flatMap((group, index) => index === column ? [] : [{ value: String(index),
                label: `${copy.column} ${index + 1}`, disabled: group.length >= 100 }])} />}</Field>}
            {active.type === 'columns' && <ColumnBoard columns={active.columns} identify={identify} name={name} describe={describe} copy={copy}
              open={({ column, index }) => navigate([...currentPath, { index: selected, column }], index)}
              move={(from, to) => {
                const columns = moveColumnBlock(active.columns, from, to)
                if (columns) changeBlock({ ...active, columns })
              }} />}
          </div>}
        </Tabs.Content>
      </Tabs.Root>
    </section>
  </div>
}
