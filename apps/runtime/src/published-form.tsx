import { v } from '@oxog/vld'
import type { PluginSetup, RuntimeContext } from '@wrongform/plugin-sdk/client'
import { createPublishedRendererEngine, createRuntimeRegistry, FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import type { FormSchema, RespondentBootstrap } from '@wrongform/sdk'
import { DraftStatusBar } from './draft-runtime.js'
import type { DraftSession } from './draft-runtime.js'
import { createRuntimeTranslation } from './runtime-messages.js'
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

export async function loadPublishedForm(bootstrap: RespondentBootstrap) {
  const { fieldRegistry, engineRegistry, messages } = await registeredRuntime(bootstrap.registry.plugins)
  const { locale, timezone, nowAnchor, id } = bootstrap.session
  const schema = lockedSchema(bootstrap.form.schema, bootstrap.lockedKeys)
  const initialPage = schema.pages.find(page => page.id === bootstrap.draft?.pageId)?.id
  const { engine, hasUnavailableFields } = createPublishedRendererEngine(schema, engineRegistry, {
    now: nowAnchor, timezone, locale, form: { id: bootstrap.form.id, version: bootstrap.form.version, locale },
    link: bootstrap.linkContext, session: { id, verified: { email: bootstrap.verified.email ?? null, phone: bootstrap.verified.phone ?? null } },
  }, bootstrap.draft?.values ?? bootstrap.initialValues, initialPage)
  if (!engine) throw new Error('The published form dependencies are unavailable')
  const t = createRuntimeTranslation(locale, messages, bootstrap.messages)
  return { schema, engine, fieldRegistry, locale, t, hasUnavailableFields }
}

export type PublishedForm = Awaited<ReturnType<typeof loadPublishedForm>>

const uploads: FormViewProps['uploads'] = {
  async upload() { throw new Error('File upload is unavailable') },
}
const dataSource: FormViewProps['dataSource'] = async () => { throw new Error('The data source is unavailable') }

export function PublishedFields({ form, title, session }: {
  readonly form: PublishedForm
  readonly title: string
  readonly session: DraftSession
}) {
  const view = { schema: form.schema, engine: form.engine, locale: form.locale, registry: form.fieldRegistry, t: form.t, uploads, dataSource }
  return <main className="mx-auto grid max-w-[46rem] gap-5 px-4 py-8 sm:px-8 sm:py-12">
    <h1 className="m-0 min-w-0 text-3xl font-semibold tracking-tight wrap-anywhere sm:text-4xl">{title}</h1>
    {form.hasUnavailableFields && <p role="status" className="m-0 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-sm">
      {form.t('form.missingParts')}
    </p>}
    {form.schema.settings.mode === 'wizard' ? <Wizard view={view} hasUnavailableFields={form.hasUnavailableFields} /> :
      <div className="min-w-0 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 shadow-sm sm:p-7">
        <FormView mode="fill" {...view} />
      </div>}
    {form.schema.settings.saveAndResume.enabled && !form.hasUnavailableFields && <DraftStatusBar form={form} session={session} />}
  </main>
}
