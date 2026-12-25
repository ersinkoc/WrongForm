import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { v } from '@oxog/vld'
import type { PluginSetup, RuntimeContext } from '@wrongform/plugin-sdk/client'
import { createPublishedRendererEngine, createRuntimeRegistry, DataSourceOptions, FormMediaView, FormView, pageTimeLimits, shuffleForm } from '@wrongform/renderer'
import type { FormViewProps, LoadFieldOptions } from '@wrongform/renderer'
import { createRespondentClient } from '@wrongform/sdk/respondent'
import { Button, LocalImagePreview } from '@wrongform/ui'
import type { FormSchema, RespondentBootstrap, RespondentVerification } from '@wrongform/sdk'
import { privacyRestricted, useRespondentAnalytics } from './analytics.js'
import { captureDraft } from './draft-snapshot.js'
import { DraftStatusBar } from './draft-runtime.js'
import type { DraftSession } from './draft-runtime.js'
import { createRespondentUploads } from './respondent-uploads.js'
import { createRuntimeTranslation } from './runtime-messages.js'
import { useEmbeddedFormEvents } from './embed-events.js'
import { FieldVerification } from './field-verification.js'
import { focusFirstInvalid } from './focus-field.js'
import { useFormSubmission } from './form-submission.js'
import { PaymentCheckout } from './payment-checkout.js'
import { SubmissionReceipt } from './submission-receipt.js'
import { RemoteFieldValidation } from './remote-field-validation.js'
import type { LoadRemoteField } from './remote-field-validation.js'
import { createQuestionTimer, TimeLeft, useTimeLimits } from './time-limits.js'
import { Wizard } from './wizard.js'

const importMap = v.object({ imports: v.record(v.string()), integrity: v.record(v.string()) })
const themeMediaSchema = v.strictObject({ logoFileId: v.string().exactOptional(), backgroundFileId: v.string().exactOptional() })
const runtimeModule = v.object({ default: v.custom<PluginSetup<RuntimeContext>>(value => typeof value === 'function') })
type PageId = FormSchema['pages'][number]['id']
function lockedSchema(schema: FormSchema, keys: readonly string[]): FormSchema {
  const locked = new Set(keys)
  if (locked.size === 0) return schema
  return { ...schema, nodes: Object.fromEntries(Object.entries(schema.nodes).map(([id, node]) => [
    id, 'key' in node && locked.has(node.key) ? { ...node, logic: { ...node.logic, readonly: true } } : node,
  ])) }
}

export async function registerPublishedRuntime(plugins: RespondentBootstrap['registry']['plugins'],
  tenantScripts: RespondentBootstrap['registry']['tenantScripts'] = [],
  tenantValidatorScripts: RespondentBootstrap['registry']['tenantValidatorScripts'] = [], checkAvailability = false) {
  const script = document.querySelector<HTMLScriptElement>('script[type="importmap"]')
  const map = importMap.parse(JSON.parse(script?.textContent ?? '{}'))
  const modules = plugins.map(plugin => {
    const specifier = '@wrongform/plugin-' + plugin.id + '/runtime'
    if (map.imports[specifier] !== plugin.runtimeUrl || map.integrity[plugin.runtimeUrl] !== plugin.integrity) {
      throw new Error('The published runtime package is missing from this document')
    }
    return { specifier, plugin }
  })
  if (checkAvailability) await Promise.all(modules.map(async ({ plugin }) => {
    if (!(await fetch(plugin.runtimeUrl, {
      method: 'HEAD', credentials: 'omit', cache: 'no-store', redirect: 'error',
    })).ok) throw new Error('The published runtime package is unavailable')
  }))
  const entries = await Promise.all(modules.map(async ({ specifier, plugin }) => {
    const module: unknown = await import(/* @vite-ignore */ specifier)
    return { pluginId: plugin.id, setup: runtimeModule.parse(module).default }
  }))
  const registry = await createRuntimeRegistry(entries)
  if (tenantScripts.length === 0 && tenantValidatorScripts.length === 0) return registry

  const { createTenantExpressionFunctions, createTenantScriptEvaluator, createTenantValidators } = await import('@wrongform/script-sandbox')
  const evaluate = await createTenantScriptEvaluator()
  const functions = new Map(registry.engineRegistry.functions)
  for (const [name, definition] of createTenantExpressionFunctions(tenantScripts, evaluate)) {
    if (functions.has(name)) throw new Error('The published form has duplicate functions')
    functions.set(name, definition)
  }
  const validators = new Map(registry.engineRegistry.validators)
  for (const [id, validator] of createTenantValidators(tenantValidatorScripts, evaluate)) {
    if (validators.has(id)) throw new Error('The published form has duplicate validators')
    validators.set(id, validator)
  }
  return { ...registry, engineRegistry: { ...registry.engineRegistry, functions, validators } }
}

