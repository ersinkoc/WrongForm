import { createWebSocketBuilderTransport, languageName, previewScenarioScope, previewScenarios } from '@wrongform/builder-react'
import type { PreviewScenario } from '@wrongform/builder-react'
import type { PdfLayoutEditorProps, PdfLayoutElementEditor } from '@wrongform/plugin-sdk/client'
import { WrongformApiError } from '@wrongform/sdk'
import type { DocumentSigningPolicy } from '@wrongform/sdk'
import { AlertDialog, Button, ChevronDownIcon, DropdownMenu, Field, Input, LocalImagePreview, Select, Skeleton } from '@wrongform/ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { collectPages, RequestError, useAction, useActiveTenantId, useApi, useCreationKey, useCurrentUserId, useResource, useTenantPermissions, useWorkspacePermission } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { formDocumentsPath, formDocumentsPattern, matchPath, navigate, useRoute } from '../../../router.js'
import { FormCrumbs } from '../form-tabs.js'
import { loadPdfDesigner } from '../builder-modules.js'
import { AiTemplateDialog } from './ai-template.js'
import { ResponsePreviewPicker } from './response-preview.js'
import { OverlayWorkspace } from './overlay-workspace.js'
import { downloadPdfBlob } from './pdf-download.js'
import { TemplateArchive } from './template-archive.js'
import { signingPolicyChanged, TemplateSigning } from './template-signing.js'
import type { PreviewResponse } from './response-preview.js'

type Client = ReturnType<typeof useApi>
type TemplateRevision = Awaited<ReturnType<Client['documentTemplate']>>
type Preview = Awaited<ReturnType<Client['draftPrintPreview']>>
interface TemplateValues {
  readonly definition: Record<string, unknown>
  readonly name: string
  readonly sign: DocumentSigningPolicy | null
}
interface Template extends TemplateValues {
  readonly original: TemplateValues
  readonly previous?: TemplateRevision
}
interface DesignerData {
  readonly title: string
  readonly workspaceId: string
  readonly draft: { readonly schema: PdfLayoutEditorProps['schema']; readonly rev: number }
  readonly templates: Awaited<ReturnType<Client['documentTemplates']>>['items']
  readonly editor: Awaited<ReturnType<typeof loadPdfDesigner>>['editor']
  readonly elements: readonly PdfLayoutElementEditor[]
  readonly previous: TemplateRevision | undefined
}
const labels = {
  en: {
    title: 'PDF designer', template: 'Template', name: 'Template name', new: 'New template', none: 'No templates',
    blank: 'Blank template', ai: 'Design with AI', existing: 'From an existing PDF',
    publish: 'Publish template', publishing: 'Publishing…', published: 'Version published', choose: 'Choose a template',
    download: 'Download PDF preview', downloadName: 'document-preview.pdf',
    archive: 'Archive template', restore: 'Restore template', archived: 'Archived',
    language: 'Document language', sample: 'Sample response', defaults: 'Form defaults',
    preview: 'Print preview', working: 'Updating preview…', noPreview: 'Preview unavailable',
    noRenderer: 'The preview needs the PDF renderer. Check that the installation runs it and that its plugin is on. You can still edit and publish the template.',
    page: 'Page', previous: 'Previous page', next: 'Next page',
    loadError: 'The PDF designer could not be opened.', retry: 'Try again', reload: 'Reload published version', discard: 'Discard changes', keep: 'Keep editing', unsaved: 'Unpublished changes will be lost when you switch templates.',
  },
  tr: {
    title: 'PDF tasarımcısı', template: 'Şablon', name: 'Şablon adı', new: 'Yeni şablon', none: 'Şablon yok',
    blank: 'Boş şablon', ai: 'AI ile tasarla', existing: 'Mevcut PDF’den',
    publish: 'Şablonu yayımla', publishing: 'Yayımlanıyor…', published: 'Sürüm yayımlandı', choose: 'Şablon seç',
    download: 'PDF provasını indir', downloadName: 'belge-provasi.pdf',
    archive: 'Şablonu arşivle', restore: 'Şablonu geri al', archived: 'Arşivde',
    language: 'Belge dili', sample: 'Örnek yanıt', defaults: 'Form varsayılanları',
    preview: 'Baskı önizlemesi', working: 'Önizleme hazırlanıyor…', noPreview: 'Önizleme kullanılamıyor',
    noRenderer: 'Önizleme için PDF oluşturucu gerekir. Kurulumda çalıştığını ve eklentisinin açık olduğunu kontrol edin. Şablonu yine de düzenleyip yayımlayabilirsiniz.',
    page: 'Sayfa', previous: 'Önceki sayfa', next: 'Sonraki sayfa',
    loadError: 'PDF tasarımcısı açılamadı.', retry: 'Tekrar dene', reload: 'Yayımlanmış sürümü yükle', discard: 'Değişiklikleri bırak', keep: 'Düzenlemeye devam et', unsaved: 'Şablon değiştirirseniz yayımlanmamış düzenlemeler kaybolur.',
  },
} as const

