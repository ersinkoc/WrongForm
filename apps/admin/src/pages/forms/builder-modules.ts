import { v } from '@oxog/vld'
import type { BuilderContext, BuilderLintDef, BuilderPanelDef, BuilderPanelProps, ClientComponent, PdfLayoutEditorDef, PdfOverlayAcroFormEditorProps, PdfOverlayCanvasProps, PdfOverlayPlacementInspectorProps, PdfOverlayTemplateDeserializer, PdfOverlayTemplateSerializer, PluginSetup, RuntimeContext, WorkflowInspectorProps } from '@wrongform/plugin-sdk/client'
import { textSchema } from '@wrongform/plugin-sdk/client'
import { createRuntimeRegistry, runsPublishedPlugin } from '@wrongform/renderer'
import type { SubmissionEditContext } from '@wrongform/sdk'
import { loadPdfElementInspectors } from './documents/element-modules.js'
import type { PdfElementCatalogue } from './documents/element-modules.js'
import { formBuilderPath, formsPath } from '../../router.js'
import { builderModuleContext } from './builder-module-context.js'
import { loadVerifiedBuilderModule } from './verified-builder-module.js'

const importMap = v.object({ imports: v.record(v.string()) })
const runtimeName = /^@wrongform\/plugin-([a-z][a-z0-9-]{1,39})\/runtime$/u
const runtimeUrl = /^\/_plugins\/[a-z][a-z0-9-]{1,39}\/[A-Za-z0-9.+-]+\/runtime\.js(?:\?v=[A-Za-z0-9_-]{43})?$/u
const runtimeModule = v.object({ default: v.custom<PluginSetup<RuntimeContext>>(value => typeof value === 'function') })

async function moduleDocument(signal: AbortSignal, pathname: string | undefined) {
  if (!import.meta.env.DEV && !pathname) return document
  const path = pathname ?? window.location.pathname
  const source = import.meta.env.DEV ? `/admin/__editor-document${path.slice('/admin'.length)}` : path
  const response = await fetch(source, { signal, headers: { Accept: 'text/html' }, cache: 'no-store' })
  if (!response.ok) throw new Error('Editor runtime modules unavailable')
  return new DOMParser().parseFromString(await response.text(), 'text/html')
}

function editorDocumentPath(formId: string, tenantId?: string) {
  if (!import.meta.env.DEV && tenantId) {
    const inlineMap = document.querySelector<HTMLScriptElement>('script[type="importmap"]')
    if (inlineMap?.dataset.wfEditorForm === formId && inlineMap.dataset.wfEditorTenant === encodeURIComponent(tenantId)) return
  }
  return formBuilderPath(formId)
}

export function loadBuilderModules(signal: AbortSignal, formId: string, tenantId?: string) {
  return loadRuntimeModules(signal, editorDocumentPath(formId, tenantId))
}

const builderModule = v.object({ default: v.custom<PluginSetup<BuilderContext>>(value => typeof value === 'function') })
const builderUrl = /^\/_plugins\/([a-z][a-z0-9-]{0,62})\/[A-Za-z0-9.+-]+\/builder\.js\?v=[A-Za-z0-9_-]{43}$/u
const lintName = /^[^/\s]+$/u
const lintPathSegment: v.Schema<string | number, unknown, unknown> = v.union([v.string(), v.number().int().min(0)])
const lintIssues = v.array(v.object({ code: v.string().min(1), message: v.union([v.string(), v.record(v.string())]),
  path: v.array(lintPathSegment).exactOptional(),
})).max(1_000)

async function loadBuilderContributions<T>(signal: AbortSignal, formId: string, tenantId: string, plugins: readonly string[],
  collect: (pluginId: string, setup: PluginSetup<BuilderContext>) => Promise<T>) {
  if (plugins.length === 0) return []
  const page = await moduleDocument(signal, editorDocumentPath(formId, tenantId))
  const { imports } = importMap.parse(JSON.parse(page.querySelector('script[type="importmap"]')?.textContent ?? '{"imports":{}}'))
  const loaded = await Promise.all(plugins.map(async pluginId => {
    const url = imports[`@wrongform/plugin-${pluginId}/builder`]
    if (!url || builderUrl.exec(url)?.[1] !== pluginId) return
    const specifier = import.meta.env.DEV ? `/admin/__editor-runtime${url}` : url
    try {
      // A failed dynamic import is cached by the browser. Confirm HTTP availability before importing the immutable URL.
      const available = await fetch(specifier, { method: 'HEAD', signal })
      if (!available.ok) return
      const module: unknown = await import(/* @vite-ignore */ specifier)
      signal.throwIfAborted()
      return await collect(pluginId, builderModule.parse(module).default)
    } catch { return }
  }))
  signal.throwIfAborted()
  return loaded
}

