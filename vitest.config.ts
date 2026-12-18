import { playwright } from '@vitest/browser-playwright'
import { configDefaults, defineConfig } from 'vitest/config'

const timingReport = process.env.WRONGFORM_ENGINE_TIMING_REPORT
const capturesEngineTiming = process.argv.some(argument => argument === 'engine-timing' || argument === '--tagsFilter=engine-timing')

export default defineConfig({
  test: {
    ...(timingReport && capturesEngineTiming && { reporters: ['default', 'json'], outputFile: { json: timingReport } }),
    tags: [
      { name: 'engine-timing', description: 'Engine timing on an uninstrumented runtime' },
      { name: 'renderer-timing', description: 'React render timing on an uninstrumented browser' },
      { name: 'respondent-timing', description: 'HTTP submission timing against PostgreSQL' },
      { name: 'form-library-timing', description: 'HTTP form library timing against PostgreSQL' },
    ],
    // Leave CPU headroom for the measured Node and Chromium form-engine tests.
    maxWorkers: 4,
    coverage: {
      include: ['packages/schema/src/**/*.ts', 'packages/engine/src/**/*.ts', 'packages/kernel/src/**/*.ts', 'packages/builder-core/src/**/*.ts',
        'packages/workflow-engine/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/fixtures/**'],
      thresholds: {
        'packages/schema/src/**/*.ts': { lines: 95 },
        'packages/engine/src/**/*.ts': { lines: 95 },
        'packages/kernel/src/**/*.ts': { lines: 95 },
        'packages/builder-core/src/**/*.ts': { lines: 95 },
        'packages/workflow-engine/src/**/*.ts': { lines: 95 },
      },
    },
    projects: [
      {
        test: {
          name: 'node',
          include: [...configDefaults.include, 'apps/server/test/plugin-environments.e2e.ts'],
          exclude: ['**/node_modules/**', '**/dist/**', '**/*.browser.test.{ts,tsx}',
            ...(process.env.WRONGFORM_DB_SKIP_EDITOR === '1' ? ['**/builder-editor.integration.test.ts'] : []),
          ],
        },
      },
      {
        test: {
          name: 'chromium',
          include: [
            '**/*.browser.test.{ts,tsx}',
            'packages/{schema,engine,builder-core,workflow-engine}/src/**/*.test.ts',
          ],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
})
