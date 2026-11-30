import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: {
    rolldownOptions: {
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
