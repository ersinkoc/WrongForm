import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const sharedModules = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
  '@wrongform/plugin-sdk', '@wrongform/plugin-sdk/client', '@wrongform/ui', '@wrongform/ui/icons', '@oxog/vld']

export default defineConfig({
  plugins: [tailwindcss()],
  base: '/admin/',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api/v1/realtime': { target: 'http://127.0.0.1:3000', ws: true },
      '/api/': 'http://127.0.0.1:3000',
      '/_plugins/': 'http://127.0.0.1:3000',
      '/_modules/': 'http://127.0.0.1:3000',
    },
  },
  build: { rolldownOptions: {
    external: sharedModules,
    checks: { moduleLevelDirective: false },
    output: { strictExecutionOrder: true },
  } },
})
