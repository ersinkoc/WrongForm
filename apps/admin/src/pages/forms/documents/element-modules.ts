import { v } from '@oxog/vld'
import type { BuilderContext, ClientComponent, PdfElementInspectorProps, PdfLayoutElementEditor, PluginSetup } from '@wrongform/plugin-sdk/client'
import type { WrongformClient } from '@wrongform/sdk'
import { builderModuleContext } from '../builder-module-context.js'
import { loadVerifiedBuilderModule } from '../verified-builder-module.js'

export type PdfElementCatalogue = Awaited<ReturnType<WrongformClient['documentPdfElements']>>['items']
const propsRecord = v.record(v.json<unknown>())

type Configuration = Pick<PdfLayoutElementEditor, 'normalizeProps' | 'inspector'>

export async function registerPdfElementInspectors(pluginId: string, names: ReadonlySet<string>, setup: PluginSetup<BuilderContext>) {
  const inspectors = new Map<string, ClientComponent<PdfElementInspectorProps>>()
  const validators = new Map<string, NonNullable<Configuration['normalizeProps']>>()
  const qualify = (name: string) => name.includes('/') ? name : `${pluginId}/${name}`
  await setup(builderModuleContext({ pdfElements: {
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
  } }))
  return { inspectors, validators }
}

export async function loadPdfElementInspectors(catalogue: PdfElementCatalogue, imports: Record<string, string>, signal: AbortSignal) {
  const ids = [...new Set(catalogue.map(item => item.pluginId))]
  const loaded = await Promise.all(ids.map(async pluginId => {
    const url = imports[`@wrongform/plugin-${pluginId}/builder`]
    if (!url) return
    try {
      const setup = await loadVerifiedBuilderModule({ pluginId, moduleUrl: url }, signal)
      const names = new Set(catalogue.filter(item => item.pluginId === pluginId).map(item => item.name))
      return { pluginId, ...await registerPdfElementInspectors(pluginId, names, setup) }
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