export async function loadBuilderLints(signal: AbortSignal, formId: string, tenantId: string, plugins: readonly string[]) {
  const loaded = await loadBuilderContributions(signal, formId, tenantId, plugins, async (pluginId, setup) => {
    const rules = new Map<string, BuilderLintDef>()
    await setup(builderModuleContext({ builderLints: { register(definition) {
      const local = definition.name.startsWith(pluginId + '/') ? definition.name.slice(pluginId.length + 1) : definition.name
      if (!lintName.test(local) || typeof definition.run !== 'function') return
      const name = `${pluginId}/${local}`
      rules.set(name, { name, run: (schema, context) => lintIssues.parse(definition.run(schema, context)).map(({ path, ...issue }) => ({
        ...issue, ...(path && { path }),
      })) })
    } } }))
    return [...rules.values()]
  })
  return { rules: loaded.flatMap(rules => rules ?? []), failed: loaded.some(rules => !rules?.length) }
}

const builderPanel = v.object({
  name: v.string().regex(/^[a-z][a-z0-9._-]{0,79}$/u),
  label: textSchema, area: v.enum(['left', 'right']),
  component: v.custom<ClientComponent<BuilderPanelProps>>(value => typeof value === 'function'),
})

export async function loadBuilderPanels(signal: AbortSignal, formId: string, tenantId: string, plugins: readonly string[]) {
  const loaded = await loadBuilderContributions(signal, formId, tenantId, plugins, async (pluginId, setup) => {
    const panels = new Map<string, BuilderPanelDef<BuilderPanelProps>>()
    await setup(builderModuleContext({ builderPanels: { register(definition) {
      const result = builderPanel.safeParse(definition)
      if (!result.success) return
      const name = `${pluginId}/${result.data.name}`
      if (!panels.has(name)) panels.set(name, { ...result.data, name })
    } } }))
    return [...panels.values()]
  })
  return loaded.flatMap(panels => panels ?? [])
}

export async function loadPdfDesigner(signal: AbortSignal, pathname: string, catalogue: Promise<PdfElementCatalogue>) {
  const page = await moduleDocument(signal, pathname)
  const contents = page.querySelector('script[type="importmap"]')?.textContent ?? '{"imports":{}}'
  const { imports } = importMap.parse(JSON.parse(contents))
  const url = imports['@wrongform/plugin-pdf-designer/builder']
  if (!url) throw new Error('The PDF designer is unavailable in this organization')
  const setup = await loadVerifiedBuilderModule({ pluginId: 'pdf-designer', moduleUrl: url }, signal)
  let editor: PdfLayoutEditorDef | undefined
  await setup(builderModuleContext({ pdfLayouts: { registerEditor(definition) {
    if (definition.name === 'designed' && typeof definition.create === 'function' && typeof definition.component === 'function') editor = definition
  } } }))
  signal.throwIfAborted()
  if (!editor) throw new Error('The PDF designer did not register its editor')
  return { editor, elements: await loadPdfElementInspectors(await catalogue, imports, signal) }
}

export async function loadPdfOverlayEditor(signal: AbortSignal, pathname: string) {
  const page = await moduleDocument(signal, pathname)
  const { imports } = importMap.parse(JSON.parse(page.querySelector('script[type="importmap"]')?.textContent ?? '{"imports":{}}'))
  const url = imports['@wrongform/plugin-pdf-overlay/builder']
  if (!url) throw new Error('The PDF placement editor is unavailable in this organization')
  const setup = await loadVerifiedBuilderModule({ pluginId: 'pdf-overlay', moduleUrl: url }, signal)
  let canvas: ClientComponent<PdfOverlayCanvasProps> | undefined
  let inspector: ClientComponent<PdfOverlayPlacementInspectorProps> | undefined
  let acroForm: ClientComponent<PdfOverlayAcroFormEditorProps> | undefined
  let serialize: PdfOverlayTemplateSerializer | undefined
  let deserialize: PdfOverlayTemplateDeserializer | undefined
  await setup(builderModuleContext({ pdfOverlays: {
    registerCanvas(component) { if (typeof component === 'function') canvas = component },
    registerPlacementInspector(component) { if (typeof component === 'function') inspector = component },
    registerAcroFormEditor(component) { if (typeof component === 'function') acroForm = component },
    registerTemplateSerializer(serializer, deserializer) {
      if (typeof serializer === 'function') serialize = serializer
      if (typeof deserializer === 'function') deserialize = deserializer
    },
  } }))
  signal.throwIfAborted()
  if (!canvas || !inspector || !acroForm || !serialize) throw new Error('The PDF overlay did not register its editor components')
  return { canvas, inspector, acroForm, serialize, deserialize }
}

