import { v } from '@oxog/vld'
import type { PluginSetup, RuntimeContext } from '@wrongform/plugin-sdk/client'
import { createRuntimeRegistry } from '@wrongform/renderer'
import { formBuilderPath } from '../../router.js'

const importMap = v.object({ imports: v.record(v.string()) })
const runtimeName = /^@wrongform\/plugin-([a-z][a-z0-9-]{1,39})\/runtime$/u
const runtimeUrl = /^\/_plugins\/[a-z][a-z0-9-]{1,39}\/[A-Za-z0-9.+-]+\/runtime\.js(?:\?v=[A-Za-z0-9_-]{43})?$/u
const runtimeModule = v.object({ default: v.custom<PluginSetup<RuntimeContext>>(value => typeof value === 'function') })

async function moduleDocument(signal: AbortSignal, formId: string | undefined) {
  if (!import.meta.env.DEV && !formId) return document
  const path = formId ? formBuilderPath(formId) : window.location.pathname
  const source = import.meta.env.DEV ? `/admin/__editor-document${path.slice('/admin'.length)}` : path
  const response = await fetch(source, { signal, headers: { Accept: 'text/html' }, cache: 'no-store' })
  if (!response.ok) throw new Error('Editor runtime modules unavailable')
  return new DOMParser().parseFromString(await response.text(), 'text/html')
}

export async function loadBuilderModules(signal: AbortSignal, formId?: string) {
  const page = await moduleDocument(signal, formId)
  const contents = page.querySelector('script[type="importmap"]')?.textContent ?? '{"imports":{}}'
  const { imports } = importMap.parse(JSON.parse(contents))
  const entries = Object.entries(imports).flatMap(([specifier, url]) => {
    const pluginId = runtimeName.exec(specifier)?.[1]
    if (!pluginId || !runtimeUrl.test(url)) return []
    const module = import.meta.env.DEV ? `/admin/__editor-runtime${url}` : formId ? url : specifier
    return [{ pluginId, specifier: module }]
  })
  const loaded = await Promise.all(entries.map(async ({ pluginId, specifier }) => {
    const module: unknown = await import(/* @vite-ignore */ specifier)
    return { pluginId, setup: runtimeModule.parse(module).default }
  }))
  signal.throwIfAborted()
  return createRuntimeRegistry(loaded)
}
