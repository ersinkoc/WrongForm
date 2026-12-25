import { changedResponseValues, createPublishedRendererEngine, DataSourceOptions, FormView, responseEditorSchema, useEngineSnapshot } from '@wrongform/renderer'
import type { FormViewProps, LoadFieldOptions } from '@wrongform/renderer'
import { WrongformApiError } from '@wrongform/sdk'
import type { FormSchema, Revision, SubmissionAnalysisPreview, SubmissionEditContext } from '@wrongform/sdk'
import { Button, Skeleton } from '@wrongform/ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { createAdminI18n, languageOf, useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { formResponseEditPath } from '../../router.js'
import { registerAdminDocumentScripts } from '../forms/admin-preview-scripts.js'
import type { ScriptDocumentScope } from '../forms/admin-preview-scripts.js'
import { loadSubmissionRuntime } from '../forms/builder-modules.js'
import { EditorStartupError, ScriptDocumentChanged, editorFailureMessage, editorStep } from '../forms/editor-recovery.js'

const uploads: FormViewProps['uploads'] = { async upload() { throw new Error('Submitted attachments are read only') } }
export type ExtractionReview = { readonly etag: string;
  readonly values: Extract<SubmissionAnalysisPreview, { kind: 'extract' }>['data']['values'] }

export interface TaskResponseDecision {
  readonly editableKeys: readonly string[]
  readonly canSubmit: boolean
  controls(busy: boolean): ReactNode
  submit(values: Record<string, unknown>, etag: string): Promise<void>
}

type EditorRuntime = Awaited<ReturnType<typeof loadSubmissionRuntime>>

export function ResponseValues({ id, onSaved, review, task, documentScope }: {
  readonly id: string; readonly onSaved: () => void; readonly review?: ExtractionReview; readonly task?: TaskResponseDecision
  readonly documentScope?: Pick<ScriptDocumentScope, 'formId' | 'tenantId'>
}) {
  const { t } = useMessages()
  const client = useApi()
  const formId = documentScope?.formId
  const tenantId = documentScope?.tenantId
  const read = useCallback(async (signal: AbortSignal) => {
    const record = await editorStep('form', request => client.submissionEditContext(id, request, { scriptStatus: true }), signal)
    const { usesTenantScripts, form } = record.value
    if (formId && form.id !== formId) throw new WrongformApiError(404, 'submissions.not_found')
    if (usesTenantScripts && (!formId || !tenantId)) return { kind: 'dedicated' as const, formId: form.id }
    const runtime = await editorStep('plugins', request => loadSubmissionRuntime(request, record.value.plugins), signal)
    if (!usesTenantScripts || !formId || !tenantId) return { kind: 'ready' as const, record, runtime }
    const sources = await editorStep('scripts', request => client.submissionEditFunctions(formId, id, form.versionId, request), signal)
    if (sources.versionId !== form.versionId || (!sources.scripts.length && !sources.validatorScripts?.length)) throw new ScriptDocumentChanged()
    const engineRegistry = await editorStep('scriptRuntime', request =>
      registerAdminDocumentScripts(runtime.engineRegistry, sources, { formId, tenantId, responseId: id }, request), signal)
    return { kind: 'ready' as const, record, runtime: { ...runtime, engineRegistry } }
  }, [client, id, formId, tenantId])
  const [resource, reload] = useResource(read)
  if (resource.kind === 'loading') return <div role="status" aria-label={t('app.loading')}><Skeleton className="h-28 rounded-2xl" /></div>
  if (resource.kind === 'error') {
    const { error } = resource
    const changed = error instanceof ScriptDocumentChanged || (formId && error instanceof WrongformApiError && error.status === 409)
    const startup = error instanceof EditorStartupError ? error : undefined
    const freshDocument = changed || startup?.step === 'scriptRuntime' || startup?.step === 'plugins'
    const message = changed ? 'inbox.reloadResponseEditor' : startup && editorFailureMessage(startup)
    return <div className="grid justify-items-start gap-2">
      {message ? <p role="alert">{t(message)}</p> : <RequestError error={error} />}
      <Button variant="secondary" onClick={freshDocument ? () => window.location.reload() : reload}>{t('app.retry')}</Button>
    </div>
  }
  if (resource.value.kind === 'dedicated') return task ? <p role="status">{t('inbox.responseFieldsUnavailable')}</p>
    : <a className="text-sm font-semibold" href={formResponseEditPath(resource.value.formId, id)}>{t('inbox.openResponseEditor')}</a>
  const { record, runtime } = resource.value
  return <PublishedEdit key={record.etag} id={id} record={record} runtime={runtime} onSaved={onSaved} onReload={reload} {...(review && { review })} {...(task && { task })} />
}

function PublishedEdit({ id, record, runtime, onSaved, onReload, review, task }: { readonly id: string; readonly record: Revision<SubmissionEditContext>;
  readonly runtime: EditorRuntime; readonly onSaved: () => void; readonly onReload: () => void; readonly review?: ExtractionReview; readonly task?: TaskResponseDecision }) {
  const { t } = useMessages()
  const context = record.value
  const keys = task?.editableKeys
  const schema = useMemo(() => responseEditorSchema(context.form.schema, context.lockedKeys, keys ? new Set(keys) : undefined), [context, keys])
  const { locale, timezone, nowAnchor } = context.session
  const renderer = useMemo(() => createPublishedRendererEngine(schema, runtime.engineRegistry, {
    now: nowAnchor, timezone, locale, form: { id: context.form.id, version: context.form.version, locale, title: context.form.title },
    link: { ...context.linkContext, device: context.linkContext.device ?? null }, session: { id: context.session.id, verified: { email: context.verified.email ?? null, phone: context.verified.phone ?? null } },
  }, context.values), [context, locale, nowAnchor, runtime, schema, timezone])
  if (!renderer.engine || renderer.hasUnavailableFields) return <div className="grid justify-items-start gap-2">
    <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('inbox.responseFieldsUnavailable')}</p>
    <Button variant="secondary" onClick={onReload}>{t('app.retry')}</Button>
  </div>
  return <ValuesForm id={id} record={record} runtime={runtime} schema={schema} engine={renderer.engine} onSaved={onSaved} onReload={onReload} {...(review && { review })} {...(task && { task })} />
}

