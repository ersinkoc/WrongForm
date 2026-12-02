import { useCallback, useMemo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { v } from '@oxog/vld'
import type { PluginSetup, RuntimeContext } from '@wrongform/plugin-sdk/client'
import { createPublishedRendererEngine, createRuntimeRegistry, FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import { createRespondentClient } from '@wrongform/sdk'
import type { FormSchema, RespondentBootstrap, RespondentVerification } from '@wrongform/sdk'
import { DataSourceOptions } from './data-source-options.js'
import { captureDraft } from './draft-snapshot.js'
import { DraftStatusBar } from './draft-runtime.js'
import type { DraftSession } from './draft-runtime.js'
import { createRespondentUploads } from './respondent-uploads.js'
import { createRuntimeTranslation } from './runtime-messages.js'
import { FieldVerification } from './field-verification.js'
import { RemoteFieldValidation } from './remote-field-validation.js'
import { Wizard } from './wizard.js'

const importMap = v.object({ imports: v.record(v.string()), integrity: v.record(v.string()) })
const runtimeModule = v.object({ default: v.custom<PluginSetup<RuntimeContext>>(value => typeof value === 'function') })
function lockedSchema(schema: FormSchema, keys: readonly string[]): FormSchema {
  const locked = new Set(keys)
  if (locked.size === 0) return schema
  return { ...schema, nodes: Object.fromEntries(Object.entries(schema.nodes).map(([id, node]) => [
    id, 'key' in node && locked.has(node.key) ? { ...node, logic: { ...node.logic, readonly: true } } : node,
  ])) }
}

async function registeredRuntime(plugins: RespondentBootstrap['registry']['plugins']) {
  const script = document.querySelector<HTMLScriptElement>('script[type="importmap"]')
  const map = importMap.parse(JSON.parse(script?.textContent ?? '{}'))
  const entries = await Promise.all(plugins.map(async plugin => {
    const specifier = '@wrongform/plugin-' + plugin.id + '/runtime'
    if (map.imports[specifier] !== plugin.runtimeUrl || map.integrity[plugin.runtimeUrl] !== plugin.integrity) {
      throw new Error('The published runtime package is missing from this document')
    }
    const module: unknown = await import(/* @vite-ignore */ specifier)
    return { pluginId: plugin.id, setup: runtimeModule.parse(module).default }
  }))
  return createRuntimeRegistry(entries)
}

type PublishedRegistry = Awaited<ReturnType<typeof registeredRuntime>>

function createPublishedForm(bootstrap: RespondentBootstrap, registry: PublishedRegistry) {
  const { fieldRegistry, engineRegistry, messages } = registry
  const { locale, timezone, nowAnchor, id } = bootstrap.session
  const schema = lockedSchema(bootstrap.form.schema, bootstrap.lockedKeys)
  const remoteValidators = new Set(bootstrap.registry.remoteValidators)
  const hasOptionSources = Object.values(schema.nodes).some(node => {
    const source = node.props.optionsSource
    return source !== null && typeof source === 'object' && 'kind' in source && source.kind === 'dataSource'
  })
  const initialPage = schema.pages.find(page => page.id === bootstrap.draft?.pageId)?.id
  const { engine, hasUnavailableFields } = createPublishedRendererEngine(schema, { ...engineRegistry, remoteValidators }, {
    now: nowAnchor, timezone, locale, form: { id: bootstrap.form.id, version: bootstrap.form.version, locale },
    link: bootstrap.linkContext, session: { id, verified: { email: bootstrap.verified.email ?? null, phone: bootstrap.verified.phone ?? null } },
  }, bootstrap.draft?.values ?? bootstrap.initialValues, initialPage)
  if (!engine) throw new Error('The published form dependencies are unavailable')
  const t = createRuntimeTranslation(locale, messages, bootstrap.messages)
  return { schema, engine, fieldRegistry, locale, t, hasUnavailableFields, bootstrap, registry, remoteValidators, hasOptionSources }
}

export async function loadPublishedForm(bootstrap: RespondentBootstrap) {
  return createPublishedForm(bootstrap, await registeredRuntime(bootstrap.registry.plugins))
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
  const verification = form.schema.settings.verification
  const attachments = useMemo(() => createRespondentUploads({ id: session.id, token: session.token }), [session.id, session.token])
  const respondent = useMemo(() => createRespondentClient(), [])
  const loadMedia = useCallback<NonNullable<FormViewProps['loadMedia']>>(
    (fileId, signal) => respondent.previewMedia(session.id, session.token, fileId, signal), [respondent, session.id, session.token],
  )
  const dataSource: FormViewProps['dataSource'] = (id, params, path) => respondent.readOptions(session.id, session.token, id, path, params)
  const view: Omit<FormViewProps, 'mode'> = {
    schema: form.schema, engine: form.engine, locale: form.locale, registry: form.fieldRegistry, t: form.t, uploads: attachments.uploads, uploadsForField: attachments.forField, dataSource, loadMedia,
    ...(!form.hasUnavailableFields && (form.remoteValidators.size > 0 || form.hasOptionSources || verification) && { renderFieldEnd({ node, value, path, inputId }) {
      const email = path.length === 1 && verification?.email?.nodeKey === node.key
      const phone = path.length === 1 && verification?.phone?.nodeKey === node.key
      const channel = email ? 'email' : 'phone'
      const remoteRules = (node.validations ?? []).map(rule => rule.id).filter(id => form.remoteValidators.has(id))
      const source = form.engine.getOptionsRequest(path)
      return <>
        {source?.kind === 'dataSource' && <DataSourceOptions engine={form.engine} path={path} session={session} t={form.t} />}
        {[...new Set(remoteRules)].map(id =>
          <RemoteFieldValidation key={id} engine={form.engine} path={path} validatorId={id} session={session} t={form.t} />)}
        {email !== phone && <FieldVerification inputId={inputId} channel={channel} value={typeof value === 'string' ? value : ''}
          verified={form.bootstrap.verified[channel] !== undefined} session={session} t={form.t} onVerified={onVerified} />}
      </>
    } }),
  }
  const headingControl = document.getElementById('wf-runtime-language')
  return <main className="wf-respondent-form grid gap-5 px-4 py-8 sm:px-8 sm:py-12">
    {headingControl ? createPortal(languageControl, headingControl) : <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <h1 className="m-0 min-w-0 flex-1 basis-52 text-3xl font-semibold tracking-tight wrap-anywhere sm:text-4xl">{title}</h1>
      {languageControl}
    </header>}
    {form.hasUnavailableFields && <p role="status" className="m-0 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-sm">
      {form.t('form.missingParts')}
    </p>}
    {form.schema.settings.mode === 'wizard' ? <Wizard view={view} hasUnavailableFields={form.hasUnavailableFields} /> :
      <div className="min-w-0 rounded-[var(--wf-tenant-radius,1rem)] border border-(--wf-color-border) bg-(--wf-color-surface) p-4 shadow-sm sm:p-7">
        <FormView mode="fill" {...view} />
      </div>}
    {form.schema.settings.saveAndResume.enabled && !form.hasUnavailableFields && <DraftStatusBar form={form} session={session} />}
  </main>
}