export default function FormDocuments() {
  const { pathname, searchParams } = useRoute()
  const formId = matchPath(formDocumentsPattern, pathname)?.formId
  const tenantId = useActiveTenantId()
  const userId = useCurrentUserId()
  if (!formId || !tenantId || !userId) return null
  const scope = previewScenarioScope(tenantId, userId, formId)
  const template = searchParams.get('template')
  if (searchParams.get('layout') === 'overlay') {
    const path = formDocumentsPath(formId)
    return <OverlayWorkspace key={scope} formId={formId} requestedTemplate={searchParams.get('overlayTemplate')} back={template ? path + '?' + new URLSearchParams({ template }) : path} />
  }
  return <DesignerRoute key={scope} formId={formId} tenantId={tenantId} scope={scope} requestedTemplate={template} />
}

function DesignerRoute({ formId, tenantId, requestedTemplate, scope }: {
  readonly formId: string; readonly tenantId: string; readonly requestedTemplate: string | null; readonly scope: string
}) {
  const client = useApi()
  const { locale } = useMessages()
  const copy = locale.startsWith('tr') ? labels.tr : labels.en
  const [initialTemplate] = useState(requestedTemplate)
  const [transport] = useState(() => createWebSocketBuilderTransport({ tenantId, formId }))
  const load = useCallback(async (signal: AbortSignal) => {
    const catalogue = client.documentPdfElements(formId, signal).then(result => result.items, () => [])
    const [form, result, templates, designer] = await Promise.all([
      client.form(formId, signal), transport.getDraft(signal), collectPages((cursor, abort) => client.documentTemplates(formId, cursor, abort), signal),
      loadPdfDesigner(signal, formDocumentsPath(formId), catalogue),
    ])
    if (!result.success) throw new Error(copy.loadError)
    const active = templates.find(item => item.id === initialTemplate) ?? templates.at(-1)
    const previous = active ? await client.documentTemplate(active.id, signal) : undefined
    return { title: form.value.title, workspaceId: form.value.workspaceId, draft: result.data, templates, ...designer, previous }
  }, [client, copy.loadError, formId, initialTemplate, transport])
  const [state, retry] = useResource(load)

  return <main className="min-h-dvh bg-(--wf-color-background)">
    <header className="sticky top-0 z-10 border-b border-(--wf-color-border) bg-(--wf-color-surface)">
      <div className="mx-auto flex max-w-[108rem] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-7">
        <div className="min-w-0">
          <FormCrumbs formId={formId} title={state.kind === 'ready' ? state.value.title : undefined} />
          <h1 className="m-0 text-xl font-bold tracking-tight sm:text-2xl">{copy.title}</h1>
        </div>
        {state.kind === 'ready' &&
          <a href="#pdf-preview" className="rounded-lg border border-(--wf-color-control-border)/50 px-3 py-2 text-sm font-medium lg:hidden">{copy.preview}</a>}
      </div>
    </header>
    {state.kind === 'loading' && <div className="mx-auto grid max-w-6xl gap-5 p-7 sm:grid-cols-2" aria-label={copy.working}>
      <Skeleton className="h-56 rounded-2xl" /><Skeleton className="h-96 rounded-2xl" />
    </div>}
    {state.kind === 'error' && <div className="mx-auto grid max-w-lg gap-4 p-7">
      {state.error instanceof WrongformApiError ? <RequestError error={state.error} /> : <p role="alert">{copy.loadError}</p>}
      <Button className="justify-self-start" variant="secondary" onClick={retry}>{copy.retry}</Button>
    </div>}
    {state.kind === 'ready' && <Designer formId={formId} scope={scope} data={state.value} copy={copy} locale={locale} />}
  </main>
}

