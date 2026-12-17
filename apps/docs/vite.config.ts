import { existsSync } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { buildSdkReference } from './scripts/sdk-reference.js'
import { assertWfxCoverage, extractWfxReference } from './scripts/wfx-reference.js'
import { guides } from './src/guide-content.js'
import { validateGuideLinks } from './src/guide-index.js'
import { parseHttpReference } from './src/http-reference-data.js'
import { parseSdkReference } from './src/sdk-reference-data.js'

function referenceAsset(fileName: string, load: () => Promise<string | undefined>): Plugin {
  return {
    name: `wrongform-reference:${fileName}`,
    async configureServer(server) {
      const json = await load()
      if (!json) return
      server.middlewares.use(`/${fileName}`, (_request, response) => {
        response.setHeader('content-type', 'application/json; charset=utf-8')
        response.end(json)
      })
    },
    async generateBundle() {
      const json = await load()
      if (json) this.emitFile({ type: 'asset', fileName, source: json })
    },
  }
}

const sdk = new URL('../../packages/plugin-sdk/', import.meta.url)
const repository = new URL('../../', import.meta.url)

export default defineConfig(({ command }) => ({
  base: './',
  plugins: [
    {
      name: 'wrongform-guide-links',
      async buildStart() {
        const files = validateGuideLinks(guides)
        await Promise.all(files.map(path => access(new URL(path, repository))))
      },
    },
    referenceAsset('openapi.json', async () => {
      const source = process.env.WRONGFORM_DOCS_OPENAPI
      if (!source) return undefined
      const json = await readFile(source, 'utf8')
      parseHttpReference(JSON.parse(json))
      return json
    }),
    referenceAsset('sdk-reference.json', async () => {
      if (command === 'serve' && !existsSync(new URL('dist/index.d.ts', sdk))) return undefined
      return JSON.stringify(parseSdkReference(await buildSdkReference(sdk)))
    }),
    referenceAsset('wfx-reference.json', async () => {
      const source = await readFile(new URL('docs/specs/05-expression-language.md', repository), 'utf8')
      const reference = extractWfxReference(source)
      if (command === 'build' || existsSync(new URL('dist/index.js', sdk))) {
        const { standardFunctions } = await import('@wrongform/plugin-sdk')
        assertWfxCoverage(reference, standardFunctions.map(({ name }) => name))
      }
      return JSON.stringify(reference)
    }),
  ],
  build: {
    rolldownOptions: {
      input: {
        home: fileURLToPath(new URL('index.html', import.meta.url)),
        gallery: fileURLToPath(new URL('components.html', import.meta.url)),
        api: fileURLToPath(new URL('api.html', import.meta.url)),
        sdk: fileURLToPath(new URL('sdk.html', import.meta.url)),
        wfx: fileURLToPath(new URL('wfx.html', import.meta.url)),
      },
      // These pages use client-only React and Radix primitives.
      checks: { moduleLevelDirective: false },
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          groups: [{ name: 'vendor', test: /[/\\]node_modules[/\\]/, minSize: 64 * 1024, maxSize: 384 * 1024 }],
        },
      },
    },
  },
}))
