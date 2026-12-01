import { v } from '@oxog/vld'
import type { PluginSetup, RuntimeContext } from '@wrongform/plugin-sdk/client'
import { createRuntimeRegistry } from '@wrongform/renderer'

const importMap = v.object({ imports: v.record(v.string()) })
const runtimeName = /^@wrongform\/plugin-([a-z][a-z0-9-]{1,39})\/runtime$/u
const runtimeModule = v.object({ default: v.custom<PluginSetup<RuntimeContext>>(value => typeof value === 'function') })

export async function loadBuilderModules() {
  const contents = document.querySelector('script[type="importmap"]')?.textContent ?? '{"imports":{}}'
  const { imports } = importMap.parse(JSON.parse(contents))
  const entries = Object.keys(imports).flatMap(specifier => {
    const pluginId = runtimeName.exec(specifier)?.[1]
    return pluginId ? [{ pluginId, specifier }] : []
  })
  const loaded = await Promise.all(entries.map(async ({ pluginId, specifier }) => {
    const module: unknown = await import(/* @vite-ignore */ specifier)
    return { pluginId, setup: runtimeModule.parse(module).default }
  }))
  return createRuntimeRegistry(loaded)
}
