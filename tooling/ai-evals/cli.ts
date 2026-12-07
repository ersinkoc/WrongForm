import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { localBuilderReport, recordedBuilderReport } from './report.ts'
import { aggregateEvaluationReport } from './aggregate-report.ts'
import { recordedTranslationReport, referenceTranslationReport } from './translation-report.ts'
import { pdfTemplateEvaluationReport } from './template-report.ts'
import { digitizeEvaluationReport } from './digitize-report.ts'
import { ruleEvaluationReport } from './rule-report.ts'
import { classificationEvaluationReport } from './classification-report.ts'
import { extractionEvaluationReport } from './extraction-report.ts'

const usage = 'pnpm ai-eval --feature <builder.generate|builder.rule|builder.translate|data.ask|template.generate|digitize|submission.classify|submission.extract> [--model ollama:<model>] [--report <output.json>] [--resume]'
const referenceOptions = new Set([
  'WRONGFORM_AI_EVAL_EXTRACTION', 'WRONGFORM_AI_EVAL_EXTRACTION_ARTIFACTS', 'WRONGFORM_AI_EVAL_CLASSIFICATION', 'WRONGFORM_AI_EVAL_REFERENCE_TRANSLATION', 'WRONGFORM_AI_EVAL_RECORDED_TRANSLATION', 'WRONGFORM_AI_EVAL_RULE', 'WRONGFORM_AI_EVAL_RESUME', 'WRONGFORM_AI_EVAL_DIGITIZE_RESUME', 'WRONGFORM_AI_EVAL_DIGITIZE', 'WRONGFORM_AI_EVAL_DIGITIZE_ARTIFACTS', 'WRONGFORM_AI_EVAL_PDF_TEMPLATE', 'WRONGFORM_AI_EVAL_TEMPLATE_ARTIFACTS', 'WRONGFORM_AI_EVAL_REFERENCE_MODEL', 'WRONGFORM_AI_EVAL_ORIGIN', 'WRONGFORM_AI_EVAL_TENANT', 'WRONGFORM_AI_EVAL_WORKSPACE', 'WRONGFORM_AI_EVAL_KEY',
])

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: {
      feature: { type: 'string' }, model: { type: 'string' }, report: { type: 'string' }, resume: { type: 'boolean' }, help: { type: 'boolean' },
    } })
    if (values.help) process.stdout.write(usage + '\n')
    else {
      const feature = values.feature
      if (feature !== 'builder.generate' && feature !== 'builder.translate' && feature !== 'builder.rule' && feature !== 'data.ask' && feature !== 'template.generate' && feature !== 'digitize' && feature !== 'submission.classify' && feature !== 'submission.extract') throw new Error(usage)
      const model = values.model === undefined ? undefined : /^ollama:([A-Za-z0-9][A-Za-z0-9._:/-]{0,239})$/u.exec(values.model)?.[1]
      const template = feature === 'template.generate'
      const digitize = feature === 'digitize'
      const rule = feature === 'builder.rule'
      const classification = feature === 'submission.classify'
      const extraction = feature === 'submission.extract'
      const translation = feature === 'builder.translate'
      const builderReference = feature === 'builder.generate' && Boolean(model)
      if (values.resume && (!model || !(digitize || rule || classification || extraction || translation))) {
        throw new Error('Resume requires a digitization, rule, classification, document extraction, or translation reference model and the same report path')
      }
      if (values.model !== undefined && !model) throw new Error(usage)
      if (model && process.env.WRONGFORM_OLLAMA_CLOUD_DISABLED !== 'true') throw new Error('Disable Ollama cloud features and set WRONGFORM_OLLAMA_CLOUD_DISABLED=true for the reference run')
      const base = resolve(values.report ?? `test-results/ai-evals/${feature}${model ? '.reference' : ''}.json`).replace(/\.json$/u, '')
      const json = base + '.json'
      const markdown = base + '.md'
      const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !referenceOptions.has(name)))
      const cwd = fileURLToPath(new URL('../..', import.meta.url))
      const aggregate = feature === 'data.ask'
      const env = { ...environment, WRONGFORM_AI_EVAL_RECORDED: model ? '0' : '1', WRONGFORM_AI_EVAL_REPORT: json,
        ...(model && { WRONGFORM_AI_EVAL_REFERENCE_MODEL: model }),
        ...(values.resume && !digitize && { WRONGFORM_AI_EVAL_RESUME: '1' }),
        ...((aggregate || template || digitize || rule || classification || extraction || builderReference || (translation && model)) && { WRONGFORM_DATABASE_TESTS: '1' }),
        ...(template && { WRONGFORM_AI_EVAL_PDF_TEMPLATE: '1', WRONGFORM_AI_EVAL_TEMPLATE_ARTIFACTS: base + '-pdf' }),
        ...(digitize && { WRONGFORM_AI_EVAL_DIGITIZE: '1', WRONGFORM_AI_EVAL_DIGITIZE_ARTIFACTS: base + '-sources',
          ...(values.resume && { WRONGFORM_AI_EVAL_DIGITIZE_RESUME: '1' }) }),
        ...(rule && { WRONGFORM_AI_EVAL_RULE: '1' }),
        ...(classification && { WRONGFORM_AI_EVAL_CLASSIFICATION: '1' }),
        ...(extraction && { WRONGFORM_AI_EVAL_EXTRACTION: '1', WRONGFORM_AI_EVAL_EXTRACTION_ARTIFACTS: base + '-sources' }),
        ...(translation && (model ? { WRONGFORM_AI_EVAL_REFERENCE_TRANSLATION: '1' } : { WRONGFORM_AI_EVAL_RECORDED_TRANSLATION: '1' })) }
      if (template) {
        const image = 'wrongform-renderer:visual'
        const available = spawnSync('docker', ['image', 'inspect', image], { cwd, env, stdio: 'ignore' })
        if (available.status !== 0) {
          const built = spawnSync('docker', ['build', '--platform', 'linux/amd64', '--target', 'visual', '-t', image,
            '-f', 'deploy/renderer.Dockerfile', '.'], { cwd, env, stdio: 'inherit' })
          if (built.status !== 0) throw new Error('Could not build the Chromium visual renderer')
        }
      }
      if (aggregate || translation || template || digitize || rule || classification || extraction || builderReference) {
        const targets = ['--filter=@wrongform/server', ...((aggregate || template) ? ['--filter=@wrongform/plugin-core-fields'] : []),
          ...(template ? ['--filter=@wrongform/testing', '--filter=@wrongform/plugin-pdf-designer', '--filter=@wrongform/plugin-pdf-chromium'] : []),
          ...(model ? ['--filter=@wrongform/plugin-ai-ollama'] : []),
          ...(classification || extraction ? ['--filter=@wrongform/plugin-ai-pii-guard'] : [])]
        const built = spawnSync('pnpm', ['exec', 'turbo', 'run', 'build', ...targets], { cwd, env, stdio: 'inherit' })
        if (built.status !== 0) throw new Error(`Could not build the ${feature} evaluation`)
      }
      const testPaths = {
        'data.ask': 'packages/postgres/src/ask-recorded-eval.integration.test.ts',
        'template.generate': 'packages/postgres/src/template-eval.integration.test.ts',
        digitize: 'packages/postgres/src/digitize-eval.integration.test.ts',
        'builder.rule': 'packages/postgres/src/rule-eval.integration.test.ts',
        'submission.classify': 'packages/postgres/src/classification-eval.integration.test.ts',
        'submission.extract': 'packages/postgres/src/extraction-eval.integration.test.ts',
        'builder.translate': model ? 'packages/postgres/src/translation-reference.integration.test.ts' : 'packages/postgres/src/translation-recorded-eval.test.ts',
      }
      const testPath = feature === 'builder.generate' ? undefined : testPaths[feature]
      const command = testPath ? ['exec', 'vitest', 'run', '--project', 'node', '--maxWorkers=1', testPath] : ['eval:builder']
      const evaluated = spawnSync('pnpm', command, { cwd, env, stdio: 'inherit' })
      if (evaluated.status !== 0) throw new Error(`The ${feature} evaluation did not finish`)
      const result: unknown = JSON.parse(await readFile(json, 'utf8'))
      const structuredReports = { 'data.ask': aggregateEvaluationReport, 'template.generate': pdfTemplateEvaluationReport,
        digitize: digitizeEvaluationReport, 'builder.rule': ruleEvaluationReport, 'submission.classify': classificationEvaluationReport, 'submission.extract': extractionEvaluationReport }
      let report: { markdown: string; passed: boolean }
      if (feature === 'builder.generate') {
        report = model ? localBuilderReport(result) : { markdown: recordedBuilderReport(result), passed: true }
      } else if (feature === 'builder.translate') {
        report = model ? referenceTranslationReport(result) : { markdown: recordedTranslationReport(result), passed: true }
      } else report = structuredReports[feature](result)
      await writeFile(markdown, report.markdown)
      process.stdout.write(`Evaluation reports\n${json}\n${markdown}\n`)
      if (!report.passed) throw new Error(`The ${feature} evaluation did not meet its thresholds`)
    }
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : 'The AI evaluation could not run') + '\n')
    process.exitCode = 1
  }
}