type PublishedRegistry = Awaited<ReturnType<typeof registerPublishedRuntime>>

function createPublishedForm(bootstrap: RespondentBootstrap, registry: PublishedRegistry) {
  const { fieldRegistry, engineRegistry, messages } = registry
  const { locale, timezone, nowAnchor, id } = bootstrap.session
  const schema = shuffleForm(lockedSchema(bootstrap.form.schema, bootstrap.lockedKeys), id)
  const remoteValidators = new Set(bootstrap.registry.remoteValidators)
  const hasOptionSources = Object.values(schema.nodes).some(node => {
    const source = node.props.optionsSource
    return source !== null && typeof source === 'object' && 'kind' in source && (source.kind === 'dataSource' || source.kind === 'dataset')
  })
  const initialPage = schema.pages.find(page => page.id === bootstrap.draft?.pageId)?.id
  const { wizard } = schema.settings
  // The time limit must be able to leave a page with missing answers. The wizard checks the page itself on "next".
  const engineSchema = wizard && pageTimeLimits(schema).size > 0
    ? { ...schema, settings: { ...schema.settings, wizard: { ...wizard, validateOnNext: false } } } : schema
  const { engine, hasUnavailableFields } = createPublishedRendererEngine(engineSchema, { ...engineRegistry, remoteValidators }, {
    now: nowAnchor, timezone, locale, form: { id: bootstrap.form.id, version: bootstrap.form.version, locale, title: bootstrap.form.title },
    link: { ...bootstrap.linkContext, device: bootstrap.linkContext.device ?? null }, session: { id, verified: { email: bootstrap.verified.email ?? null, phone: bootstrap.verified.phone ?? null } },
  }, bootstrap.draft?.values ?? bootstrap.initialValues, initialPage)
  if (!engine) throw new Error('The published form dependencies are unavailable')
  const t = createRuntimeTranslation(locale, messages, bootstrap.messages)
  return { schema, engine, fieldRegistry, locale, t, hasUnavailableFields, bootstrap, registry, remoteValidators, hasOptionSources }
}

export async function loadPublishedForm(bootstrap: RespondentBootstrap, checkAvailability = false) {
  const { plugins, tenantScripts, tenantValidatorScripts } = bootstrap.registry
  return createPublishedForm(bootstrap, await registerPublishedRuntime(plugins, tenantScripts, tenantValidatorScripts, checkAvailability))
}

export type PublishedForm = ReturnType<typeof createPublishedForm>

export function applyPublishedLocale(form: PublishedForm, bootstrap: RespondentBootstrap): PublishedForm {
  const draft = captureDraft(form.engine)
  const { bootstrap: current } = form
  const verified = { ...current.verified, ...bootstrap.verified }
  const initialValues = { ...current.initialValues, ...bootstrap.initialValues }
  const lockedKeys = [...new Set([...current.lockedKeys, ...bootstrap.lockedKeys])]
  const lockedValues = Object.fromEntries(Object.entries(initialValues).filter(([key]) => lockedKeys.includes(key)))
  return createPublishedForm({ ...bootstrap, verified, initialValues, lockedKeys,
    draft: { ...draft, values: { ...draft.values, ...lockedValues } },
  }, form.registry)
}

