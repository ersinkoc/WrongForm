import { changedResponseValues, createPublishedRendererEngine, DataSourceOptions, FormView, responseEditorSchema, useEngineSnapshot } from '@wrongform/renderer'
import type { FormViewProps, LoadFieldOptions } from '@wrongform/renderer'
import { createRespondentClient, localeDirection, WrongformApiError } from '@wrongform/sdk'
import { Button, DirectionProvider, formattingLocale } from '@wrongform/ui'
import { Suspense, use, useCallback, useEffect, useRef, useState } from 'react'
import { focusFirstInvalid } from './focus-field.js'
import { registerPublishedRuntime } from './published-form.js'
import { RemoteFieldValidation } from './remote-field-validation.js'
import type { LoadRemoteField } from './remote-field-validation.js'
import { createRuntimeTranslation } from './runtime-messages.js'

const uploads: FormViewProps['uploads'] = { async upload() { throw new Error('Submitted attachments are read only') } }

export function readResponseEditToken(path: string) {
  return /^\/e\/([A-Za-z0-9_-]{43})$/u.exec(path)?.[1]
}

const client = createRespondentClient()

export async function beginResponseEdit(token: string) {
  try {
    const { value, etag } = await client.readEdit(token)
    const { form, session, lockedKeys, linkContext, verified } = value
    const runtime = await registerPublishedRuntime(value.plugins)
    const schema = responseEditorSchema(form.schema, lockedKeys)
    const { locale, timezone, nowAnchor } = session
    const remoteValidators = new Set(value.remoteValidators)
    const view = createPublishedRendererEngine(schema, { ...runtime.engineRegistry, remoteValidators }, {
      now: nowAnchor, timezone, locale, form: { id: form.id, version: form.version, locale, title: form.title },
      link: linkContext, session: { id: session.id, verified: { email: verified.email ?? null, phone: verified.phone ?? null } },
    }, value.values)
    if (!view.engine || view.hasUnavailableFields) return { kind: 'unavailable' } as const
    return { kind: 'ready', view: { engine: view.engine, schema, runtime, value, etag, remoteValidators,
      t: createRuntimeTranslation(locale, runtime.messages, {}) } } as const
  } catch (error) {
    return { kind: error instanceof WrongformApiError && error.status === 401 ? 'expired' : 'unavailable' } as const
  }
}

type Edited = Extract<Awaited<ReturnType<typeof beginResponseEdit>>, { kind: 'ready' }>['view']
type Start = ReturnType<typeof beginResponseEdit>
const shellClass = 'mx-auto box-border grid min-h-dvh w-full max-w-3xl content-start gap-5 px-4 py-8 sm:px-8 sm:py-12'
const cardClass = 'grid min-w-0 gap-4 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 shadow-sm sm:p-8'

export function ResponseEditShell({ token, started }: { readonly token: string; readonly started: Start }) {
  const [request, setRequest] = useState(started)
  const t = createRuntimeTranslation(document.documentElement.lang, new Map(), {})
  function reload() { setRequest(beginResponseEdit(token)) }
  return <Suspense fallback={<main className={shellClass}><p role="status">{t('edit.loading')}</p></main>}>
    <EditPage token={token} request={request} t={t} reload={reload} />
  </Suspense>
}

function EditPage({ token, request, t, reload }: { readonly token: string; readonly request: Start;
  readonly t: FormViewProps['t']; readonly reload: () => void }) {
  const state = use(request)
  if (state.kind !== 'ready') return <main className={shellClass}>
    <section className={cardClass}>
      <h1 className="m-0 text-2xl font-semibold">{t(state.kind === 'expired' ? 'edit.expired' : 'edit.unavailable')}</h1>
      {state.kind === 'unavailable' && <Button className="justify-self-start" variant="secondary" onClick={reload}>{t('edit.retry')}</Button>}
    </section>
  </main>
  return <EditFields key={state.view.etag} token={token} view={state.view} reload={reload} />
}

