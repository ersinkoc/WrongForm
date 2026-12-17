import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { parseHttpReference } from './src/http-reference-data.js'

function packagedOpenApi(): Plugin {
  const source = process.env.WRONGFORM_DOCS_OPENAPI
  let contract: string | undefined
  async function load() {
    if (!source || contract) return contract
    const json = await readFile(source, 'utf8')
    parseHttpReference(JSON.parse(json))
    contract = json
    return contract
  }
  return {
    name: 'wrongform-packaged-openapi',
    async configureServer(server) {
      const json = await load()
      if (!json) return
      server.middlewares.use('/openapi.json', (_request, response) => {
        response.setHeader('content-type', 'application/json; charset=utf-8')
        response.end(json)
      })
    },
    async generateBundle() {
      const json = await load()
      if (json) this.emitFile({ type: 'asset', fileName: 'openapi.json', source: json })
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [packagedOpenApi()],
  build: {
    rolldownOptions: {
      input: {
        gallery: fileURLToPath(new URL('index.html', import.meta.url)),
        api: fileURLToPath(new URL('api.html', import.meta.url)),
      },
      // The gallery is a client-only application, including the Radix primitives.
      checks: { moduleLevelDirective: false },
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          groups: [{ name: 'vendor', test: /[/\\]node_modules[/\\]/, minSize: 64 * 1024, maxSize: 384 * 1024 }],
        },
      },
    },
  },
})
