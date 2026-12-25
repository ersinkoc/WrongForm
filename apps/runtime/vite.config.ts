import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, minifySync } from 'vite'
import type { Plugin } from 'vite'
import { pureSchemaInitializers } from './src/build/pure-schema-initializers.js'

const respondentTargets = ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.0']

function respondentModuleShim(): Plugin {
  return {
    name: 'wrongform-respondent-module-shim',
    generateBundle() {
      const distribution = createRequire(import.meta.url).resolve('es-module-shims')
      const { code, errors } = minifySync(distribution, readFileSync(distribution, 'utf8'), { compress: false, mangle: true })
      if (errors.length) this.error('The respondent module shim could not be minified')
      this.emitFile({ type: 'asset', name: 'es-module-shims.js', source: code })
      this.emitFile({ type: 'asset', fileName: 'licenses/es-module-shims.txt',
        source: readFileSync(resolve(dirname(distribution), '../LICENSE')) })
    },
  }
}

export default defineConfig({
  plugins: [tailwindcss(), pureSchemaInitializers, respondentModuleShim()],
  base: '/_runtime/',
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    target: respondentTargets,
    rolldownOptions: {
      external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
        '@wrongform/ui', '@wrongform/ui/icons', '@wrongform/plugin-sdk/client', '@oxog/vld'],
      // Lets the bundler drop unused schema shapes that spread another shape.
      treeshake: { propertyReadSideEffects: false },
      checks: { moduleLevelDirective: false },
      output: { strictExecutionOrder: true },
    },
  },
})
