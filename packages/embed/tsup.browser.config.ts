import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/browser.ts'],
  format: ['iife'],
  platform: 'browser',
  noExternal: ['@oxog/vld'],
  minify: true,
})
