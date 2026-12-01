import { v } from '@oxog/vld'
import type { PluginSetup, RuntimeContext } from '@wrongform/plugin-sdk/client'
import { createRuntimeRegistry } from '@wrongform/renderer'

const importMap = v.object({ imports: v.record(v.string()) })
const runtimeName = /^@wrongform\/plugin-([a-z][a-z0-9-]{1,39})\/runtime$/u
const runtimeModule = v.object({ default: v.custom<PluginSetup<RuntimeContext>>(value => typeof value === 'function') })

async function moduleDocument(signal: AbortSignal) {
  if (!import.meta.env.DEV) return document
  const path = window.location.pathname.slice('/admin'.length)
  const response = await fetch(`/admin/__editor-document${path}`, { signal, headers: { Accept: 'text/html' }, cache: 'no-store' })
  if (!response.ok) throw new Error('Editor runtime modules unavailable')
  return new DOMParser().parseFromString(await response.text(), 'text/html')
}

export async function loadBuilderModules(signal: AbortSignal) {
  const page = await moduleDocument(signal)
  const contents = page.querySelector('script[type="importmap"]')?.textContent ?? '{"imports":{}}'
  const { imports } = importMap.parse(JSON.parse(contents))
  const entries = Object.entries(imports).flatMap(([specifier, url]) => {
    const pluginId = runtimeName.exec(specifier)?.[1]
    return pluginId ? [{ pluginId, specifier: import.meta.env.DEV ? `/admin/__editor-runtime${url}` : specifier }] : []
  })
  const loaded = await Promise.all(entries.map(async ({ pluginId, specifier }) => {
    const module: unknown = await import(/* @vite-ignore */ specifier)
    return { pluginId, setup: runtimeModule.parse(module).default }
  }))
  signal.throwIfAborted()
  return createRuntimeRegistry(loaded)
}
