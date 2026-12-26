import { previewScenarios } from '@wrongform/builder-core'
import type { FormPath, FormSchema, NodeId, Op, PreviewScenario } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Field, Input, Select, Switch, Textarea } from '@wrongform/ui'
import { useMemo, useState } from 'react'
import { languageName } from '../language-name.js'
import { printPaperStyle, RasterPrintPreview } from './raster-preview.js'
import type { DraftPrintConnection } from './raster-preview.js'
import { PrintTemplate } from './print-template.js'
import type { LoadPrintTemplates } from './print-template.js'
import { PrintItemFlags } from './print-item-flags.js'

const dimensions = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6] } as const
const papers = Object.keys(dimensions).map(paper => ({ value: paper, label: paper }))
const margins = [
  ['top', 'builder.printMarginTop'], ['right', 'builder.printMarginRight'],
  ['bottom', 'builder.printMarginBottom'], ['left', 'builder.printMarginLeft'],
] as const
const toggles = [
  ['showEmpty', 'builder.printShowEmpty'], ['showAllOptions', 'builder.printShowAllOptions'], ['showQr', 'builder.printShowQr'],
] as const
const bands = [['header', 'builder.printHeader'], ['footer', 'builder.printFooter']] as const

type Margin = (typeof margins)[number][0]
type Band = (typeof bands)[number][0]

function marginValue(source: string | undefined) {
  if (source === undefined || source.trim() === '') return
  const value = Number(source)
  if (Number.isFinite(value) && value >= 0 && value <= 500) return value
}

