import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { recordedBuilderReport } from './report.ts'

const usage = 'pnpm ai-eval --feature builder.generate [--report <output.json>]'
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
      if (values.feature !== 'builder.generate') throw new Error(usage)
      const base = resolve(values.report ?? 'test-results/ai-evals/builder.generate.json').replace(/\.json$/u, '')
      const json = base + '.json'
      const markdown = base + '.md'
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !referenceOptions.has(name)))
      const evaluated = spawnSync('pnpm', ['eval:builder'], {
        cwd: fileURLToPath(new URL('../..', import.meta.url)),
        env: { ...env, WRONGFORM_AI_EVAL_RECORDED: '1', WRONGFORM_AI_EVAL_REPORT: json }, stdio: 'inherit',
      })
      if (evaluated.status !== 0) throw new Error('The recorded builder evaluation did not finish')
      const result: unknown = JSON.parse(await readFile(json, 'utf8'))
      await writeFile(markdown, recordedBuilderReport(result))
      process.stdout.write(`Evaluation reports\n${json}\n${markdown}\n`)
    }
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'The AI evaluation could not run') + '\n')
    process.exitCode = 1
  }
}
