import { resolveText } from '@wrongform/plugin-sdk/client'
import type { PdfLayoutEditorProps } from '@wrongform/plugin-sdk/client'
import { Button, Field, Input, Select, Tabs, Textarea } from '@wrongform/ui'
import { useState } from 'react'
import { designedTemplateSchema } from '../model.js'
import type { DesignedBlock, DesignedTemplate } from '../model.js'
import { printableFields } from './starter.js'

const regions = ['body', 'header', 'footer', 'firstPageHeader'] as const
type Region = (typeof regions)[number]
type BasicBlock = 'heading' | 'text' | 'field' | 'divider'

const copies = {
  en: {
    paper: 'Paper', format: 'Size', orientation: 'Orientation', portrait: 'Portrait', landscape: 'Landscape',
    top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left', margins: 'Margins (mm)',
    body: 'Body', header: 'Header', footer: 'Footer', firstPageHeader: 'First page', blocks: 'Blocks', add: 'Add block', type: 'Block type',
    heading: 'Heading', text: 'Text', field: 'Field', divider: 'Divider', content: 'Content', up: 'Move up', down: 'Move down',
    remove: 'Remove', empty: 'Add a block to this section.', repeat: 'Use repeating header', invalid: 'This template could not be opened.',
    fieldLabel: 'Form field', fieldGrid: 'Field grid',
  },
  tr: {
    paper: 'Kâğıt', format: 'Boyut', orientation: 'Yön', portrait: 'Dikey', landscape: 'Yatay',
    top: 'Üst', right: 'Sağ', bottom: 'Alt', left: 'Sol', margins: 'Kenar boşlukları (mm)',
    body: 'Gövde', header: 'Üstbilgi', footer: 'Altbilgi', firstPageHeader: 'İlk sayfa', blocks: 'Bloklar', add: 'Blok ekle', type: 'Blok türü',
    heading: 'Başlık', text: 'Metin', field: 'Alan', divider: 'Ayırıcı', content: 'İçerik', up: 'Yukarı taşı', down: 'Aşağı taşı',
    remove: 'Kaldır', empty: 'Bu bölüme bir blok ekleyin.', repeat: 'Tekrarlanan üstbilgiyi kullan', invalid: 'Bu şablon açılamadı.',
    fieldLabel: 'Form alanı', fieldGrid: 'Alan ızgarası',
  },
} as const

function isBasicBlock(value: string): value is BasicBlock {
  return value === 'heading' || value === 'text' || value === 'field' || value === 'divider'
}

function blockName(block: DesignedBlock, copy: (typeof copies)[keyof typeof copies]) {
  if (isBasicBlock(block.type)) return copy[block.type]
  if (block.type === 'fieldsGrid') return copy.fieldGrid
  return block.type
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
  const [blockType, setBlockType] = useState<BasicBlock>('heading')
  const language = schema.settings.locales.includes(locale) ? locale : schema.settings.defaultLocale
  const fields = printableFields(schema).map(node => ({
    value: node.key,
    label: node.label ? resolveText(node.label, language, schema.settings.defaultLocale) || node.key : node.key,
  }))
  const blocks = template[region] ?? []
  function setBlocks(next: readonly DesignedBlock[]) {
    onChange({ ...template, [region]: next })
  }
  function changeBlock(index: number, block: DesignedBlock) {
    setBlocks(blocks.map((existing, position) => position === index ? block : existing))
  }
  function move(index: number, delta: number) {
    const current = blocks[index]
    const before = blocks[index + delta]
    if (!current || !before) return
    const next = [...blocks]
    next[index] = before
    next[index + delta] = current
    setBlocks(next)
  }
  function add() {
    if (blocks.length >= 100) return
    switch (blockType) {
      case 'heading':
        setBlocks([...blocks, { type: 'heading', level: 2, content: { [language]: copy.heading } }])
        break
      case 'text':
        setBlocks([...blocks, { type: 'text', content: { [language]: copy.text } }])
        break
      case 'field': {
        const first = fields[0]
        if (first) setBlocks([...blocks, { type: 'field', key: first.value, display: 'labelValue' }])
        break
      }
      case 'divider':
        setBlocks([...blocks, { type: 'divider' }])
        break
    }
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
        if (selected) setRegion(selected)
      }}>
        <Tabs.List aria-label={copy.blocks} className="flex flex-wrap">{regions.map(value =>
          <Tabs.Trigger value={value} key={value}>{copy[value]}</Tabs.Trigger>)}</Tabs.List>
        <Tabs.Content value={region} className="grid gap-3 pt-3">
          {region === 'firstPageHeader' && template.firstPageHeader && <Button variant="secondary" className="justify-self-start" onClick={() => {
            const repeating = { ...template }
            delete repeating.firstPageHeader
            onChange(repeating)
          }}>{copy.repeat}</Button>}
          {blocks.length === 0 && <p className="rounded-xl border border-dashed border-(--wf-color-border) p-4 text-sm text-(--wf-color-muted)">{copy.empty}</p>}
          {blocks.map((block, index) => <div key={index} className="grid gap-2 rounded-xl border border-(--wf-color-border) p-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <strong className="text-sm">{blockName(block, copy)}</strong>
              <div className="flex gap-1">
                <Button variant="secondary" aria-label={copy.up} disabled={index === 0} onClick={() => move(index, -1)}>↑</Button>
                <Button variant="secondary" aria-label={copy.down} disabled={index + 1 === blocks.length} onClick={() => move(index, 1)}>↓</Button>
                <Button variant="secondary" onClick={() => setBlocks(blocks.filter((_, position) => position !== index))}>{copy.remove}</Button>
              </div>
            </div>
            {(block.type === 'text' || block.type === 'heading') && <Field label={copy.content}>{props => <Textarea {...props}
              rows={block.type === 'heading' ? 1 : 3} value={resolveText(block.content, language, schema.settings.defaultLocale)}
              onChange={event => changeBlock(index, { ...block, content: { ...block.content, [language]: event.currentTarget.value } })} />}</Field>}
            {block.type === 'field' && <Field label={copy.fieldLabel}>{props => <Select value={block.key} triggerProps={props} options={fields}
              onValueChange={key => changeBlock(index, { ...block, key })} />}</Field>}
            {block.type === 'fieldsGrid' && <p className="m-0 text-sm text-(--wf-color-muted)">{block.keys.map(key =>
              fields.find(field => field.value === key)?.label ?? key).join(' · ')}</p>}
          </div>)}
        </Tabs.Content>
      </Tabs.Root>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={copy.type}>{props => <Select value={blockType} triggerProps={props}
          options={(['heading', 'text', 'field', 'divider'] as const).map(value => ({ value, label: copy[value], disabled: value === 'field' && !fields.length }))}
          onValueChange={value => { if (isBasicBlock(value)) setBlockType(value) }} />}</Field>
        <Button type="button" variant="secondary" onClick={add} disabled={blocks.length >= 100}>{copy.add}</Button>
      </div>
    </section>
  </div>
}