export function applyVerifiedField(form: PublishedForm, result: RespondentVerification): PublishedForm {
  const { bootstrap, registry, schema } = form
  const draft = captureDraft(form.engine)
  const verified = { ...bootstrap.verified, ...result.verified }
  const confirmedValues = Object.fromEntries((['email', 'phone'] as const).flatMap(channel => {
    const field = schema.settings.verification?.[channel]?.nodeKey
    const value = verified[channel]
    return field && value !== undefined ? [[field, value] as const] : []
  }))
  return createPublishedForm({
    ...bootstrap,
    verified,
    initialValues: { ...bootstrap.initialValues, ...confirmedValues },
    lockedKeys: [...new Set([...bootstrap.lockedKeys, ...Object.keys(confirmedValues)])],
    draft: { ...draft, values: { ...draft.values, ...confirmedValues } },
  }, registry)
}

export function PublishedFields({ form, title, languageControl, session, onVerified }: {
  readonly form: PublishedForm
  readonly title: string
  readonly languageControl: ReactNode
  readonly session: DraftSession
  readonly onVerified: (result: RespondentVerification) => void
}) {
  const analytics = useRespondentAnalytics(form, session)
  const { timing } = form.schema.settings
  const questionTimer = useMemo(() => timing?.trackQuestions && !privacyRestricted() ? createQuestionTimer(form.schema) : undefined, [form.schema, timing])
  const [page, setPage] = useState<PageId>()
  const [finished, setFinished] = useState(false)
  const time = useTimeLimits(form, session, page, !finished)
  const onTimeout = timing?.onTimeout ?? 'submit'
  const submitNow = time.formExpired && onTimeout === 'submit'
  const submission = useFormSubmission(form, session, { accepted: analytics?.submit, prepare: time.flush, questionMs: questionTimer?.read, timeUp: submitNow })
  const panel = useRef<HTMLDivElement>(null)
  const [focus, setFocus] = useState(0)
  useLayoutEffect(() => { if (focus > 0) focusFirstInvalid(panel.current) }, [focus])
  const pending = submission.state.kind === 'pending'
  const unconfirmedPayment = submission.state.kind === 'failed' && submission.state.message === 'payment.unconfirmed'
  const accepted = submission.state.kind === 'accepted' ? submission.state.receipt : undefined
  if (accepted && !finished) setFinished(true)
  const selectAnalyticsPage = analytics?.selectPage
  const openPage = useCallback((opened: PageId | undefined) => {
    setPage(opened)
    selectAnalyticsPage?.(opened)
    questionTimer?.openPage(opened)
  }, [selectAnalyticsPage, questionTimer])
  useEffect(() => {
    if (!questionTimer) return
    const change = () => questionTimer.visibility(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [questionTimer])
  const blocked = time.formExpired && onTimeout === 'block' && !pending
  useEmbeddedFormEvents(form.engine, accepted)
  const label = form.schema.submit.buttonLabel && form.engine.interpolate(form.schema.submit.buttonLabel).trim()
  const submitLabel = pending ? form.t('submit.sending') : submission.correctingPayment ? form.t('payment.send')
    : submission.checkoutPending ? form.t('payment.retryCheckout') : submission.state.kind === 'failed' && submission.state.message === 'submit.failed'
      ? form.t('submit.retry') : label || form.t('submit.send')

  function sendSinglePage() {
    void submission.send().then(path => { if (path) setFocus(previous => previous + 1) })
  }
  const single = form.schema.settings.mode !== 'wizard'
  const autoSend = useEffectEvent(() => { if (!pending && !checkout) sendSinglePage() })
  useEffect(() => { if (submitNow && single) autoSend() }, [submitNow, single])
  const checkout = submission.checkout
  const renderCheckout = checkout && ((send: () => void) => <PaymentCheckout checkout={checkout}
    locale={form.locale} t={form.t} pending={pending} unconfirmed={unconfirmedPayment}
    send={send} reviewAnswers={submission.reviewAnswers} />)

  const verification = form.schema.settings.verification
  const attachments = useMemo(() => createRespondentUploads({ id: session.id, token: session.token }), [session.id, session.token])
  const respondent = useMemo(() => createRespondentClient(), [])
  const loadMedia = useCallback<NonNullable<FormViewProps['loadMedia']>>(
    (fileId, signal) => respondent.previewMedia(session.id, session.token, fileId, signal), [respondent, session.id, session.token],
  )
  const { id, token } = session
  const mapInfo = form.bootstrap.map
  const map = useMemo<FormViewProps['map']>(() => mapInfo && {
    attribution: mapInfo.attribution, maxZoom: mapInfo.maxZoom,
    tile: (tile, signal) => respondent.readMapTile(id, token, tile, signal),
    ...(mapInfo.search && { search: (text, signal) => respondent.searchMap(id, token, text, signal) }),
  }, [mapInfo, respondent, id, token])
  const loadRemote = useCallback<LoadRemoteField>(({ validatorId, path, params }, signal) =>
    respondent.validateRemote(id, token, { validatorId, path, params }, signal), [respondent, id, token])
  const loadOptions = useCallback<LoadFieldOptions>((path, request, signal) => request.kind === 'dataset'
    ? respondent.searchDatasetOptions(id, token, { path, q: request.q, values: request.values }, signal)
    : respondent.readOptions(id, token, request.id, path, request.params, signal), [respondent, id, token])
  const [queries, setQueries] = useState<ReadonlyMap<string, string>>(() => new Map())
  const searchDatasetOptions = useCallback<NonNullable<FormViewProps['searchDatasetOptions']>>((path, value) => {
    const key = JSON.stringify(path)
    setQueries(previous => (previous.get(key) ?? '') === value ? previous : new Map(previous).set(key, value))
  }, [])
  const dataSource: FormViewProps['dataSource'] = (id, params, path) => respondent.readOptions(session.id, session.token, id, path, params)
  const view: Omit<FormViewProps, 'mode'> = {
    schema: form.schema, engine: form.engine, locale: form.locale, registry: form.fieldRegistry, t: form.t, uploads: attachments.uploads, uploadsForField: attachments.forField, dataSource, loadMedia, searchDatasetOptions,
    ...(map && { map }),
    ...((questionTimer || (analytics && !analytics.restricted)) && { observeFieldFocus(change) {
      questionTimer?.observe(change)
      if (analytics && !analytics.restricted) analytics.observeFocus(change)
    } }),
    ...(submission.state.kind === 'issues' && { submissionIssues: submission.state.issues }),
    ...(!form.hasUnavailableFields && (form.remoteValidators.size > 0 || form.hasOptionSources || verification) && { renderFieldEnd({ node, value, path, inputId }) {
      const email = path.length === 1 && verification?.email?.nodeKey === node.key
      const phone = path.length === 1 && verification?.phone?.nodeKey === node.key
      const channel = email ? 'email' : 'phone'
      const remoteRules = (node.validations ?? []).map(rule => rule.id).filter(id => form.remoteValidators.has(id))
      const source = form.engine.getOptionsRequest(path)
      return <>
        {source && <DataSourceOptions engine={form.engine} path={path} loadOptions={loadOptions} t={form.t} query={queries.get(JSON.stringify(path)) ?? ''} />}
        {[...new Set(remoteRules)].map(id =>
          <RemoteFieldValidation key={id} engine={form.engine} path={path} validatorId={id} load={loadRemote} t={form.t} />)}
        {email !== phone && <FieldVerification inputId={inputId} channel={channel} value={typeof value === 'string' ? value : ''}
          verified={form.bootstrap.verified[channel] !== undefined} session={session} t={form.t} onVerified={onVerified} />}
      </>
    } }),
  }
  const headingControl = document.getElementById('wf-runtime-language')
  const media = themeMediaSchema.safeParse(form.bootstrap.theme.media).data
  return <main onClickCapture={analytics?.interact} className="wf-form wf-respondent-form relative isolate grid gap-5 px-4 py-8 sm:px-8 sm:py-12">
    {media?.backgroundFileId && <FormMediaView key={'background:' + media.backgroundFileId}
      id={media.backgroundFileId} load={loadMedia} t={form.t} edit={false} quiet>
      {blob => <div data-wf-theme-image="background" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-xl">
        <LocalImagePreview blob={blob} className="size-full object-cover" />
      </div>}
    </FormMediaView>}
    {headingControl ? createPortal(accepted || submission.checkout ? null : languageControl, headingControl) : <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <h1 className="m-0 min-w-0 flex-1 basis-52 text-3xl font-semibold tracking-tight wrap-anywhere sm:text-4xl">{title}</h1>
      {!accepted && !submission.checkout && languageControl}
    </header>}
    {media?.logoFileId && <FormMediaView key={'logo:' + media.logoFileId}
      id={media.logoFileId} load={loadMedia} t={form.t} edit={false} quiet>
      {blob => <div data-wf-theme-image="logo"><LocalImagePreview blob={blob} className="h-auto max-h-16 w-auto max-w-full object-contain" /></div>}
    </FormMediaView>}
    {accepted ? <SubmissionReceipt receipt={accepted} session={session} t={form.t} /> : blocked ? <p role="alert"
      className="m-0 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4">{form.t('time.expired.block')}</p> : <>
      <TimeLeft schema={form.schema} page={page} formLeft={time.formLeft} pageLeft={time.pageLeft} t={form.t} />
      {time.formExpired && !pending && <p role="alert" className="m-0 text-sm font-medium text-(--wf-color-danger)">{form.t(`time.expired.${onTimeout}`)}</p>}
      {form.schema.settings.antiAbuse.honeypot && <input ref={submission.honeypot} name="website" type="text" tabIndex={-1}
        aria-hidden="true" autoComplete="off" className="pointer-events-none absolute size-px overflow-hidden opacity-0" />}
      {form.hasUnavailableFields && <p role="status" className="m-0 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-sm">
        {form.t('form.missingParts')}
      </p>}
      {submission.correctingPayment && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{form.t('payment.correctAnswers')}</p>}
      {submission.checkoutPending && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{form.t('payment.pending')}</p>}
      {submission.state.kind === 'failed' && (!unconfirmedPayment || submission.correctingPayment) && <p role="alert" className="m-0 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) px-4 py-3 text-sm text-(--wf-color-danger)">
        {form.t(unconfirmedPayment ? 'payment.correctionUnconfirmed' : submission.state.message)}
      </p>}
      {submission.state.kind === 'issues' && <p role="alert" className="m-0 text-sm font-medium text-(--wf-color-danger)">
        {form.t('submit.invalid')}
      </p>}
      {form.schema.settings.saveAndResume.enabled && !form.hasUnavailableFields && !submission.checkout && <DraftStatusBar form={form} session={session} />}
      {form.schema.settings.mode === 'wizard' ? <Wizard view={view} hasUnavailableFields={form.hasUnavailableFields}
        pending={pending} submitLabel={submitLabel} onSubmit={submission.send}
        expiredPage={time.expiredPage} submitNow={submitNow}
        {...(renderCheckout && { renderCheckout })} onPageChange={openPage} /> : <>
        <div hidden={checkout !== undefined}>
          <div aria-busy={pending} className="grid min-w-0 gap-5 rounded-[var(--wf-tenant-radius,1rem)] border border-(--wf-color-border) bg-(--wf-color-surface) p-4 shadow-sm sm:gap-6 sm:p-7">
            <div ref={panel} tabIndex={-1} inert={pending}><FormView mode="fill" {...view} /></div>
            {!form.hasUnavailableFields && <div className="flex justify-end border-t border-(--wf-color-border) pt-4">
              <Button className="w-full sm:w-auto" disabled={pending} onClick={sendSinglePage}>{submitLabel}</Button>
            </div>}
          </div>
        </div>
        {renderCheckout?.(sendSinglePage)}
      </>}
    </>}
  </main>
}
