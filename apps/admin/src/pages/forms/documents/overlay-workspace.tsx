import { createHttpBuilderTransport } from '@wrongform/builder-react'
import { AlertDialog, Button, Field, FileIcon, LocalImagePreview, Select, Skeleton } from '@wrongform/ui'
import type {
  FormSchema, PdfOverlayAcroBinding, PdfOverlayAcroFormEditorProps, PdfOverlayBinding,
  PdfOverlayCanvasProps, PdfOverlayPlacementFrame, PdfOverlayPlacementInspectorProps, PdfOverlayTemplateSerializer,
} from '@wrongform/plugin-sdk/client'
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import type { ComponentType, Dispatch, SetStateAction } from 'react'
import { collectPages, RequestError, useAction, useActiveTenantId, useApi, useCreationKey, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { formDocumentsPath, Link, navigate } from '../../../router.js'
import { loadPdfOverlayEditor } from '../builder-modules.js'
import { overlayHasUnsavedChanges, OverlayPublication } from './overlay-publication.js'
import type { OverlayPublicationDraft } from './overlay-publication.js'

type Client = ReturnType<typeof useApi>
type Source = Awaited<ReturnType<Client['pdfOverlaySources']>>['items'][number]
type SourceDetails = Awaited<ReturnType<Client['pdfOverlaySource']>>
type ChosenFile = { readonly file: File; readonly key: string }
type SourceFrame = PdfOverlayPlacementFrame & { readonly fileId: string; readonly page: number }
type Canvas = ComponentType<PdfOverlayCanvasProps>
type Inspector = ComponentType<PdfOverlayPlacementInspectorProps>
type AcroForm = ComponentType<PdfOverlayAcroFormEditorProps>
type AcroBindings = PdfOverlayAcroFormEditorProps['bindings']
type MappingsBySource = ReadonlyMap<string, AcroBindings>
const noMappings: AcroBindings = new Map()

interface Mappings {
  readonly items: MappingsBySource
  readonly set: Dispatch<SetStateAction<MappingsBySource>>
}

interface Frames {
  readonly items: readonly SourceFrame[]
  readonly set: Dispatch<SetStateAction<readonly SourceFrame[]>>
}

interface Publications {
  readonly items: ReadonlyMap<string, OverlayPublicationDraft>
  readonly set: Dispatch<SetStateAction<ReadonlyMap<string, OverlayPublicationDraft>>>
  readonly creationKey: ReturnType<typeof useCreationKey>
}

const text = {
  en: {
    title: 'Existing PDF', designer: 'Back to PDF designer', source: 'Source PDF', upload: 'Upload PDF', uploading: 'Uploading…',
    selectFile: 'Choose a PDF file', page: 'Page', pageOf: 'of', fields: 'Fillable fields', readOnly: 'Read only',
    empty: 'Upload a PDF to open its pages and fillable fields.', pages: 'pages', suggestion: 'Suggested form field',
    noFile: 'No file selected', editorError: 'The placement tools could not be opened.', fieldsError: 'Form fields could not be opened.',
    discard: 'Discard changes', keep: 'Keep editing', unsaved: 'Returning to the PDF designer will discard the layout changes.',
    clean: 'Ready', quarantined: 'Awaiting inspection', rejected: 'Rejected', retry: 'Try again', refresh: 'Refresh status',
  },
  tr: {
    title: 'Mevcut PDF', designer: 'PDF tasarımcısına dön', source: 'Kaynak PDF', upload: 'PDF yükle', uploading: 'Yükleniyor…',
    selectFile: 'PDF dosyası seç', page: 'Sayfa', pageOf: '/', fields: 'Doldurulabilir alanlar', readOnly: 'Salt okunur',
    empty: 'Sayfalarını ve doldurulabilir alanlarını açmak için bir PDF yükle.', pages: 'sayfa', suggestion: 'Önerilen form alanı',
    noFile: 'Dosya seçilmedi', editorError: 'Yerleşim araçları açılamadı.', fieldsError: 'Form alanları açılamadı.',
    discard: 'Değişiklikleri bırak', keep: 'Düzenlemeye devam et', unsaved: 'PDF tasarımcısına dönersen yerleşim değişiklikleri kaybolacak.',
    clean: 'Hazır', quarantined: 'Tarama bekleniyor', rejected: 'Reddedildi', retry: 'Tekrar dene', refresh: 'Durumu yenile',
  },
} as const
type Copy = (typeof text)[keyof typeof text]

export function OverlayWorkspace({ formId, back }: { readonly formId: string; readonly back: string }) {
  const client = useApi()
  const { locale } = useMessages()
  const copy = locale.startsWith('tr') ? text.tr : text.en
  const load = useCallback(async (signal: AbortSignal) => {
    const [form, sources] = await Promise.all([
      client.form(formId, signal), collectPages((cursor, request) => client.pdfOverlaySources(formId, cursor, request), signal),
    ])
    return { title: form.value.title, sources }
  }, [client, formId])
  const [state, retry] = useResource(load)
  const [frames, setFrames] = useState<readonly SourceFrame[]>([])
  const [mappings, setMappings] = useState<MappingsBySource>(new Map())
  const [publications, setPublications] = useState<ReadonlyMap<string, OverlayPublicationDraft>>(new Map())
  const [leaving, setLeaving] = useState(false)
  const creationKey = useCreationKey()
  function isDirty() {
    const sourceIds = new Set([...frames.map(frame => frame.fileId), ...mappings.keys(), ...publications.keys()])
    for (const id of sourceIds) {
      if (overlayHasUnsavedChanges(frames.filter(frame => frame.fileId === id), mappings.get(id) ?? noMappings, publications.get(id))) return true
    }
    return false
  }
  return <main className="min-h-dvh bg-(--wf-color-background)">
    <header className="border-b border-(--wf-color-border) bg-(--wf-color-surface)">
      <div className="mx-auto flex max-w-[108rem] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-7">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
            <FileIcon aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <Link href={back} onClick={event => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !isDirty()) return
              event.preventDefault()
              setLeaving(true)
            }} className="text-sm text-(--wf-color-muted)">← {copy.designer}</Link>
            <h1 className="m-0 text-xl font-bold tracking-tight sm:text-2xl">{copy.title}</h1>
          </div>
        </div>
        {state.kind === 'ready' && <p className="m-0 truncate text-sm font-medium">{state.value.title}</p>}
      </div>
    </header>
    {state.kind === 'loading' && <Skeleton className="mx-auto mt-6 h-64 max-w-5xl rounded-2xl" />}
    {state.kind === 'error' && <div className="mx-auto grid max-w-lg gap-4 p-7">
      <RequestError error={state.error} />
      <Button className="justify-self-start" variant="secondary" onClick={retry}>{copy.retry}</Button>
    </div>}
    {state.kind === 'ready' && <SourcePicker formId={formId} initial={state.value.sources} copy={copy}
      frames={{ items: frames, set: setFrames }} mappings={{ items: mappings, set: setMappings }}
      publications={{ items: publications, set: setPublications, creationKey }} locale={locale} />}
    <AlertDialog.Root open={leaving} onOpenChange={setLeaving}>
      <AlertDialog.Content>
        <AlertDialog.Title>{copy.discard}</AlertDialog.Title>
        <AlertDialog.Description>{copy.unsaved}</AlertDialog.Description>
        <div className="flex flex-wrap justify-end gap-2">
          <AlertDialog.Cancel asChild><Button variant="secondary">{copy.keep}</Button></AlertDialog.Cancel>
          <AlertDialog.Action asChild><Button onClick={() => navigate(back)}>{copy.discard}</Button></AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  </main>
}