function Designer({ formId, data, copy, locale, scope }: {
  readonly formId: string
  readonly data: DesignerData
  readonly copy: (typeof labels)[keyof typeof labels]
  readonly locale: string
  readonly scope: string
}) {
  const client = useApi()
  const listImages = useCallback(async (signal: AbortSignal) => {
    const media = await collectPages((cursor, request) => client.formMedia(formId, cursor, request), signal)
    return media.filter(file => ['image/png', 'image/jpeg', 'image/webp'].includes(file.mime))
      .map(file => ({ id: file.fileId, label: file.name }))
  }, [client, formId])
  const form = { title: data.title, schema: data.draft.schema, locale }
  const { locales, defaultLocale } = form.schema.settings
  const [language, setLanguage] = useState(locales.includes(locale) ? locale : defaultLocale)
  const scenarios = useMemo<readonly PreviewScenario[]>(() => {
    try { return previewScenarios(window.localStorage, scope, data.draft.schema) } catch { return [] }
  }, [scope, data.draft.schema])
  const [sample, setSample] = useState('defaults')
  const [response, setResponse] = useState<PreviewResponse>()
  const canReadResponses = useWorkspacePermission('submissions:read', data.workspaceId)
  const canReadDocuments = useWorkspacePermission('documents:read', data.workspaceId)
  const canManageDocuments = useWorkspacePermission('documents:manage', data.workspaceId)
  const aiPermissions = useTenantPermissions()
  const canDesignWithAi = canManageDocuments && aiPermissions.includes('ai:use')
  const canPickResponse = canReadResponses && canReadDocuments
  const scenario = scenarios.find(entry => 'scenario:' + entry.name === sample)
  function starter(): Template {
    const original = { name: data.title, definition: data.editor.create(form), sign: null }
    return { ...original, original }
  }
  function from(revision: TemplateRevision): Template {
    const original = { name: revision.value.name, definition: revision.value.definition, sign: revision.value.sign ?? null }
    return { ...original, original, previous: revision }
  }
  const [template, change] = useState<Template>(() => data.previous ? from(data.previous) : starter())
  const [templates, setTemplates] = useState(data.templates)
  const [published, setPublished] = useState(false)
  const { busy, error, run } = useAction()
  const download = useAction()
  const creationKey = useCreationKey()
  const [switchTo, setSwitchTo] = useState<{ readonly id: string | null } | { readonly layout: 'overlay' | 'ai' } | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const newTemplate = useRef<HTMLButtonElement>(null)
  const signatureChanged = signingPolicyChanged(template.sign, template.original.sign)
  const changed = template.name !== template.original.name || template.definition !== template.original.definition || signatureChanged
  const archived = template.previous?.value.archivedAt !== undefined
  const canPublish = !archived && (template.previous === undefined || changed)
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  const Editor = data.editor.component as ComponentType<PdfLayoutEditorProps>

  useEffect(() => {
    if (!changed) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changed])

  function rememberTemplate(id: string | null) {
    const path = formDocumentsPath(formId)
    navigate(id ? path + '?' + new URLSearchParams({ template: id }) : path, true)
  }

  function openOverlay() {
    const query = new URLSearchParams({ layout: 'overlay' })
    const id = template.previous?.value.id
    if (id) query.set('template', id)
    navigate(formDocumentsPath(formId) + '?' + query)
  }

  function openLayout(layout: 'overlay' | 'ai') {
    if (changed) setSwitchTo({ layout })
    else if (layout === 'ai') setAiOpen(true)
    else openOverlay()
  }

  function publish() {
    const name = template.name.trim()
    if (busy || !name || !canPublish) return
    const input = { name, definition: template.definition, ...(signatureChanged && { sign: template.sign }) }
    setPublished(false)
    void run(async () => {
      const current = template.previous
      const saved = current ? await client.publishDocumentTemplate(current.value.id, input, current.etag)
        : await client.createDocumentTemplate({ ...input, formId }, creationKey(input))
      change(from(saved))
      rememberTemplate(saved.value.id)
      setTemplates(previous => [saved.value, ...previous.filter(item => item.id !== saved.value.id)])
      setPublished(true)
    })
  }
  function downloadPreview() {
    const current = template.previous
    if (!current || changed || download.busy) return
    void download.run(async () => {
      const source = response ? { submissionId: response.id } : scenario ? { sampleValues: scenario.values } : {}
      const blob = await client.previewDocumentTemplate(current.value.id, { formId, locale: language, ...source })
      downloadPdfBlob(blob, copy.downloadName)
    })
  }

  function restored(record: TemplateRevision) {
    setTemplates(previous => [record.value, ...previous.filter(item => item.id !== record.value.id)])
    change(previous => previous.previous?.value.id === record.value.id ? { ...previous, previous: record } : previous)
  }
  function changeArchive() {
    const current = template.previous
    if (!current || busy) return
    setPublished(false)
    void run(async () => {
      if (current.value.archivedAt) {
        restored(await client.restoreDocumentTemplate(current.value.id, current.etag))
      } else {
        await client.archiveDocumentTemplate(current.value.id, current.etag)
        const record = await client.documentTemplate(current.value.id)
        setTemplates(previous => previous.filter(item => item.id !== record.value.id))
        change(previous => ({ ...previous, previous: record }))
      }
    })
  }
  function loadTemplate(id: string | null) {
    setPublished(false)
    void run(async () => {
      change(id ? from(await client.documentTemplate(id)) : starter())
      rememberTemplate(id)
    })
  }

  function applyAiTemplate(definition: Record<string, unknown>) {
    change({ ...starter(), definition })
    rememberTemplate(null)
    setPublished(false)
    setAiOpen(false)
  }

  function open(id: string | null) {
    if (id === template.previous?.value.id && !stale) return
    if (changed) setSwitchTo({ id })
    else loadTemplate(id)
  }

  return <div className="mx-auto grid max-w-[108rem] gap-5 px-4 py-5 sm:px-7 lg:grid-cols-[minmax(23rem,0.9fr)_minmax(28rem,1.4fr)]">
    <div className="grid min-w-0 content-start gap-4">
      <section className="grid gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
          <Field label={copy.template}>{props => <Select value={template.previous?.value.id ?? ''} triggerProps={props}
            options={[...templates.map(item => ({ value: item.id, label: item.name })),
              ...(archived && template.previous ? [{ value: template.previous.value.id, label: template.previous.value.name, disabled: true }] : [])]}
            placeholder={templates.length ? copy.choose : copy.none} disabled={busy || (!templates.length && !archived)} onValueChange={open} />}</Field>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><Button ref={newTemplate} variant="secondary" disabled={busy}>
              {copy.new}<ChevronDownIcon aria-hidden="true" width={14} height={14} />
            </Button></DropdownMenu.Trigger>
            <DropdownMenu.Content align="end">
              <DropdownMenu.Item onSelect={() => open(null)}>{copy.blank}</DropdownMenu.Item>
              {canDesignWithAi && <DropdownMenu.Item onSelect={() => openLayout('ai')}>{copy.ai}</DropdownMenu.Item>}
              {canManageDocuments && <DropdownMenu.Item onSelect={() => openLayout('overlay')}>{copy.existing}</DropdownMenu.Item>}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
          <Field label={copy.name}>{props => <Input {...props} value={template.name} maxLength={160} disabled={busy}
            onChange={event => { change({ ...template, name: event.currentTarget.value }); setPublished(false) }} />}</Field>
          <Button disabled={busy || !canPublish || !template.name.trim()} onClick={publish}>{busy ? copy.publishing : copy.publish}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-(--wf-color-border) pt-3">
          {canManageDocuments && <TemplateSigning formId={formId} value={template.sign} disabled={busy || archived} change={sign => {
            change(previous => ({ ...previous, sign }))
            setPublished(false)
          }} />}
          {template.previous && <Button variant="ghost" disabled={busy} onClick={changeArchive}>{archived ? copy.restore : copy.archive}</Button>}
          <TemplateArchive formId={formId} locale={locale} disabled={busy} restored={restored} />
        </div>
        {canDesignWithAi && <AiTemplateDialog formId={formId} rev={data.draft.rev} documentLocale={language} locale={locale}
          open={aiOpen} onOpenChange={setAiOpen} opener={newTemplate} apply={applyAiTemplate} />}
        {archived && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{copy.archived}</p>}
        {published && template.previous && <p role="status" className="m-0 text-sm">{copy.published} · v{template.previous.value.version}</p>}
        {error != null && <RequestError error={error} />}
        {stale && template.previous && <Button variant="secondary" className="justify-self-start"
          onClick={() => { if (template.previous) open(template.previous.value.id) }}>{copy.reload}</Button>}
      </section>
      <fieldset className="m-0 grid min-w-0 border-0 p-0" disabled={busy}>
        <Editor {...form} elements={data.elements} contentLocale={language} listImages={listImages} definition={template.definition} onChange={definition => {
          change(previous => ({ ...previous, definition }))
          setPublished(false)
        }} />
      </fieldset>
    </div>
    <AlertDialog.Root open={switchTo !== null} onOpenChange={open => { if (!open) setSwitchTo(null) }}>
      <AlertDialog.Content>
        <AlertDialog.Title>{copy.discard}</AlertDialog.Title>
        <AlertDialog.Description>{copy.unsaved}</AlertDialog.Description>
        <div className="flex flex-wrap justify-end gap-2">
          <AlertDialog.Cancel asChild><Button variant="secondary">{copy.keep}</Button></AlertDialog.Cancel>
          <AlertDialog.Action asChild><Button onClick={() => {
            if (!switchTo) return
            if (!('layout' in switchTo)) loadTemplate(switchTo.id)
            else if (switchTo.layout === 'ai') setAiOpen(true)
            else openOverlay()
          }}>{copy.discard}</Button></AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
    <DesignPreview formId={formId} rev={data.draft.rev} definition={template.definition} copy={copy} language={language}
      downloadError={download.error} download={template.previous !== undefined && !changed &&
        <Button variant="secondary" disabled={download.busy} onClick={downloadPreview}>{copy.download}</Button>}
      values={scenario?.values} responseId={response?.id} settings={(locales.length > 1 || scenarios.length > 0 || canPickResponse) &&
        <div className="grid gap-3 border-b border-(--wf-color-border) px-5 py-3 sm:grid-cols-2">
          {locales.length > 1 && <Field label={copy.language}>{control => <Select triggerProps={control} value={language}
            options={locales.map(value => ({ value, label: languageName(value) }))} onValueChange={setLanguage} />}</Field>}
          {!response && scenarios.length > 0 && <Field label={copy.sample}>{control => <Select triggerProps={control} value={sample}
            options={[{ value: 'defaults', label: copy.defaults }, ...scenarios.map(entry => ({ value: 'scenario:' + entry.name, label: entry.name }))]}
            onValueChange={setSample} />}</Field>}
          {canPickResponse && <ResponsePreviewPicker formId={formId} locale={locale} response={response} select={setResponse} />}
        </div>} />
  </div>
}

