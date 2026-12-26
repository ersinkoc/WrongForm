import { createHttpBuilderTransport, createPreviewUploads, PreviewFlow } from '@wrongform/builder-react'
import { createDesignEngine } from '@wrongform/renderer'
import { WrongformApiError } from '@wrongform/sdk'
import { Button, Card, Select } from '@wrongform/ui'
import { useCallback, useMemo, useState } from 'react'
import '@wrongform/builder-react/styles.css'
import '@wrongform/renderer/styles.css'
import { RequestError, useActiveTenantId, useApi, useResource } from '../../api.js'
import { createAdminI18n, languageOf, useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { formBuilderPath, formBuilderPreviewPattern, matchPath, useRoute } from '../../router.js'
import { registerAdminDocumentScripts } from './admin-preview-scripts.js'
import { loadBuilderModules } from './builder-modules.js'
import { EditorLoading } from './editor-loading.js'
import { EditorRecovery, EditorStartupError, ScriptDocumentChanged, editorStep } from './editor-recovery.js'

const noData = async () => []

type AdminPreview = Awaited<ReturnType<typeof loadPreview>>

async function loadPreview(client: ReturnType<typeof useApi>, id: string, tenantId: string, signal: AbortSignal) {
  const transport = createHttpBuilderTransport({ tenantId, formId: id })
  const [form, draft, modules] = await Promise.all([
    editorStep('form', request => client.form(id, request), signal), editorStep('draft', request => transport.getDraft(request), signal),
    editorStep('plugins', request => loadBuilderModules(request, id, tenantId), signal),
  ])
  if (!draft.success) {
    const { error } = draft
    throw error.code === 'request_failed' ? new WrongformApiError(error.status, error.apiCode, error.requestId) : new EditorStartupError('draft')
  }
  const { schema, rev } = draft.data
  const result = await editorStep('scripts', request => client.draftPreviewFunctions(id, rev, request), signal)
  if (result.rev !== rev) throw new ScriptDocumentChanged()
  signal.throwIfAborted()
  const engineRegistry = await editorStep('scriptRuntime', request =>
    registerAdminDocumentScripts(modules.engineRegistry, result, { formId: id, tenantId }, request), signal)
  return { schema, title: form.value.title, modules, engineRegistry }
}

export default function FormBuilderPreview() {
  const { pathname } = useRoute()
  const id = matchPath(formBuilderPreviewPattern, pathname)?.formId
  const tenantId = useActiveTenantId()
  return id && tenantId ? <PreviewRoute key={`${tenantId}/${id}`} id={id} tenantId={tenantId} /> : null
}

function PreviewRoute({ id, tenantId }: { readonly id: string; readonly tenantId: string }) {
  const client = useApi()
  const { t } = useMessages()
  const load = useCallback((signal: AbortSignal) => loadPreview(client, id, tenantId, signal), [client, id, tenantId])
  const [state, retry] = useResource(load)
  if (state.kind === 'loading') return <EditorLoading formId={id} />
  if (state.kind === 'ready') return <PreviewForm id={id} preview={state.value} />
  const error = state.error
  const changed = error instanceof ScriptDocumentChanged || (error instanceof WrongformApiError && error.status === 409)
  if (!changed && !(error instanceof WrongformApiError)) return <EditorRecovery formId={id} error={error} />
  return <main className="mx-auto grid min-h-dvh max-w-lg content-center px-4 py-8">
    <Card className="grid gap-4">
      {changed ? <p role="alert">{t('builder.reloadFullPreview')}</p> : <RequestError error={error} />}
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={changed ? () => window.location.reload() : retry}>{t('app.retry')}</Button>
        <a href={formBuilderPath(id)}>{t('builder.backToEditor')}</a>
      </div>
    </Card>
  </main>
}

function PreviewForm({ id, preview }: { readonly id: string; readonly preview: AdminPreview }) {
  const { t } = useMessages()
  const { schema, title, modules, engineRegistry } = preview
  const [requestedLocale, setLocale] = useState(schema.settings.defaultLocale)
  const [run, setRun] = useState(0)
  const locale = schema.settings.locales.includes(requestedLocale) ? requestedLocale : schema.settings.defaultLocale
  const { engine, uploads, translate } = useMemo(() => {
    const language = languageOf(locale)
    const i18n = createAdminI18n(language)
    const engine = createDesignEngine(schema, engineRegistry, {
      locale, now: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    })
    return { engine, uploads: createPreviewUploads(), translate(key: string, parameters?: Readonly<Record<string, unknown>>) {
      const values = Object.fromEntries(Object.entries(parameters ?? {}).flatMap(([name, value]) =>
        typeof value === 'string' || typeof value === 'number' ? [[name, value] as const] : []))
      return modules.messages.get(locale)?.get(key) ?? modules.messages.get(language)?.get(key) ?? i18n.t(key as Message, values)
    } }
  }, [schema, locale, engineRegistry, modules, run])
  const client = useApi()
  return <main className="min-h-dvh bg-(--wf-color-background)">
    <header className="border-b border-(--wf-color-border) bg-(--wf-color-surface)">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-2.5 sm:px-8">
        <a className="text-sm font-semibold" href={formBuilderPath(id)}>{t('builder.backToEditor')}</a>
        <div className="flex items-center gap-2">
          {schema.settings.locales.length > 1 && <div className="w-24"><Select value={locale} onValueChange={setLocale}
            triggerProps={{ 'aria-label': t('builder.previewLanguage') }}
            options={schema.settings.locales.map(value => ({ value, label: value }))} /></div>}
          <Button variant="secondary" className="flex-none" onClick={() => setRun(run + 1)}>{t('builder.resetPreview')}</Button>
        </div>
      </div>
    </header>
    <section className="mx-auto grid max-w-3xl gap-4 px-4 py-8 sm:px-8 sm:py-12" aria-label={t('builder.preview')}>
      <h1 className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">{title}</h1>
      <Card className="p-4 sm:p-8">
        {engine ? <PreviewFlow key={run} schema={schema} engine={engine} registry={modules.fieldRegistry} locale={locale}
          t={translate} uploads={uploads} dataSource={noData} loadMedia={(fileId, signal) => client.previewFormMedia(id, fileId, signal)} />
          : <p role="alert">{t('builder.previewFailed')}</p>}
      </Card>
    </section>
  </main>
}