export async function loadWorkflowInspector(signal: AbortSignal, pathname: string, type: string) {
  const [pluginId, local] = type.split('/')
  if (!pluginId || !local || !lintName.test(local)) throw new Error('Workflow step module unavailable')
  const page = await moduleDocument(signal, pathname)
  const { imports } = importMap.parse(JSON.parse(page.querySelector('script[type="importmap"]')?.textContent ?? '{"imports":{}}'))
  const url = imports[`@wrongform/plugin-${pluginId}/builder`]
  if (!url || builderUrl.exec(url)?.[1] !== pluginId) throw new Error('Workflow step module unavailable')
  const specifier = import.meta.env.DEV ? `/admin/__editor-runtime${url}` : url
  const available = await fetch(specifier, { method: 'HEAD', signal })
  if (!available.ok) throw new Error('Workflow step module unavailable')
  const module: unknown = await import(/* @vite-ignore */ specifier)
  let component: ClientComponent<WorkflowInspectorProps> | undefined
  await builderModule.parse(module).default(builderModuleContext({ workflowSteps: { register(entry) {
    if ((entry.name === local || entry.name === type) && typeof entry.component === 'function') component = entry.component
  } } }))
  signal.throwIfAborted()
  if (!component) throw new Error('Workflow step inspector unavailable')
  return component
}

export async function loadPublicationModules(signal: AbortSignal, formId: string, pluginLock: Readonly<Record<string, string>>) {
  const load = await publicationModuleLoader(signal, formId)
  return load(pluginLock)
}

export async function publicationModuleLoader(signal: AbortSignal, formId: string) {
  const entries = await readRuntimeEntries(signal, formBuilderPath(formId))
  return (lock: Readonly<Record<string, string>>) =>
    registerRuntime(signal, entries.filter(({ pluginId, version, trust }) => {
      const published = Object.hasOwn(lock, pluginId) ? lock[pluginId] : undefined
      return published !== undefined && runsPublishedPlugin({ version, trust }, published)
    }))
}

export function loadTemplatePreviewModules(signal: AbortSignal) {
  return loadRuntimeModules(signal, formsPath)
}

async function loadRuntimeModules(signal: AbortSignal, pathname?: string) {
  return registerRuntime(signal, await readRuntimeEntries(signal, pathname))
}

async function readRuntimeEntries(signal: AbortSignal, pathname?: string) {
  const page = await moduleDocument(signal, pathname)
  const inlineMap = page.querySelector<HTMLScriptElement>('script[type="importmap"]')
  const { imports } = importMap.parse(JSON.parse(inlineMap?.textContent ?? '{"imports":{}}'))
  const builtIn = new Set(inlineMap?.dataset.wfBuiltInPlugins?.split(' '))
  return Object.entries(imports).flatMap(([specifier, url]) => {
    const pluginId = runtimeName.exec(specifier)?.[1]
    if (!pluginId || !runtimeUrl.test(url)) return []
    const target = import.meta.env.DEV ? `/admin/__editor-runtime${url}` : url
    return [{ pluginId, version: url.split('/')[3] ?? '', trust: builtIn.has(pluginId) ? 'core' as const : undefined, target, specifier: import.meta.env.DEV || pathname ? target : specifier }]
  })
}

async function registerRuntime(signal: AbortSignal, entries: readonly { readonly pluginId: string; readonly target: string; readonly specifier: string }[]) {
  const loaded = await Promise.all(entries.map(async ({ pluginId, target, specifier }) => {
    // Keep unavailable assets out of the browser's module cache so the same document can retry.
    const available = await fetch(target, { method: 'HEAD', signal, cache: 'no-store' })
    if (!available.ok) throw new Error('Runtime module unavailable')
    const module: unknown = await import(/* @vite-ignore */ specifier)
    return { pluginId, setup: runtimeModule.parse(module).default }
  }))
  signal.throwIfAborted()
  return createRuntimeRegistry(loaded)
}

export function loadSubmissionRuntime(signal: AbortSignal, plugins: SubmissionEditContext['plugins']) {
  const entries = plugins.map(plugin => {
    if (!runtimeUrl.test(plugin.runtimeUrl)) throw new Error('Invalid published runtime module')
    const target = import.meta.env.DEV ? `/admin/__editor-runtime${plugin.runtimeUrl}` : plugin.runtimeUrl
    return { pluginId: plugin.id, target, specifier: target }
  })
  return registerRuntime(signal, entries)
}
