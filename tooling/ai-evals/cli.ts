import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { recordedBuilderReport } from './report.ts'
import { aggregateEvaluationReport } from './aggregate-report.ts'
import { recordedTranslationReport } from './translation-report.ts'

const usage = 'pnpm ai-eval --feature <builder.generate|builder.translate|data.ask> [--model ollama:<model>] [--report <output.json>]'
const referenceOptions = new Set([
  'WRONGFORM_AI_EVAL_REFERENCE_MODEL', 'WRONGFORM_AI_EVAL_ORIGIN', 'WRONGFORM_AI_EVAL_TENANT', 'WRONGFORM_AI_EVAL_WORKSPACE', 'WRONGFORM_AI_EVAL_KEY',
])

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: {
      feature: { type: 'string' }, model: { type: 'string' }, report: { type: 'string' }, help: { type: 'boolean' },
    } })
    if (values.help) process.stdout.write(usage + '\n')
    else {
      const feature = values.feature
      if (feature !== 'builder.generate' && feature !== 'builder.translate' && feature !== 'data.ask') throw new Error(usage)
      const model = values.model === undefined ? undefined : /^ollama:([A-Za-z0-9][A-Za-z0-9._:/-]{0,239})$/u.exec(values.model)?.[1]
      if (values.model !== undefined && (!model || feature !== 'data.ask')) throw new Error(usage)
      if (model && process.env.WRONGFORM_OLLAMA_CLOUD_DISABLED !== 'true') throw new Error('Disable Ollama cloud features and set WRONGFORM_OLLAMA_CLOUD_DISABLED=true for the reference run')
      const base = resolve(values.report ?? `test-results/ai-evals/${feature}${model ? '.reference' : ''}.json`).replace(/\.json$/u, '')
      const json = base + '.json'
      const markdown = base + '.md'
      const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !referenceOptions.has(name)))
      const cwd = fileURLToPath(new URL('../..', import.meta.url))
      const aggregate = feature === 'data.ask'
      const translation = feature === 'builder.translate'
      const env = { ...environment, WRONGFORM_AI_EVAL_RECORDED: model ? '0' : '1', WRONGFORM_AI_EVAL_REPORT: json,
        ...(model && { WRONGFORM_AI_EVAL_REFERENCE_MODEL: model }),
        ...(aggregate && { WRONGFORM_DATABASE_TESTS: '1' }),
        ...(translation && { WRONGFORM_AI_EVAL_RECORDED_TRANSLATION: '1' }) }
      if (aggregate || translation) {
        const targets = ['--filter=@wrongform/server', ...(aggregate ? ['--filter=@wrongform/plugin-core-fields'] : []),
          ...(model ? ['--filter=@wrongform/plugin-ai-ollama'] : [])]
        const built = spawnSync('pnpm', ['exec', 'turbo', 'run', 'build', ...targets], { cwd, env, stdio: 'inherit' })
        if (built.status !== 0) throw new Error(`Could not build the ${feature} evaluation`)
      }
      const testPath = aggregate ? 'packages/postgres/src/ask-recorded-eval.integration.test.ts'
        : translation ? 'apps/server/test/ai-evals/translation-eval.test.ts' : undefined
      const command = testPath ? ['exec', 'vitest', 'run', '--project', 'node', '--maxWorkers=1', testPath] : ['eval:builder']
      const evaluated = spawnSync('pnpm', command, { cwd, env, stdio: 'inherit' })
      if (evaluated.status !== 0) throw new Error(`The ${feature} evaluation did not finish`)
      const result: unknown = JSON.parse(await readFile(json, 'utf8'))
      const renderRecorded = translation ? recordedTranslationReport : recordedBuilderReport
      const report = aggregate ? aggregateEvaluationReport(result) : { markdown: renderRecorded(result), passed: true }
      await writeFile(markdown, report.markdown)
      process.stdout.write(`Evaluation reports\n${json}\n${markdown}\n`)
      if (!report.passed) throw new Error('The local reference model did not meet the evaluation thresholds')
    }
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'The AI evaluation could not run') + '\n')
    process.exitCode = 1
  }
}
