import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { runtimePlugins } from './vite-plugin-runtime.js'

const sharedModules = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
  '@wrongform/plugin-sdk', '@wrongform/plugin-sdk/client', '@wrongform/ui', '@wrongform/ui/icons', '@oxog/vld']
const apiPort = Number(process.env.WRONGFORM_DEV_API_PORT ?? '3000')
if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65_535) throw new RangeError('Invalid development API port')
const apiOrigin = `http://127.0.0.1:${apiPort}`

export default defineConfig({
  plugins: [tailwindcss(), runtimePlugins(apiOrigin)],
  base: '/admin/',
  resolve: { dedupe: ['react', 'react-dom'] },
  optimizeDeps: { include: ['react-dom'] },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api/v1/realtime': { target: apiOrigin, ws: true },
      '/api/': apiOrigin,
      '/files/': apiOrigin,
      '/_plugins/': apiOrigin,
      '/_modules/': apiOrigin,
      '^/admin/__editor-document/forms(?:/frm_[0-9A-HJKMNP-TV-Z]{26}/(?:builder(?:/preview)?|documents|submissions/sub_[0-9A-HJKMNP-TV-Z]{26}/edit))?/?$': {
        target: apiOrigin, rewrite: path => path.replace('/__editor-document', ''),
      },
    },
  },
  build: { rolldownOptions: {
    external: sharedModules,
    checks: { moduleLevelDirective: false },
    output: { strictExecutionOrder: true },
  } },
})