function DesignPreview({ formId, rev, definition, copy, language, values, responseId, settings, download, downloadError }: {
  readonly formId: string; readonly rev: number; readonly definition: Record<string, unknown>
  readonly copy: (typeof labels)[keyof typeof labels]
  readonly language: string
  readonly values: PreviewScenario['values'] | undefined
  readonly responseId: string | undefined
  readonly settings: ReactNode
  readonly download: ReactNode
  readonly downloadError: unknown
}) {
  const client = useApi()
  const [latest, setPreview] = useState<{ readonly responseId: string | undefined; readonly result: Preview }>()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading')
  const [page, setPage] = useState(0)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setStatus('loading')
      const source = responseId ? { submissionId: responseId } : values ? { sampleValues: values } : {}
      void client.draftPrintPreview(formId, { rev, definition, locale: language, ...source }, controller.signal).then(result => {
        if (controller.signal.aborted) return
        setPreview({ responseId, result })
        setPage(previous => Math.min(previous, result.pages.length - 1))
        setStatus('ready')
      }, failure => {
        if (!controller.signal.aborted) setStatus(failure instanceof WrongformApiError && failure.code === 'plugin.unavailable' ? 'unavailable' : 'error')
      })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [attempt, client, definition, formId, language, responseId, rev, values])

  const preview = latest?.responseId === responseId ? latest?.result : undefined
  const pending = status === 'loading' || (status === 'ready' && !preview)
  const failed = status === 'error' || status === 'unavailable'
  const image = preview?.pages[page]
  const count = preview?.pages.length ?? 0
  const blob = useMemo(() => image ? new Blob([Uint8Array.from(atob(image.png), value => value.charCodeAt(0))], { type: 'image/png' }) : undefined, [image])
  return <section id="pdf-preview" aria-label={copy.preview} className="grid min-w-0 lg:sticky lg:top-[6.25rem] content-start self-start overflow-hidden rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface)">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--wf-color-border) px-5 py-4">
      <h2 className="m-0 text-base font-semibold">{copy.preview}</h2>
      <div className="flex flex-wrap items-center gap-2">
        {download}
        <Button variant="secondary" disabled={page === 0} onClick={() => setPage(current => current - 1)} aria-label={copy.previous}>‹</Button>
        <span className="min-w-12 text-center text-sm tabular-nums">{count ? `${page + 1} / ${count}` : '—'}</span>
        <Button variant="secondary" disabled={page + 1 >= count} onClick={() => setPage(current => current + 1)} aria-label={copy.next}>›</Button>
      </div>
    </div>
    {settings}
    {downloadError != null && <div className="p-4"><RequestError error={downloadError} /></div>}
    <div className="grid min-h-64 justify-items-center gap-3 bg-slate-100 p-4 sm:p-6 dark:bg-slate-950">
      {(pending || failed) && <div role="status" className="grid max-w-md content-center justify-items-center gap-3 text-center text-sm text-(--wf-color-muted)">
        {pending ? copy.working : status === 'unavailable' ? copy.noRenderer : copy.noPreview}
        {failed && <Button variant="secondary" onClick={() => retry(value => value + 1)}>{copy.retry}</Button>}
      </div>}
      {image && blob ? <div className="overflow-hidden rounded-sm border border-slate-200 bg-white shadow-xl shadow-slate-900/10"
        style={{ aspectRatio: image.widthPt + ' / ' + image.heightPt,
          width: `min(100%, 38rem, calc((100dvh - 11rem) * ${image.widthPt / image.heightPt}))` }}>
        <LocalImagePreview blob={blob} label={`${copy.page} ${image.page}`} className="block h-auto w-full" />
      </div> : pending && <Skeleton className="aspect-[210/297] w-full max-w-[36rem] rounded-sm" />}
    </div>
  </section>
}
