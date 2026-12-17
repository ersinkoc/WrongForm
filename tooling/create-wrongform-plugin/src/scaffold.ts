import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { findPackageJSON } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { v } from '@oxog/vld'
import { kernelVersion, pluginEntryNames, versionSchema, WfError } from '@wrongform/kernel'
import { pluginIdSchema } from '@wrongform/schema'
import { pluginTemplate } from './templates.js'
import type { TemplateName } from './templates.js'

export interface ScaffoldOptions {
  readonly parent: string
  readonly id: string
  readonly template: TemplateName
  readonly author: string
  readonly workspace: boolean
}

const metadataSchema = v.object({ version: versionSchema })

async function installedVersion(name: string): Promise<string> {
  const metadata = findPackageJSON(name, import.meta.url)
  if (!metadata) throw new WfError('plugin.tooling_dependency', `Cannot find the installed version of ${name}`)
  return metadataSchema.parse(JSON.parse(await readFile(metadata, 'utf8'))).version
}

export async function scaffoldPlugin(options: ScaffoldOptions): Promise<string> {
  const { author, workspace } = options
  const id = pluginIdSchema.parse(options.id)
  const template = await pluginTemplate(options.template, id)
  const toolMetadata = new URL('../package.json', import.meta.url)
  const toolVersion = metadataSchema.parse(JSON.parse(await readFile(toolMetadata, 'utf8'))).version
  const dependency = (name: string) => workspace ? 'workspace:*' : installedVersion(name)
  const [sdk, testing, vld] = await Promise.all([
    dependency('@wrongform/plugin-sdk'), dependency('@wrongform/testing'), installedVersion('@oxog/vld'),
  ])
  const version = '0.1.0'
  const metadata = {
    name: `wrongform-plugin-${id}`, version, type: 'module', author, license: 'MIT', files: ['dist', 'migrations'],
    scripts: { build: 'wrongform-plugin build', check: 'wrongform-plugin check', dev: 'wrongform-plugin dev', test: 'vitest run', typecheck: 'tsc --noEmit' },
    dependencies: { '@wrongform/plugin-sdk': sdk, '@oxog/vld': vld, ...(template.entries.runtime ? { react: '19.3.1' } : {}) },
    devDependencies: {
      '@wrongform/create-wrongform-plugin': workspace ? 'workspace:*' : toolVersion,
      '@wrongform/testing': testing, typescript: '7.0.2', vitest: '5.1.2',
      ...(template.entries.runtime ? { '@types/react': '19.3.3' } : {}),
    },
  }
  const manifest = {
    id, version, engine: `^${kernelVersion}`, author, license: 'MIT', trust: 'platform',
    displayName: { en: id }, description: { en: `WrongForm ${options.template} plugin` },
    contributes: template.contributes, entries: template.entries,
  }
  const entries = pluginEntryNames.filter(name => template.entries[name] !== undefined)
  const imports = entries.map(name => `import ${name} from '../${template.entries[name]?.slice(2).replace(/\.tsx?$/, '.js')}'`)
  const files = {
    ...template.sources,
    'package.json': `${JSON.stringify(metadata, null, 2)}\n`,
    'tsconfig.json': `${JSON.stringify({
      compilerOptions: {
        strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, verbatimModuleSyntax: true,
        target: 'ES2023', module: 'NodeNext', jsx: 'react-jsx', noEmit: true, skipLibCheck: true,
      },
      include: ['src', 'test', 'wrongform.plugin.ts'],
    }, null, 2)}\n`,
    'wrongform.plugin.ts': `import { definePlugin } from '@wrongform/plugin-sdk'\n\nexport default definePlugin(${JSON.stringify(manifest, null, 2)})\n`,
    'test/conformance.test.ts': [
      "import { runConformance } from '@wrongform/testing'",
      "import plugin from '../wrongform.plugin.js'", ...imports, '',
      `runConformance(plugin, { entries: { ${entries.join(', ')} } })`, '',
    ].join('\n'),
    '.gitignore': 'node_modules/\ndist/\ncoverage/\n',
  }
  const target = resolve(options.parent, id)
  await mkdir(dirname(target), { recursive: true })
  await mkdir(target)
  try {
    for (const [path, contents] of Object.entries(files)) {
      const destination = join(target, path)
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, contents, { flag: 'wx' })
    }
  } catch (error) {
    await rm(target, { recursive: true, force: true })
    throw error
  }
  return target
}
