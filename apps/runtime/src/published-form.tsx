import { v } from '@oxog/vld'
import type { PluginSetup, RuntimeContext } from '@wrongform/plugin-sdk/client'
import { createPublishedRendererEngine, createRuntimeRegistry, FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import type { FormSchema, RespondentBootstrap } from '@wrongform/sdk'

const importMap = v.object({ imports: v.record(v.string()), integrity: v.record(v.string()) })
const runtimeModule = v.object({ default: v.custom<PluginSetup<RuntimeContext>>(value => typeof value === 'function') })
const unavailableMessages = {
  en: { 'form.unsupportedField': 'This field is currently unavailable.', 'form.missingParts': 'Some fields could not be loaded.' },
  tr: { 'form.unsupportedField': 'Bu alan şu anda gösterilemiyor.', 'form.missingParts': 'Bazı alanlar yüklenemedi.' },
}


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
  const { engine, hasUnavailableFields } = createPublishedRendererEngine(schema, engineRegistry, {
    now: nowAnchor, timezone, locale, form: { id: bootstrap.form.id, version: bootstrap.form.version, locale },
    link: bootstrap.linkContext, session: { id, verified: { email: bootstrap.verified.email ?? null, phone: bootstrap.verified.phone ?? null } },
  }, bootstrap.draft?.values ?? bootstrap.initialValues)
  if (!engine) throw new Error('The published form dependencies are unavailable')
  const language = locale.split('-')[0] ?? locale
  const fallback: Readonly<Record<string, string>> = language === 'tr' ? unavailableMessages.tr : unavailableMessages.en
  const t: FormViewProps['t'] = key => bootstrap.messages[key] ?? messages.get(locale)?.get(key) ?? messages.get(language)?.get(key) ?? fallback[key] ?? key
  return { schema, engine, fieldRegistry, locale, t, hasUnavailableFields }
}

export type PublishedForm = Awaited<ReturnType<typeof loadPublishedForm>>

const uploads: FormViewProps['uploads'] = {
  async upload() { throw new Error('File upload is unavailable') },
}
const dataSource: FormViewProps['dataSource'] = async () => { throw new Error('The data source is unavailable') }

export function PublishedFields({ form, title }: { readonly form: PublishedForm; readonly title: string }) {
  return <main className="mx-auto grid max-w-[46rem] gap-5 px-4 py-8 sm:px-8 sm:py-12">
    <h1 className="m-0 min-w-0 text-3xl font-semibold tracking-tight wrap-anywhere sm:text-4xl">{title}</h1>
    {form.hasUnavailableFields && <p role="status" className="m-0 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-sm">
      {form.t('form.missingParts')}
    </p>}
    <div className="min-w-0 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 shadow-sm sm:p-7">
      <FormView mode="fill" schema={form.schema} engine={form.engine} locale={form.locale} registry={form.fieldRegistry} t={form.t}
        uploads={uploads} dataSource={dataSource} />
    </div>
  </main>
}
