import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './packages/engine/test',
  testMatch: 'isomorphic.e2e.ts',
  timeout: 240_000,
  workers: 3,
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
})
