import { defineConfig } from 'vite'

const sharedModules = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
  '@wrongform/plugin-sdk', '@wrongform/plugin-sdk/client', '@wrongform/ui', '@wrongform/ui/icons', '@oxog/vld']

export default defineConfig({
  base: '/admin/',
  build: { rolldownOptions: {
    external: sharedModules,
    checks: { moduleLevelDirective: false },
    output: { strictExecutionOrder: true },
  } },
})
