import { Button, Field, MultiSelect, Select, Switch } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import type { PdfLayoutEditorProps, PdfLayoutElementEditor } from '@wrongform/plugin-sdk/client'
import { useEffect, useState } from 'react'
import type { DesignedBlock, DesignedTemplate } from '../model.js'
import { AlignmentSetting, ColorSetting, ExpressionSetting, NumberSetting, TextSetting } from './settings-controls.js'
import type { SettingsText } from './settings-controls.js'
import { ElementInspector } from './element-inspector.js'
import { TableInspector } from './table-inspector.js'
import { VariableTextSetting } from './variable-text-setting.js'
import { printVariables } from './variables.js'
import { changeWidth, equalWidths } from './widths.js'

type StyledBlock = Extract<DesignedBlock, { type: 'text' | 'field' }>
type ImageBlock = Extract<DesignedBlock, { type: 'image' }>
type ColumnBlock = Extract<DesignedBlock, { type: 'columns' }>
const counts = [1, 2, 3] as const
const numbers = counts.map(value => ({ value: String(value), label: String(value) }))

interface InspectorProps {
  readonly block: DesignedBlock
  readonly change: (block: DesignedBlock) => void
  readonly fields: readonly (ChoiceOption & { readonly type: string })[]
  readonly repeats: readonly ChoiceOption[]
  readonly locale: string
  readonly defaultLocale: string
  readonly copy: SettingsText
  readonly styles: DesignedTemplate['styles']
  readonly inRepeat: boolean
  readonly inBand: boolean
  readonly element?: PdfLayoutElementEditor | undefined
  readonly listImages?: PdfLayoutEditorProps['listImages']
}

function available(options: readonly ChoiceOption[], selected: string) {
  return options.some(option => option.value === selected) ? options : [...options, { value: selected, label: selected, disabled: true }]
}

function TextStyle({ block, change, copy, styles }: Pick<InspectorProps, 'change' | 'copy' | 'styles'> & { readonly block: StyledBlock }) {
  const style = block.style ?? {}
  return <fieldset className="grid min-w-0 grid-cols-2 gap-3 rounded-xl border border-(--wf-color-control-border)/50 p-3">
    <legend className="px-1 text-sm font-medium">{copy.style}</legend>
    <Field label={copy.bold}>{props => <Switch {...props} checked={style.bold ?? false}
      onCheckedChange={bold => change({ ...block, style: { ...style, bold } })} />}</Field>
    <Field label={copy.italic}>{props => <Switch {...props} checked={style.italic ?? false}
      onCheckedChange={italic => change({ ...block, style: { ...style, italic } })} />}</Field>
    <NumberSetting label={copy.size} value={style.sizePt ?? styles.baseSizePt} min={6} max={72} step={0.1}
      change={sizePt => change({ ...block, style: { ...style, sizePt } })} />
    <ColorSetting label={copy.color} value={style.color ?? styles.textColor} change={color => change({ ...block, style: { ...style, color } })} />
    {block.style && <Button variant="ghost" className="col-span-2 justify-self-start" onClick={() => {
      const reset = { ...block }
      delete reset.style
      change(reset)
    }}>{copy.reset}</Button>}
  </fieldset>
}

