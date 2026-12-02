import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [tailwindcss()],
  base: '/_runtime/',
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    rolldownOptions: {
      external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
        '@wrongform/ui', '@wrongform/ui/icons', '@wrongform/plugin-sdk/client', '@oxog/vld'],
      checks: { moduleLevelDirective: false },
      output: { strictExecutionOrder: true },
    },
  },
})