function ValuesForm({ id, record, runtime, schema, engine, onSaved, onReload, review, task }: {
  readonly id: string
  readonly record: Revision<SubmissionEditContext>
  readonly runtime: EditorRuntime
  readonly schema: FormSchema
  readonly engine: FormViewProps['engine']
  readonly onSaved: () => void
  readonly onReload: () => void
  readonly review?: ExtractionReview
  readonly task?: TaskResponseDecision
}) {
  const { t } = useMessages()
  const client = useApi()
  const action = useAction()
  const form = useRef<HTMLFormElement>(null)
  const original = useRef(engine.getState().values)
  const pendingReview = useRef(review)
  const [reviewMessage, setReviewMessage] = useState<Message>()
  const current = useEngineSnapshot(engine).values
  const [queries, setQueries] = useState<ReadonlyMap<string, string>>(() => new Map())
  const searchDatasetOptions = useCallback<NonNullable<FormViewProps['searchDatasetOptions']>>((path, query) => {
    const key = JSON.stringify(path)
    setQueries(previous => (previous.get(key) ?? '') === query ? previous : new Map(previous).set(key, query))
  }, [])
  const loadOptions = useCallback<LoadFieldOptions>((path, request, signal) =>
    client.submissionEditOptions(id, { path, q: request.kind === 'dataset' ? request.q : '', values: engine.getState().values }, record.etag, signal),
  [client, id, engine, record.etag])
  const dataSource: FormViewProps['dataSource'] = (_source, _params, path) =>
    client.submissionEditOptions(id, { path, q: '', values: engine.getState().values }, record.etag)
  const { locale } = record.value.session
  const messages = useMemo(() => createAdminI18n(languageOf(locale)), [locale])
  const translate: FormViewProps['t'] = (key, parameters) => {
    const values = Object.fromEntries(Object.entries(parameters ?? {}).flatMap(([name, value]) =>
      typeof value === 'string' || typeof value === 'number' ? [[name, value] as const] : []))
    return runtime.messages.get(locale)?.get(key) ?? messages.t(key as Message, values)
  }
  const values = changedResponseValues(original.current, current)
  const changed = Object.keys(values).length > 0
  const canSubmit = task ? task.canSubmit : changed
  const error = action.error instanceof WrongformApiError ? action.error : undefined
  const issues = error?.issues
  const stale = error?.code === 'conflict.stale'
  useEffect(() => {
    if (issues?.length) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [issues])

  useEffect(() => {
    const proposal = pendingReview.current
    pendingReview.current = undefined
    if (!proposal) return
    if (proposal.etag !== record.etag) {
      setReviewMessage('inbox.analysisReviewStale')
      return
    }
    let loaded = false
    for (const node of Object.values(schema.nodes)) {
      if (node.kind !== 'field' || !Object.hasOwn(proposal.values, node.key)) continue
      const state = engine.getState().nodes.get(node.id)
      if (!state?.visible || !state.enabled || state.readonly) continue
      if (engine.setValue([node.key], proposal.values[node.key]).values.length) loaded = true
    }
    setReviewMessage(loaded ? 'inbox.analysisReviewLoaded' : 'inbox.analysisReviewEmpty')
  }, [engine, record.etag, schema])

  return <form ref={form} noValidate aria-busy={action.busy} className="grid min-w-0 gap-4" onSubmit={event => {
    event.preventDefault()
    if (!canSubmit || stale) return
    void action.run(async () => {
      if (task) await task.submit(values, record.etag)
      else await client.updateSubmission(id, { values }, record.etag)
      onSaved()
    })
  }}>
    {reviewMessage && <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm">{t(reviewMessage)}</p>}
    <fieldset disabled={action.busy} className="m-0 min-w-0 border-0 p-0">
      <FormView mode="fill" schema={schema} engine={engine} registry={runtime.fieldRegistry} pageIds={schema.pages.map(page => page.id)}
        uploads={uploads} dataSource={dataSource} searchDatasetOptions={searchDatasetOptions} locale={locale} t={translate}
        renderFieldEnd={({ path }) => engine.getOptionsRequest(path) && !record.value.lockedKeys.some(key => key === path[0])
          && (!task || task.editableKeys.some(key => key === path[0]))
          ? <DataSourceOptions engine={engine} path={path} loadOptions={loadOptions} t={translate} query={queries.get(JSON.stringify(path)) ?? ''} />
          : null}
        {...(issues?.length && { submissionIssues: issues })} />
    </fieldset>
    {task?.controls(action.busy)}
    {stale ? <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t('inbox.responseStale')}</p> : <RequestError error={action.error} />}
    <div className="sticky bottom-0 z-1 flex flex-wrap justify-end gap-2 border-t border-(--wf-color-border) bg-(--wf-color-surface) py-3">
      {stale && <Button variant="secondary" disabled={action.busy} onClick={onReload}>{t('inbox.reloadResponse')}</Button>}
      <Button type="submit" disabled={action.busy || !canSubmit || stale}>{t(task ? 'workflows.confirmDecision' : 'settings.save')}</Button>
    </div>
  </form>
}
