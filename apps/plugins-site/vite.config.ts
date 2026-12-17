import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: { rolldownOptions: { checks: { moduleLevelDirective: false }, output: { strictExecutionOrder: true } } },
})
