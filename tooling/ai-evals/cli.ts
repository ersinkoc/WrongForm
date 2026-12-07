import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { recordedBuilderReport } from './report.ts'
import { recordedAggregateReport } from './aggregate-report.ts'
import { recordedTranslationReport } from './translation-report.ts'

const usage = 'pnpm ai-eval --feature <builder.generate|builder.translate|data.ask> [--report <output.json>]'
const referenceOptions = new Set([
  'WRONGFORM_AI_EVAL_ORIGIN', 'WRONGFORM_AI_EVAL_TENANT', 'WRONGFORM_AI_EVAL_WORKSPACE', 'WRONGFORM_AI_EVAL_KEY',
])

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: {
      feature: { type: 'string' }, report: { type: 'string' }, help: { type: 'boolean' },
    } })
    if (values.help) process.stdout.write(usage + '\n')
    else {
      const feature = values.feature
      if (feature !== 'builder.generate' && feature !== 'builder.translate' && feature !== 'data.ask') throw new Error(usage)
      const base = resolve(values.report ?? `test-results/ai-evals/${feature}.json`).replace(/\.json$/u, '')
      const json = base + '.json'
      const markdown = base + '.md'
      const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !referenceOptions.has(name)))
      const cwd = fileURLToPath(new URL('../..', import.meta.url))
      const aggregate = feature === 'data.ask'
      const translation = feature === 'builder.translate'
      const env = { ...environment, WRONGFORM_AI_EVAL_RECORDED: '1', WRONGFORM_AI_EVAL_REPORT: json,
        ...(aggregate && { WRONGFORM_DATABASE_TESTS: '1' }), ...(translation && { WRONGFORM_AI_EVAL_RECORDED_TRANSLATION: '1' }) }
      if (aggregate || translation) {
        const targets = ['--filter=@wrongform/server', ...(aggregate ? ['--filter=@wrongform/plugin-core-fields'] : [])]
        const built = spawnSync('pnpm', ['exec', 'turbo', 'run', 'build', ...targets], { cwd, env, stdio: 'inherit' })
        if (built.status !== 0) throw new Error(`Could not build the recorded ${feature} evaluation`)
      }
      const testPath = aggregate ? 'packages/postgres/src/ask-recorded-eval.integration.test.ts'
        : translation ? 'apps/server/test/ai-evals/translation-eval.test.ts' : undefined
      const command = testPath ? ['exec', 'vitest', 'run', '--project', 'node', '--maxWorkers=1', testPath] : ['eval:builder']
      const evaluated = spawnSync('pnpm', command, { cwd, env, stdio: 'inherit' })
      if (evaluated.status !== 0) throw new Error(`The recorded ${feature} evaluation did not finish`)
      const result: unknown = JSON.parse(await readFile(json, 'utf8'))
      const render = aggregate ? recordedAggregateReport : translation ? recordedTranslationReport : recordedBuilderReport
      await writeFile(markdown, render(result))
      process.stdout.write(`Evaluation reports\n${json}\n${markdown}\n`)
    }
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'The AI evaluation could not run') + '\n')
    process.exitCode = 1
  }
}
