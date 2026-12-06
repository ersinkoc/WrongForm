import type { Plugin } from 'vite'

const modulePrefix = '/__editor-runtime'
const runtimePath = /^\/_plugins\/[a-z][a-z0-9-]{1,39}\/[a-zA-Z0-9.+-]+\/(?:runtime|builder)\.js(?:\?v=[a-zA-Z0-9_-]{43})?$/u

function runtimeAsset(id: string): string | undefined {
  if (!id.startsWith(modulePrefix)) return
  const asset = id.slice(modulePrefix.length)
  return runtimePath.test(asset) ? asset : undefined
}

export function runtimePlugins(apiOrigin: string): Plugin {
  return {
    name: 'wrongform-runtime-plugins', apply: 'serve',
    resolveId(id) { return runtimeAsset(id) ? id : null },
    async load(id) {
      const asset = runtimeAsset(id)
      if (!asset) return null
      const response = await fetch(apiOrigin + asset, { redirect: 'error' })
      if (!response.ok) this.error(`Could not load the development runtime module (${response.status})`)
      return response.text()
    },
  }
}
