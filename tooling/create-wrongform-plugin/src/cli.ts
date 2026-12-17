#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { CLIError, CLIImplementation } from '@oxog/cli'
import { v } from '@oxog/vld'
import type { EventData } from '@wrongform/plugin-sdk'
import { buildPluginPackage, checkPluginPackage } from './build.js'
import { developPlugin } from './dev.js'
import { scaffoldPlugin } from './scaffold.js'
import { templateNames } from './templates.js'

const json = v.json<EventData>()
const fixtureSchema = v.strictObject({
  platformConfig: v.record(json).exactOptional(),
  fieldValues: v.record(v.array(json)).exactOptional(),
  previousFieldProps: v.record(v.record(json)).exactOptional(),
  validatorInputs: v.record(v.strictObject({ value: json, params: json })).exactOptional(),
})
const pathOption = v.string().min(1)
const workspaceRoot = process.env.WRONGFORM_PLUGIN_WORKSPACE_ROOT
const app = new CLIImplementation({ name: 'wrongform-plugin', description: 'WrongForm plugin development tools', strict: true })

async function readFixture(path: unknown) {
  if (path === undefined) return {}
  const { platformConfig, fieldValues, previousFieldProps, validatorInputs } = fixtureSchema.parse(
    JSON.parse(await readFile(pathOption.parse(path), 'utf8')),
  )
  return {
    ...(platformConfig === undefined ? {} : { platformConfig }),
    ...(fieldValues === undefined ? {} : { fieldValues }),
    ...(previousFieldProps === undefined ? {} : { previousFieldProps }),
    ...(validatorInputs === undefined ? {} : { validatorInputs }),
  }
}

app.command('new')
  .describe('Create a plugin project')
  .argument('<id>', 'Plugin identifier')
  .option('--directory <path>', 'Parent directory', { default: workspaceRoot ?? process.cwd() })
  .option('--template <name>', 'field, country, locale, provider or workflow-step', { default: 'field' })
  .option('--author <name>', 'Plugin author', { default: 'WrongForm plugin author' })
  .option('--workspace', 'Use local WrongForm workspace packages')
  .action(async ({ args, options }) => {
    const destination = await scaffoldPlugin({
      id: pathOption.parse(args.id), parent: pathOption.parse(options.directory),
      template: v.enum(templateNames).parse(options.template), author: pathOption.parse(options.author).trim() || 'WrongForm plugin author',
      workspace: workspaceRoot !== undefined || options.workspace === true,
    })
    process.stdout.write(`Created ${destination}\n`)
  })

app.command('build')
  .describe('Build plugin bundles and distribution manifest')
  .option('--directory <path>', 'Plugin package directory', { default: process.cwd() })
  .option('--development', 'Build readable browser modules for development')
  .action(async ({ options }) => {
    const manifest = await buildPluginPackage(pathOption.parse(options.directory), { development: options.development === true })
    process.stdout.write(`Built ${manifest.id} ${manifest.version}\n`)
  })

app.command('check')
  .describe('Check built bundles and run plugin conformance')
  .option('--directory <path>', 'Plugin package directory', { default: process.cwd() })
  .option('--fixture <path>', 'JSON file containing conformance inputs')
  .action(async ({ options }) => {
    const issues = await checkPluginPackage(pathOption.parse(options.directory), await readFixture(options.fixture))
    if (issues.length) {
      const failures = issues.map(({ code, environment, name, message }) => [code, environment, name, message].filter(Boolean).join(' '))
      throw new CLIError(failures.join('\n'), 'CONFORMANCE_FAILED')
    }
    process.stdout.write('Plugin conformance passed\n')
  })

app.command('dev')
  .describe('Rebuild plugin bundles when sources change')
  .option('--directory <path>', 'Plugin package directory', { default: process.cwd() })
  .action(async ({ options }) => developPlugin(pathOption.parse(options.directory), fileURLToPath(import.meta.url)))

const argumentsFromShell = process.argv.slice(2)
await app.runAsync(argumentsFromShell.includes('--help') || argumentsFromShell.includes('-h') ? [] : argumentsFromShell)