function ImageInspector({ block, change, fields, listImages, copy }: Pick<InspectorProps, 'change' | 'fields' | 'listImages' | 'copy'> & {
  readonly block: ImageBlock
}) {
  const [images, setImages] = useState<readonly { id: string; label: string }[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(listImages ? 'loading' : 'ready')
  useEffect(() => {
    if (!listImages) return
    const controller = new AbortController()
    void listImages(controller.signal).then(result => {
      if (!controller.signal.aborted) { setImages(result); setState('ready') }
    }, () => { if (!controller.signal.aborted) setState('error') })
    return () => controller.abort()
  }, [listImages])
  const assetTypes = ['core-fields/file', 'core-fields/image', 'core-fields/signature', 'core-fields/drawing']
  const source = block.source
  const selected = 'fileId' in source ? 'file:' + source.fileId : 'fieldKey' in source ? 'field:' + source.fieldKey : 'logo'
  const options = [
    { value: 'logo', label: copy.logo },
    ...images.map(({ id, label }) => ({ value: 'file:' + id, label })),
    ...fields.filter(field => assetTypes.includes(field.type)).map(field => ({ value: 'field:' + field.value, label: field.label })),
  ]
  return <>
    <Field label={copy.imageSource} description={state === 'loading' ? copy.loadingImages : undefined}
      error={state === 'error' ? copy.imagesUnavailable : undefined}>{props => <Select value={selected} triggerProps={props}
      options={available(options, selected)} onValueChange={value => {
        if (value === 'logo') change({ ...block, source: { tenantLogo: true } })
        else if (value.startsWith('file:')) change({ ...block, source: { fileId: value.slice(5) } })
        else if (value.startsWith('field:')) change({ ...block, source: { fieldKey: value.slice(6) } })
      }} />}</Field>
    <div className="grid grid-cols-2 gap-3">
      <NumberSetting label={copy.widthMm} value={block.widthMm} min={0.1} max={500} step={0.1} change={widthMm => change({ ...block, widthMm })} />
      <AlignmentSetting copy={copy} value={block.align} change={align => change({ ...block, align })} />
    </div>
  </>
}

function ColumnInspector({ block, change, copy }: Pick<InspectorProps, 'change' | 'copy'> & { readonly block: ColumnBlock }) {
  function replace(columns: DesignedBlock[][]) { change({ ...block, columns, widthsPct: equalWidths(columns.length) }) }
  return <>
    {block.columns.length > 1 && <div className="grid grid-cols-2 gap-3">
      {block.widthsPct.map((width, index) => <NumberSetting key={index} label={`${copy.column} ${index + 1} · ${copy.widthPct}`}
        value={Number(width.toFixed(2))} min={0.01} max={99.99} step={0.01}
        change={value => change({ ...block, widthsPct: changeWidth(block.widthsPct, index, value) })} />)}
    </div>}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={block.columns.length >= 12} onClick={() => replace([...block.columns, []])}>{copy.addColumn}</Button>
      {block.columns.length > 1 && block.columns.at(-1)?.length === 0 && <Button variant="ghost"
        onClick={() => replace(block.columns.slice(0, -1))}>{copy.removeEmptyColumn}</Button>}
    </div>
  </>
}

export function BlockInspector(props: InspectorProps) {
  const { block, change, fields, repeats, locale, defaultLocale, copy } = props
  const language = { locale, defaultLocale }
  switch (block.type) {
    case 'heading': return <>
      <TextSetting label={copy.content} {...language} value={block.content} change={content => change({ ...block, content })} />
      <Field label={copy.level}>{control => <Select triggerProps={control} value={String(block.level)} options={numbers}
        onValueChange={value => { const level = counts.find(count => String(count) === value); if (level) change({ ...block, level }) }} />}</Field>
    </>
    case 'text': return <>
      <VariableTextSetting {...language} copy={copy} value={block.content} change={content => change({ ...block, content })}
        variables={printVariables(fields, props.inRepeat, props.inBand, copy)} />
      <AlignmentSetting copy={copy} value={block.align} justify change={align => change({ ...block, align })} />
      <TextStyle {...props} block={block} />
    </>
    case 'field': return <>
      <Field label={copy.field}>{control => <Select value={block.key} triggerProps={control} options={available(fields, block.key)}
        onValueChange={key => change({ ...block, key })} />}</Field>
      <Field label={copy.display}>{control => <Select value={block.display} triggerProps={control}
        options={[{ value: 'labelValue', label: copy.withLabel }, { value: 'value', label: copy.value }]}
        onValueChange={display => { if (display === 'labelValue' || display === 'value') change({ ...block, display }) }} />}</Field>
      <TextStyle {...props} block={block} />
    </>
    case 'fieldsGrid': return <>
      <Field label={copy.fields}>{control => <MultiSelect value={block.keys} options={fields.map(field => ({ ...field,
        disabled: block.keys.length === 1 && block.keys[0] === field.value,
      })).concat(block.keys.filter(key => !fields.some(field => field.value === key))
        .map(value => ({ value, label: value, type: '', disabled: block.keys.length === 1 })))}
        triggerProps={control} locale={locale} placeholder={copy.select} onValueChange={keys => { if (keys.length && keys.length <= 100) change({ ...block, keys }) }} />}</Field>
      <Field label={copy.columns}>{control => <Select triggerProps={control} value={String(block.columns)} options={numbers}
        onValueChange={value => { const columns = counts.find(count => String(count) === value); if (columns) change({ ...block, columns }) }} />}</Field>
    </>
    case 'image': return <ImageInspector {...props} block={block} />
    case 'table': return <TableInspector {...props} block={block} />
    case 'columns': return <ColumnInspector {...props} block={block} />
    case 'conditional': return <ExpressionSetting label={copy.condition} value={block.when} invalid={copy.invalid} change={when => change({ ...block, when })} />
    case 'repeat': return <Field label={copy.repeat}>{control => <Select triggerProps={control} value={block.source.repeatKey}
      options={available(repeats, block.source.repeatKey)} onValueChange={repeatKey => change({ ...block, source: { repeatKey } })} />}</Field>
    case 'signatureBox': return <>
      <TextSetting label={copy.label} {...language} value={block.label} change={label => change({ ...block, label })} />
      <NumberSetting label={copy.widthMm} value={block.widthMm} min={0.1} max={500} step={0.1} change={widthMm => change({ ...block, widthMm })} />
      <Field label={copy.signature}>{control => <Select triggerProps={control} value={block.fieldKey ?? '@none'}
        options={available([{ value: '@none', label: copy.hide }, ...fields.filter(field => field.type === 'core-fields/signature')], block.fieldKey ?? '@none')}
        onValueChange={value => {
          const next = { ...block }
          if (value === '@none') delete next.fieldKey
          else next.fieldKey = value
          change(next)
        }} />}</Field>
    </>
    case 'qr': return <>
      <Field label={copy.content}>{control => <Select triggerProps={control} value={block.content === 'verify' ? 'verify' : 'expression'}
        options={[{ value: 'verify', label: copy.verification }, { value: 'expression', label: copy.expression }]}
        onValueChange={value => change({ ...block, content: value === 'verify' ? 'verify' : '$form.title' })} />}</Field>
      {block.content !== 'verify' && <ExpressionSetting label={copy.expression} value={block.content} invalid={copy.invalid}
        change={content => change({ ...block, content })} />}
      <NumberSetting label={copy.widthMm} value={block.sizeMm} min={0.1} max={500} step={0.1} change={sizeMm => change({ ...block, sizeMm })} />
    </>
    case 'spacer': return <NumberSetting label={copy.height} value={block.heightMm} min={0.1} max={500} step={0.1}
      change={heightMm => change({ ...block, heightMm })} />
    default: return 'props' in block ? <ElementInspector element={props.element} properties={block.props} locale={locale}
      copy={copy} change={properties => change({ ...block, props: properties })} /> : null
  }
}
