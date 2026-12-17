import { v } from '@oxog/vld'
import type { BuilderContext, PluginSetup } from '@wrongform/plugin-sdk/client'

const builderModule = v.object({ default: v.custom<PluginSetup<BuilderContext>>(value => typeof value === 'function') })
const bundlePath = /^\/_plugins\/([a-z][a-z0-9-]{1,39})\/[A-Za-z0-9.+-]+\/builder\.js\?v=[A-Za-z0-9_-]{43}$/u

export async function loadVerifiedBuilderModule({ pluginId, moduleUrl }: { readonly pluginId: string; readonly moduleUrl: string }, signal: AbortSignal) {
  if (bundlePath.exec(moduleUrl)?.[1] !== pluginId) throw new Error('Invalid builder module')
  const target = import.meta.env.DEV ? '/admin/__editor-runtime' + moduleUrl : moduleUrl
  const available = await fetch(target, { method: 'HEAD', signal })
  if (!available.ok) throw new Error('Builder module unavailable')
  const imported: unknown = await import(/* @vite-ignore */ target)
  signal.throwIfAborted()
  return builderModule.parse(imported).default
}
