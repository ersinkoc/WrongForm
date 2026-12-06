import { v } from '@oxog/vld'
import type { BuilderContext, ClientComponent, PdfElementInspectorProps, PdfLayoutElementEditor, PluginSetup } from '@wrongform/plugin-sdk/client'
import type { WrongformClient } from '@wrongform/sdk'

export type PdfElementCatalogue = Awaited<ReturnType<WrongformClient['documentPdfElements']>>['items']
const builderUrl = /^\/_plugins\/([a-z][a-z0-9-]{0,62})\/[A-Za-z0-9.+-]+\/builder\.js(?:\?v=[A-Za-z0-9_-]{43})?$/u
const builderModule = v.object({ default: v.custom<PluginSetup<BuilderContext>>(value => typeof value === 'function') })
const propsRecord = v.record(v.json<unknown>())

type ElementRegistrar = Pick<BuilderContext, 'pdfElements'>['pdfElements']
type Configuration = Pick<PdfLayoutElementEditor, 'normalizeProps' | 'inspector'>

function elementContext(pdfElements: ElementRegistrar): BuilderContext {
  const ignore = () => {}
  return {
    pdfElements, pdfLayouts: { registerEditor: ignore }, pdfOverlays: { registerCanvas: ignore, registerPlacementInspector: ignore, registerAcroFormEditor: ignore, registerTemplateSerializer: ignore }, fields: { register: ignore, registerInspector: ignore },
    builderLints: { register: ignore }, builderPanels: { register: ignore }, palette: { add: ignore }, authProviders: { register: ignore },
    workflowSteps: { register: ignore }, adminPages: { register: ignore }, inboxActions: { register: ignore }, dashboardWidgets: { register: ignore },
    locales: { registerMessages: ignore, registerAddressFormat: ignore, registerPhoneMeta: ignore },
  }
}

export async function registerPdfElementInspectors(pluginId: string, names: ReadonlySet<string>, setup: PluginSetup<BuilderContext>) {
  const inspectors = new Map<string, ClientComponent<PdfElementInspectorProps>>()
  const validators = new Map<string, NonNullable<Configuration['normalizeProps']>>()
  const qualify = (name: string) => name.includes('/') ? name : `${pluginId}/${name}`
  await setup(elementContext({
    register(definition) {
      const name = qualify(definition.name)
      if (!name.startsWith(pluginId + '/') || !names.has(name)) return
      validators.set(name, value => {
        try {
          const parsed = definition.propsSchema.safeParse(value)
          if (parsed.success) {
            const json = propsRecord.safeParse(parsed.data)
            if (json.success) return json.data
          }
        } catch { return undefined }
      })
    },
    registerInspector(name, component) {
      const fullName = qualify(name)
      if (fullName.startsWith(pluginId + '/') && names.has(fullName) && typeof component === 'function') {
        inspectors.set(fullName, component as unknown as ClientComponent<PdfElementInspectorProps>)
      }
    },
  }))
  return { inspectors, validators }
}

export async function loadPdfElementInspectors(catalogue: PdfElementCatalogue, imports: Record<string, string>, signal: AbortSignal) {
  const ids = [...new Set(catalogue.map(item => item.pluginId))]
  const loaded = await Promise.all(ids.map(async pluginId => {
    const url = imports[`@wrongform/plugin-${pluginId}/builder`]
    if (!url || builderUrl.exec(url)?.[1] !== pluginId) return
    try {
      const specifier = import.meta.env.DEV ? `/admin/__editor-runtime${url}` : url
      const module: unknown = await import(/* @vite-ignore */ specifier)
      const names = new Set(catalogue.filter(item => item.pluginId === pluginId).map(item => item.name))
      return { pluginId, ...await registerPdfElementInspectors(pluginId, names, builderModule.parse(module).default) }
    } catch { return }
  }))
  signal.throwIfAborted()
  const byPlugin = new Map(loaded.flatMap(result => result ? [[result.pluginId, result] as const] : []))
  return catalogue.flatMap(({ name, pluginId, label, defaultProps }): PdfLayoutElementEditor[] => {
    const qualified = `${pluginId}/${name.slice(pluginId.length + 1)}` as const
    if (qualified !== name) return []
    const result = byPlugin.get(pluginId)
    const inspector = result?.inspectors.get(name)
    const normalizeProps = result?.validators.get(name)
    return [{ name: qualified, label, defaultProps, ...(inspector && { inspector }), ...(normalizeProps && { normalizeProps }) }]
  })
}