function EditFields({ token, view, reload }: { readonly token: string; readonly view: Edited; readonly reload: () => void }) {
  const { engine, schema, runtime, t, value, remoteValidators } = view
  const { locale, timezone } = value.session
  const panel = useRef<HTMLFormElement>(null)
  const active = useRef<AbortController | null>(null)
  const current = useEngineSnapshot(engine).values
  const [original, setOriginal] = useState(() => engine.getState().values)
  const [etag, setRevision] = useState(view.etag)
  const [queries, setQueries] = useState<ReadonlyMap<string, string>>(() => new Map())
  const searchDatasetOptions = useCallback<NonNullable<FormViewProps['searchDatasetOptions']>>((path, query) => {
    const key = JSON.stringify(path)
    setQueries(previous => (previous.get(key) ?? '') === query ? previous : new Map(previous).set(key, query))
  }, [])
  const loadOptions = useCallback<LoadFieldOptions>((path, request, signal) =>
    client.editOptions(token, { path, q: request.kind === 'dataset' ? request.q : '', values: engine.getState().values }, etag, signal),
  [token, etag, engine])
  const loadRemote = useCallback<LoadRemoteField>(({ validatorId, path }, signal) =>
    client.validateEditField(token, { validatorId, path, values: engine.getState().values }, etag, signal), [token, etag, engine])
  const dataSource: FormViewProps['dataSource'] = (_source, _params, path) =>
    client.editOptions(token, { path, q: '', values: engine.getState().values }, etag)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [failure, setFailure] = useState<WrongformApiError | Error | null>(null)
  const changes = changedResponseValues(original, current)
  const dirty = Object.keys(changes).length > 0
  const issue = failure instanceof WrongformApiError ? failure : undefined
  const stale = issue?.code === 'conflict.stale'
  const expired = issue?.status === 401
  const issues = issue?.issues
  const direction = localeDirection(locale)
  const expires = new Intl.DateTimeFormat(formattingLocale(locale), { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(value.expiresAt))

  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => { if (issues?.length) focusFirstInvalid(panel.current) }, [issues])

  async function save() {
    if (active.current || !dirty || stale || expired) return
    const operation = new AbortController()
    active.current = operation
    setBusy(true)
    setFailure(null)
    setSaved(false)
    try {
      const result = await client.saveEdit(token, changes, etag, operation.signal)
      if (operation.signal.aborted) return
      setRevision(result.etag)
      setOriginal(current)
      setSaved(true)
    } catch (error) {
      if (!operation.signal.aborted) setFailure(error instanceof Error ? error : new Error('Response could not be saved'))
    } finally {
      active.current = null
      if (!operation.signal.aborted) setBusy(false)
    }
  }

  return <DirectionProvider dir={direction}>
    <main className={shellClass} lang={locale} dir={direction}>
      <header className="grid gap-1">
        <h1 className="m-0 text-3xl font-semibold tracking-tight wrap-anywhere sm:text-4xl">{t('edit.title')}</h1>
        <p className="m-0 text-base wrap-anywhere text-(--wf-color-muted)">{value.form.title}</p>
      </header>
      <form ref={panel} className={cardClass} tabIndex={-1} noValidate aria-busy={busy} onSubmit={event => {
        event.preventDefault()
        void save()
      }}>
        <p className="m-0 text-sm text-(--wf-color-muted)">{t('edit.expires', { date: expires })}</p>
        <fieldset disabled={busy || expired} className="m-0 min-w-0 border-0 p-0">
          <FormView mode="fill" schema={schema} engine={engine} registry={runtime.fieldRegistry} pageIds={schema.pages.map(page => page.id)}
            uploads={uploads} dataSource={dataSource} searchDatasetOptions={searchDatasetOptions} locale={locale} t={t}
            renderFieldEnd={({ node, path }) => {
              if (value.lockedKeys.some(key => key === path[0])) return null
              const remoteRules = new Set((node.validations ?? []).map(rule => rule.id).filter(id => remoteValidators.has(id)))
              return <>
                {engine.getOptionsRequest(path) && <DataSourceOptions engine={engine} path={path} loadOptions={loadOptions}
                  t={t} query={queries.get(JSON.stringify(path)) ?? ''} />}
                {[...remoteRules].map(id => <RemoteFieldValidation key={id} engine={engine} path={path} validatorId={id} load={loadRemote} t={t} />)}
              </>
            }}
            {...(issues?.length && { submissionIssues: issues })} />
        </fieldset>
        {failure && <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">
          {t(expired ? 'edit.expired' : stale ? 'edit.stale' : issues?.length ? 'edit.fixIssues' : 'edit.failed')}
        </p>}
        {saved && !dirty && <p className="m-0 rounded-lg bg-(--wf-color-success)/10 px-3 py-2 text-sm" role="status">{t('edit.saved')}</p>}
        <div className="sticky bottom-0 z-1 flex flex-wrap justify-end gap-2 border-t border-(--wf-color-border) bg-(--wf-color-surface) py-3">
          {stale && <Button variant="secondary" onClick={reload}>{t('edit.reload')}</Button>}
          <Button type="submit" disabled={!dirty || busy || stale || expired}
            onPointerDown={event => {
              // Keep a blur-triggered field message from moving the submit target during the click.
              if (event.button === 0) event.preventDefault()
            }}>{t(busy ? 'edit.saving' : 'edit.save')}</Button>
        </div>
      </form>
    </main>
  </DirectionProvider>
}
