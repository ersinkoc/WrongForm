import { Button, Field, FileIcon, Input, LocalImagePreview, Select, Skeleton } from '@wrongform/ui'
import { useCallback, useRef, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { Link } from '../../../router.js'

type Client = ReturnType<typeof useApi>
type Source = Awaited<ReturnType<Client['pdfOverlaySources']>>['items'][number]
type SourceDetails = Awaited<ReturnType<Client['pdfOverlaySource']>>
type ChosenFile = { readonly file: File; readonly key: string }

const text = {
  en: {
    title: 'Existing PDF', designer: 'Back to PDF designer', source: 'Source PDF', upload: 'Upload PDF', uploading: 'Uploading…',
    selectFile: 'Choose a PDF file', page: 'Page', pageOf: 'of', fields: 'Fillable fields', readOnly: 'Read only',
    empty: 'Upload a PDF to open its pages and fillable fields.', pages: 'pages', suggestion: 'Suggested form field',
    clean: 'Ready', quarantined: 'Awaiting inspection', rejected: 'Rejected', retry: 'Try again', refresh: 'Refresh status',
  },
  tr: {
    title: 'Mevcut PDF', designer: 'PDF tasarımcısına dön', source: 'Kaynak PDF', upload: 'PDF yükle', uploading: 'Yükleniyor…',
    selectFile: 'PDF dosyası seç', page: 'Sayfa', pageOf: '/', fields: 'Doldurulabilir alanlar', readOnly: 'Salt okunur',
    empty: 'Sayfalarını ve doldurulabilir alanlarını açmak için bir PDF yükle.', pages: 'sayfa', suggestion: 'Önerilen form alanı',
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
  return <main className="min-h-dvh bg-(--wf-color-background)">
    <header className="border-b border-(--wf-color-border) bg-(--wf-color-surface)">
      <div className="mx-auto flex max-w-[108rem] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-7">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
            <FileIcon aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <Link href={back} className="text-sm text-(--wf-color-muted)">← {copy.designer}</Link>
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
    {state.kind === 'ready' && <SourcePicker formId={formId} initial={state.value.sources} copy={copy} />}
  </main>
}

function SourcePicker({ formId, initial, copy }: { readonly formId: string; readonly initial: readonly Source[]; readonly copy: Copy }) {
  const client = useApi()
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
        <Field label={copy.selectFile}>{control => <Input {...control} ref={uploadField} type="file" accept=".pdf,application/pdf"
          className="w-full min-w-0" disabled={upload.busy} onChange={event => {
            const file = event.currentTarget.files?.[0]
            setChosen(file ? { file, key: crypto.randomUUID() } : undefined)
          }} />}</Field>
        <Button type="submit" className="justify-self-start" disabled={!chosen || upload.busy}>{upload.busy ? copy.uploading : copy.upload}</Button>
        <RequestError error={upload.error} />
      </form>
    </section>
    {selected
      ? <SourceDetailsView key={selected} formId={formId} fileId={selected} copy={copy} />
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
  return <details className="rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) lg:col-start-1 lg:row-start-2">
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

function SourceDetailsView({ formId, fileId, copy }: { readonly formId: string; readonly fileId: string; readonly copy: Copy }) {
  const [state, retry] = useSourceDetails(formId, fileId)
  const [pickedPage, setPage] = useState(0)
  const source = state.kind === 'ready' ? state.value : undefined
  const inspection = source?.inspection
  const page = inspection?.pages.find(item => item.index === pickedPage) ?? inspection?.pages[0]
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
      {page && inspection && <RasterSourcePage key={page.index} formId={formId} fileId={fileId}
        page={page.index} label={`${copy.page} ${page.index + 1} ${copy.pageOf} ${inspection.pages.length}`} retryLabel={copy.retry} />}
    </section>
    {inspection && inspection.fields.length > 0 && <FieldsList fields={inspection.fields} copy={copy} />}
  </>
}

function RasterSourcePage({ formId, fileId, page, label, retryLabel }: {
  readonly formId: string; readonly fileId: string; readonly page: number; readonly label: string; readonly retryLabel: string
}) {
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.previewPdfOverlayPage(formId, fileId, page, signal), [client, formId, fileId, page])
  const [state, retry] = useResource(load)
  if (state.kind === 'error') return <div className="grid gap-2">
    <RequestError error={state.error} /><Button variant="secondary" className="justify-self-start" onClick={retry}>{retryLabel}</Button>
  </div>
  if (state.kind === 'loading') return <Skeleton className="h-64 rounded-xl" />
  return <div className="min-w-0 rounded-xl bg-slate-100 p-3 dark:bg-slate-950 sm:p-5">
    <LocalImagePreview blob={state.value} label={label} className="mx-auto block h-auto max-w-full rounded-sm bg-white shadow-sm" />
  </div>
}
