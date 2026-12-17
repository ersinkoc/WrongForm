import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/*.node.ts', 'src/*.credentials.ts'],
  format: ['esm'],
  target: 'node24',
  noExternal: ['@wrongform/sdk'],
  clean: true,
})
