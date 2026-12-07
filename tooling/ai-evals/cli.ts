import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { recordedBuilderReport } from './report.ts'
import { recordedAggregateReport } from './aggregate-report.ts'

const usage = 'pnpm ai-eval --feature <builder.generate|data.ask> [--report <output.json>]'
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
      if (feature !== 'builder.generate' && feature !== 'data.ask') throw new Error(usage)
      const base = resolve(values.report ?? `test-results/ai-evals/${feature}.json`).replace(/\.json$/u, '')
      const json = base + '.json'
      const markdown = base + '.md'
      const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !referenceOptions.has(name)))
      const cwd = fileURLToPath(new URL('../..', import.meta.url))
      const aggregate = feature === 'data.ask'
      const env = { ...environment, WRONGFORM_AI_EVAL_RECORDED: '1', WRONGFORM_AI_EVAL_REPORT: json,
        ...(aggregate && { WRONGFORM_DATABASE_TESTS: '1' }) }
      if (aggregate) {
        const built = spawnSync('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@wrongform/server', '--filter=@wrongform/plugin-core-fields'],
          { cwd, env, stdio: 'inherit' })
        if (built.status !== 0) throw new Error('Could not build the recorded aggregate evaluation')
      }
      const command = aggregate
        ? ['exec', 'vitest', 'run', '--project', 'node', '--maxWorkers=1', 'packages/postgres/src/ask-recorded-eval.integration.test.ts']
        : ['eval:builder']
      const evaluated = spawnSync('pnpm', command, { cwd, env, stdio: 'inherit' })
      if (evaluated.status !== 0) throw new Error(`The recorded ${feature} evaluation did not finish`)
      const result: unknown = JSON.parse(await readFile(json, 'utf8'))
      await writeFile(markdown, aggregate ? recordedAggregateReport(result) : recordedBuilderReport(result))
      process.stdout.write(`Evaluation reports\n${json}\n${markdown}\n`)
    }
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'The AI evaluation could not run') + '\n')
    process.exitCode = 1
  }
}