function SourcePicker({ formId, initial, copy, frames, mappings, publications, locale }: {
  readonly formId: string; readonly initial: readonly Source[]; readonly copy: Copy; readonly frames: Frames
  readonly mappings: Mappings; readonly publications: Publications; readonly locale: string
}) {
  const client = useApi()
  const fileInputId = useId()
  const tenantId = useActiveTenantId()
  const loadEditor = useCallback((signal: AbortSignal) => loadPdfOverlayEditor(signal, formDocumentsPath(formId)), [formId])
  const loadDraft = useCallback(async (signal: AbortSignal) => {
    if (!tenantId) throw new Error(copy.fieldsError)
    const result = await createHttpBuilderTransport({ tenantId, formId }).getDraft(signal)
    if (!result.success) throw new Error(copy.fieldsError)
    return result.data.schema
  }, [copy.fieldsError, formId, tenantId])
  const [editor, retryEditor] = useResource(loadEditor)
  const [draft, retryDraft] = useResource(loadDraft)
  const uploadField = useRef<HTMLInputElement>(null)
  const [sources, setSources] = useState(initial)
  const [selected, setSelected] = useState(initial[0]?.fileId ?? '')
  const [chosen, setChosen] = useState<ChosenFile>()
  const upload = useAction()
  function send() {
    if (!chosen || upload.busy) return
    void upload.run(async () => {
      const file = await client.uploadPdfOverlaySource(formId, chosen.file, chosen.key)
      setSources(previous => [file, ...previous.filter(item => item.fileId !== file.fileId)])
      setSelected(file.fileId)
      setChosen(undefined)
      if (uploadField.current) uploadField.current.value = ''
    })
  }
  return <div className="mx-auto grid max-w-[108rem] gap-5 px-4 py-5 sm:px-7 lg:grid-cols-[minmax(18rem,0.65fr)_minmax(0,1.35fr)] lg:grid-rows-[auto_1fr] lg:items-start">
    <section className="grid gap-4 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5">
      {sources.length > 0 && <Field label={copy.source}>{control => <Select value={selected} triggerProps={control} disabled={upload.busy}
          options={sources.map(source => ({
            value: source.fileId, label: source.name,
          }))} onValueChange={setSelected} />}</Field>}
      <form className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); send() }}>
        <div className="relative flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-dashed border-(--wf-color-border) px-3 py-2.5">
          <input id={fileInputId} ref={uploadField} type="file" accept=".pdf,application/pdf"
            className="peer sr-only" disabled={upload.busy} onChange={event => {
              const file = event.currentTarget.files?.[0]
              setChosen(file ? { file, key: crypto.randomUUID() } : undefined)
            }} />
          <label htmlFor={fileInputId} className="cursor-pointer rounded-lg px-2 py-1 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 peer-focus-visible:outline-2 peer-disabled:cursor-default peer-disabled:opacity-60 dark:text-indigo-300 dark:hover:bg-indigo-950">
            {copy.selectFile}
          </label>
          <span className="min-w-0 flex-1 truncate text-sm text-(--wf-color-muted)">{chosen?.file.name ?? copy.noFile}</span>
        </div>
        <Button type="submit" className="justify-self-start" disabled={!chosen || upload.busy}>{upload.busy ? copy.uploading : copy.upload}</Button>
        <RequestError error={upload.error} />
      </form>
    </section>
    {selected
      ? <SourceDetailsView key={selected} formId={formId} fileId={selected} copy={copy} locale={locale}
        frames={frames} mappings={mappings} publications={publications}
        {...(editor.kind === 'ready' && {
          Canvas: editor.value.canvas as Canvas, Inspector: editor.value.inspector as Inspector, AcroForm: editor.value.acroForm as AcroForm,
          serialize: editor.value.serialize,
        })}
        {...(editor.kind === 'error' && { retryCanvas: retryEditor })}
        {...(draft.kind === 'ready' && { schema: draft.value })}
        {...(draft.kind === 'error' && { retryDraft })} />
      : <section className="grid min-h-72 place-content-center rounded-2xl border border-dashed border-(--wf-color-border) p-6 text-center">
        <p className="m-0 text-sm text-(--wf-color-muted)">{copy.empty}</p>
      </section>}
  </div>
}