export function PrintLayout({ title, schema, interfaceLocale, canEdit, save, preview, loadTemplates, designerHref, locate, t }: {
  readonly title: string
  readonly schema: FormSchema
  readonly interfaceLocale: string
  readonly canEdit: boolean
  readonly save: (ops: readonly Op[], label: string) => void
  readonly preview?: DraftPrintConnection
  readonly loadTemplates?: LoadPrintTemplates
  readonly designerHref?: string
  readonly locate?: (id: NodeId) => void
  readonly t: FormViewProps['t']
}) {
  const { print, settings, submit: { confirmation } } = schema
  const [pickedLanguage, setLanguage] = useState(settings.defaultLocale)
  const [marginText, setMarginText] = useState<Partial<Record<Margin, string | undefined>>>({})
  const [bandText, setBandText] = useState<Partial<Record<Band, string | undefined>>>({})
  const scenarioScope = preview?.scenarioScope
  const scenarios = useMemo<readonly PreviewScenario[]>(() => {
    if (!scenarioScope) return []
    try { return previewScenarios(window.localStorage, scenarioScope, schema) } catch { return [] }
  }, [scenarioScope, schema])
  const [scenarioName, setScenario] = useState('')
  const scenario = scenarios.find(value => 'scenario:' + value.name === scenarioName)
  const editing = Object.values(marginText).some(value => value !== undefined) || Object.values(bandText).some(value => value !== undefined)
  const language = settings.locales.includes(pickedLanguage) ? pickedLanguage : settings.defaultLocale
  const [short, long] = dimensions[print.paper]
  const [width, height] = print.orientation === 'landscape' ? [long, short] : [short, long]
  const previewMargin = (side: Margin) => marginValue(marginText[side]) ?? print.marginsMm[side]
  const previewBand = (band: Band) => bandText[band] ?? print[band]?.[language] ?? print[band]?.[settings.defaultLocale]
    ?? (band === 'header' && !print.header ? title : '')
  const inset = [
    Math.min(95, previewMargin('top') / height * 100), Math.min(95, previewMargin('right') / width * 100),
    Math.min(95, previewMargin('bottom') / height * 100), Math.min(95, previewMargin('left') / width * 100),
  ].map(value => value + '%').join(' ')
  const format = new Intl.NumberFormat(interfaceLocale, { maximumFractionDigits: 1 })
  function commit(path: FormPath, value: string | number | boolean) {
    if (canEdit) save([{ kind: 'form.set', path, value }], t('builder.applyPrintSettings'))
  }

  const sheet = <article className="relative mx-auto overflow-hidden rounded-sm border border-slate-300 bg-white text-slate-900 shadow-sm"
    style={printPaperStyle(width, height)} data-print-top={previewMargin('top')}>
    <div className="absolute min-h-0 min-w-0 border border-dashed border-slate-300" style={{ inset }}>
      {previewBand('header') && <p dir="auto" className="absolute inset-x-1 top-1 m-0 truncate text-xs text-slate-600">{previewBand('header')}</p>}
      {previewBand('footer') && <p dir="auto" className="absolute inset-x-1 bottom-1 m-0 truncate text-xs text-slate-600">{previewBand('footer')}</p>}
      {print.showQr && <div className="absolute right-1 bottom-6 grid size-12 place-items-center rounded border border-dashed border-slate-400 px-1 text-center text-[10px] text-slate-600">
        {t('builder.printQrArea')}
      </div>}
    </div>
  </article>

  return <div className="grid w-full min-w-0 content-start items-start gap-5 p-3 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,23rem)]">
    <section aria-label={t('builder.printLayoutGuide')}
      className="grid min-w-0 gap-4 rounded-2xl border border-(--wf-color-control-border)/25 bg-(--wf-color-background) px-4 py-4 sm:px-7">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-base font-semibold">{t('builder.printLayoutGuide')}</h2>
        <span className="font-mono text-xs text-(--wf-color-muted)">{print.paper} · {format.format(width)} × {format.format(height)} mm</span>
      </header>
      {preview ? <RasterPrintPreview connection={{ ...preview, pending: preview.pending || editing }}
        language={language} {...(scenario && { scenario })} fallback={sheet} t={t} /> : sheet}
    </section>
    <aside aria-label={t('builder.printSettings')}
      className="grid min-w-0 gap-6 rounded-2xl border border-(--wf-color-control-border)/25 bg-(--wf-color-surface) p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold">{t('builder.printSettings')}</h2>
        {designerHref && <a className="text-sm font-semibold text-(--wf-color-accent) underline-offset-4 hover:underline"
          href={designerHref}>{t('builder.openPrintDesigner')}</a>}
      </header>
      {loadTemplates && <PrintTemplate value={print.defaultTemplateId} disabled={!canEdit} load={loadTemplates} t={t}
        change={id => {
          if (id) commit(['print', 'defaultTemplateId'], id)
          else if (canEdit) save([{ kind: 'form.unset', path: ['print', 'defaultTemplateId'] }], t('builder.applyPrintSettings'))
        }} />}
      {confirmation.kind === 'message' && <Field label={t('builder.printReceiptDownload')} className="!flex items-center justify-between gap-2">
        {control => <Switch {...control} checked={confirmation.showPdfDownload} disabled={!canEdit}
          onCheckedChange={value => commit(['submit', 'confirmation', 'showPdfDownload'], value)} />}
      </Field>}
      {!print.defaultTemplateId && <Field label={t('builder.printAutomaticFormat')}>{control => <Select triggerProps={control} disabled={!canEdit}
        value={print.pdfa === undefined ? 'organization' : print.pdfa ? 'archive' : 'standard'}
        options={[
          { value: 'organization', label: t('builder.printOrganizationFormat') },
          { value: 'archive', label: 'PDF/A-2b' },
          { value: 'standard', label: t('builder.printStandardPdf') },
        ]} onValueChange={value => {
          if (value === 'organization' && canEdit) save([{ kind: 'form.unset', path: ['print', 'pdfa'] }], t('builder.applyPrintSettings'))
          else if (value === 'archive' || value === 'standard') commit(['print', 'pdfa'], value === 'archive')
        }} />}</Field>}
      {scenarios.length > 0 && <Field label={t('builder.printSampleValues')}>{control => <Select triggerProps={control}
        value={scenarioName || 'defaults'} onValueChange={setScenario} options={[
          { value: 'defaults', label: t('builder.printFormDefaults') },
          ...scenarios.map(item => ({ value: 'scenario:' + item.name, label: item.name })),
        ]} />}</Field>}
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('builder.printPaper')}>{control => <Select triggerProps={control} disabled={!canEdit}
          value={print.paper} options={papers} onValueChange={value => commit(['print', 'paper'], value)} />}</Field>
        <Field label={t('builder.printOrientation')}>{control => <Select triggerProps={control} disabled={!canEdit}
          value={print.orientation} options={[{ value: 'portrait', label: t('builder.printPortrait') }, { value: 'landscape', label: t('builder.printLandscape') }]}
          onValueChange={value => commit(['print', 'orientation'], value)} />}</Field>
      </div>
      <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-3 border-0 p-0">
        <legend className="mb-2 p-0 text-sm font-medium">{t('builder.printMargins')}</legend>
        {margins.map(([side, label]) => {
          const value = marginText[side]
          const valid = marginValue(value)
          return <Field key={side} label={t(label)} error={value !== undefined && valid === undefined ? t('builder.printInvalidMargin') : undefined}>
            {control => <Input {...control} type="number" step="any" min={0} max={500} readOnly={!canEdit}
              value={value ?? print.marginsMm[side]} onChange={event => {
                const next = event.currentTarget.value
                setMarginText(current => ({ ...current, [side]: next }))
              }} onBlur={() => {
                if (valid !== undefined && valid !== print.marginsMm[side]) commit(['print', 'marginsMm', side], valid)
                if (valid !== undefined) setMarginText(current => ({ ...current, [side]: undefined }))
              }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />}
          </Field>
        })}
      </fieldset>
      <div className="grid gap-3 border-t border-(--wf-color-control-border)/25 pt-4">
        {settings.locales.length > 1 && <Field label={t('builder.printLanguage')}>{control => <Select triggerProps={control}
          options={settings.locales.map(value => ({ value, label: languageName(value) }))}
          value={language} onValueChange={value => { setLanguage(value); setBandText({}) }} />}</Field>}
        {bands.map(([band, label]) => <Field key={band} label={t(label)}>
          {control => <Textarea {...control} lang={language} rows={2} readOnly={!canEdit}
            placeholder={print[band]?.[settings.defaultLocale] ?? (band === 'header' && !print.header ? title : undefined)} value={bandText[band] ?? print[band]?.[language] ?? ''}
            onChange={event => {
              const value = event.currentTarget.value
              setBandText(current => ({ ...current, [band]: value }))
            }} onBlur={() => {
              const value = bandText[band]
              if (value !== undefined && value !== print[band]?.[language]) commit(['print', band, language], value)
              setBandText(current => ({ ...current, [band]: undefined }))
            }} />}
        </Field>)}
        {canEdit && print.header && <Button variant="ghost" className="justify-self-start" onClick={() =>
          save([{ kind: 'form.unset', path: ['print', 'header'] }], t('builder.printRestoreHeader'))
        }>{t('builder.printRestoreHeader')}</Button>}
      </div>
      <div className="grid gap-3 border-t border-(--wf-color-control-border)/25 pt-4">
        {toggles.map(([key, label]) => <Field key={key} label={t(label)} className="!flex items-center justify-between gap-2">
          {control => <Switch {...control} checked={print[key] === true} disabled={!canEdit}
            onCheckedChange={value => commit(['print', key], value)} />}
        </Field>)}
      </div>
      <PrintItemFlags schema={schema} language={language} {...(locate && { locate })} t={t} />
    </aside>
  </div>
}