function useSourceDetails(formId: string, fileId: string) {
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.pdfOverlaySource(formId, fileId, signal), [client, formId, fileId])
  return useResource(load)
}

function FieldsList({ fields, copy }: { readonly fields: NonNullable<SourceDetails['inspection']>['fields']; readonly copy: Copy }) {
  return <details className="rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface)">
    <summary className="cursor-pointer rounded-2xl px-5 py-4 text-sm font-semibold">{copy.fields}</summary>
    <dl className="m-0 divide-y divide-(--wf-color-border)/50 px-5 pb-3">
      {fields.map(field => <div key={field.name} className="grid gap-1 py-2.5 text-sm">
        <dt className="break-all font-medium">{field.name}</dt>
        <dd className="m-0 text-xs text-(--wf-color-muted)">
          {field.readOnly ? copy.readOnly : field.suggestedKey && <>{copy.suggestion} <span className="font-mono">{field.suggestedKey}</span></>}
        </dd>
      </div>)}
    </dl>
  </details>
}

function SourceDetailsView({ formId, fileId, copy, locale, frames, mappings, publications,
  Canvas, Inspector, AcroForm, serialize, schema, retryCanvas, retryDraft }: {
  readonly formId: string; readonly fileId: string; readonly copy: Copy; readonly locale: string; readonly frames: Frames; readonly mappings: Mappings
  readonly publications: Publications; readonly Canvas?: Canvas; readonly Inspector?: Inspector; readonly AcroForm?: AcroForm
  readonly serialize?: PdfOverlayTemplateSerializer; readonly schema?: FormSchema
  readonly retryCanvas?: () => void; readonly retryDraft?: () => void
}) {
  const [state, retry] = useSourceDetails(formId, fileId)
  const [pickedPage, setPage] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const source = state.kind === 'ready' ? state.value : undefined
  const inspection = source?.inspection
  const page = inspection?.pages.find(item => item.index === pickedPage) ?? inspection?.pages[0]
  const sourceFrames = useMemo(() => frames.items.filter(frame => frame.fileId === fileId), [fileId, frames.items])
  const bindings = mappings.items.get(fileId) ?? noMappings
  const selectedFrame = sourceFrames.find(frame => frame.id === selected && frame.page === page?.index)
  function changePublication(update: (draft: OverlayPublicationDraft) => OverlayPublicationDraft) {
    publications.set(items => {
      const bySource = new Map(items)
      bySource.set(fileId, update(items.get(fileId) ?? {}))
      return bySource
    })
  }
  function bindAcroField(field: string, binding: PdfOverlayAcroBinding | undefined) {
    mappings.set(items => {
      const bySource = new Map(items)
      const bindings = new Map(bySource.get(fileId))
      if (binding) bindings.set(field, binding)
      else bindings.delete(field)
      if (bindings.size) bySource.set(fileId, bindings)
      else bySource.delete(fileId)
      return bySource
    })
  }
  function bind(binding: PdfOverlayBinding | undefined) {
    if (!selectedFrame) return
    frames.set(items => items.map(frame => {
      if (frame.id !== selectedFrame.id) return frame
      const updated = { ...frame }
      if (binding) updated.binding = binding
      else delete updated.binding
      return updated
    }))
  }
  return <>
    <section className="grid min-w-0 content-start gap-4 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 sm:p-5 lg:col-start-2 lg:row-start-1 lg:row-span-2">
      {state.kind === 'loading' && <Skeleton className="h-56 rounded-xl" />}
      {state.kind === 'error' && <>
        <RequestError error={state.error} />
        <Button variant="secondary" className="justify-self-start" onClick={retry}>{copy.retry}</Button>
      </>}
      {source && <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-0 break-words text-base font-semibold">{source.name}</h2>
          <p role="status" className="my-1 text-sm text-(--wf-color-muted)">
            {inspection ? `${inspection.pages.length} ${copy.pages}` : copy[source.status]}
          </p>
        </div>
        {page && inspection && <Field label={copy.page}>{control => <Select value={String(page.index)} triggerProps={control}
          options={inspection.pages.map(({ index }) => ({ value: String(index), label: String(index + 1) }))}
          onValueChange={value => setPage(Number(value))} />}</Field>}
        {source.status === 'quarantined' && <Button variant="secondary" onClick={retry}>{copy.refresh}</Button>}
      </div>}
      {page && inspection && <>
        {source && serialize && <OverlayPublication formId={formId} fileId={fileId} sourceName={source.name}
          pages={inspection.pages} placements={sourceFrames} mappings={bindings} locale={locale} serialize={serialize}
          draft={publications.items.get(fileId)} changeDraft={changePublication} creationKey={publications.creationKey} />}
        {retryCanvas && <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="m-0 text-sm text-(--wf-color-muted)">{copy.editorError}</p>
          <Button variant="secondary" onClick={retryCanvas}>{copy.retry}</Button>
        </div>}
        <RasterSourcePage key={page.index} formId={formId} fileId={fileId} frames={frames} locale={locale}
          page={page} label={`${copy.page} ${page.index + 1} ${copy.pageOf} ${inspection.pages.length}`}
          retryLabel={copy.retry} selected={selectedFrame?.id ?? null} setSelected={setSelected} {...(Canvas && { Canvas })} />
      </>}
    </section>
    {inspection && (selectedFrame || inspection.fields.length > 0) && <div className="grid min-w-0 gap-4 lg:col-start-1 lg:row-start-2">
      {retryDraft && (selectedFrame || AcroForm) && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="m-0 text-sm text-(--wf-color-muted)">{copy.fieldsError}</p>
        <Button variant="secondary" onClick={retryDraft}>{copy.retry}</Button>
      </div>}
      {selectedFrame && Inspector && <Inspector key={selectedFrame.id} locale={locale} rect={selectedFrame.rect} onChange={bind}
        onStyleChange={style => frames.set(items => items.map(frame => frame.id === selectedFrame.id ? { ...frame, style } : frame))}
        {...(schema && { schema })} {...(selectedFrame.binding && { binding: selectedFrame.binding })}
        {...(selectedFrame.style && { style: selectedFrame.style })} />}
      {inspection.fields.length > 0 && (AcroForm
        ? <AcroForm locale={locale} bindings={bindings}
          fields={inspection.fields.map(({ options, suggestedKey, ...field }) => ({
            ...field, ...(options && { options }), ...(suggestedKey && { suggestedKey }),
          }))} onChange={bindAcroField} {...(schema && { schema })} />
        : <FieldsList fields={inspection.fields} copy={copy} />)}
    </div>}
  </>
}

function RasterSourcePage({ formId, fileId, page, label, retryLabel, Canvas, frames, locale, selected, setSelected }: {
  readonly formId: string; readonly fileId: string; readonly page: PdfOverlayCanvasProps['page']; readonly label: string
  readonly retryLabel: string; readonly Canvas?: Canvas; readonly frames: Frames; readonly locale: string
  readonly selected: string | null; readonly setSelected: (id: string | null) => void
}) {
  const client = useApi()
  const index = page.index
  const load = useCallback((signal: AbortSignal) => client.previewPdfOverlayPage(formId, fileId, index, signal), [client, formId, fileId, index])
  const [state, retry] = useResource(load)
  if (state.kind === 'error') return <div className="grid gap-2">
    <RequestError error={state.error} /><Button variant="secondary" className="justify-self-start" onClick={retry}>{retryLabel}</Button>
  </div>
  if (state.kind === 'loading') return <Skeleton className="h-64 rounded-xl" />
  if (Canvas) {
    const sourceFrames = frames.items.filter(frame => frame.fileId === fileId)
    return <Canvas page={page} preview={state.value} label={label} locale={locale} selected={selected}
      placements={sourceFrames.filter(frame => frame.page === page.index)} canAdd={sourceFrames.length < 1_000}
      onSelect={setSelected} onAdd={rect => {
        if (sourceFrames.length >= 1_000) return
        const id = crypto.randomUUID()
        frames.set(items => [...items, { id, rect, fileId, page: page.index }])
        setSelected(id)
      }} onChange={(id, rect) => frames.set(items => items.map(frame => frame.id === id ? { ...frame, rect } : frame))}
      onRemove={id => {
        frames.set(items => items.filter(frame => frame.id !== id))
        if (selected === id) setSelected(null)
      }} />
  }
  return <div className="min-w-0 rounded-xl bg-slate-100 p-3 dark:bg-slate-950 sm:p-5">
    <LocalImagePreview blob={state.value} label={label} className="mx-auto block h-auto max-w-full rounded-sm bg-white shadow-sm" />
  </div>
}
