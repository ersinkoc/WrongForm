import { readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { updateSdkSpec } from './spec.ts'

interface PackageManifest {
  readonly name: string
  readonly exports: Readonly<Record<string, { readonly types?: string }>>
}

export async function reportSdkApi(directory: URL, mode: 'write' | 'check', specFile?: URL): Promise<boolean> {
  const packageFile = new URL('package.json', directory)
  const manifest = JSON.parse(await readFile(packageFile, 'utf8')) as PackageManifest
  const packagePath = fileURLToPath(directory)
  const entries = Object.keys(manifest.exports).sort().map(key => {
    const entry = key === '.' ? manifest.name : `${manifest.name}/${key.slice(2)}`
    const declaration = manifest.exports[key]?.types
    if (!declaration) throw new Error(`Missing published declarations for ${entry}`)
    return { entry, path: fileURLToPath(new URL(declaration, directory)) }
  })
  const sources = new Map<string, string>()
  const entryPaths = new Set(entries.map(entry => entry.path))
  const pending = new Set(entryPaths)
  for (const path of pending) {
    const source = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n').trimEnd()
    sources.set(path, source)
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (!fileName.startsWith('./') && !fileName.startsWith('../')) continue
      const { resolvedModule } = ts.resolveModuleName(fileName, path, { module: ts.ModuleKind.NodeNext }, ts.sys)
      if (!resolvedModule) throw new Error(`Missing SDK declaration ${fileName} referenced by ${path}`)
      const dependency = resolvedModule.resolvedFileName
      const local = relative(packagePath, dependency)
      if (isAbsolute(local) || local.split(sep)[0] === '..' || !/\.d\.(?:[cm]?ts)$/u.test(dependency)) {
        throw new Error(`SDK declaration ${fileName} in ${path} must resolve to a declaration in the package`)
      }
      pending.add(dependency)
    }
  }
  const sections = entries.map(({ entry, path }) => `## \`${entry}\`\n\n\`\`\`ts\n${sources.get(path)}\n\`\`\`\n`)
  const sharedPaths = [...sources.keys()].filter(path => !entryPaths.has(path)).sort()
  if (sharedPaths.length) {
    sections.push('## Shared declarations\n')
    for (const path of sharedPaths) {
      const label = relative(packagePath, path).split(sep).join('/')
      sections.push(`### Shared declarations in \`${label}\`\n\n\`\`\`ts\n${sources.get(path)}\n\`\`\`\n`)
    }
  }
  const header = '# Plugin SDK public API\n\nBu dosya `pnpm sdk:api` ile üretilir.\n'
  const output = [header, ...sections].join('\n')
  const target = new URL('api.md', directory)
  let specMatches = true
  if (specFile) {
    const root = manifest.exports['.']?.types
    const client = manifest.exports['./client']?.types
    if (!root || !client) throw new Error('The SDK spec requires both server and client declarations')
    const current = await readFile(specFile, 'utf8')
    const updated = updateSdkSpec(fileURLToPath(new URL(root, directory)), fileURLToPath(new URL(client, directory)), current)
    specMatches = current === updated
    if (mode === 'write' && !specMatches) await writeFile(specFile, updated)
  }
  if (mode === 'write') {
    await writeFile(target, output)
    return true
  }
  const current = await readFile(target, 'utf8').catch((error: unknown) => {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  })
  return current === output && specMatches
}

if (import.meta.main) {
  const directory = new URL('../../packages/plugin-sdk/', import.meta.url)
  const spec = new URL('../../docs/specs/06-plugin-sdk.md', import.meta.url)
  const matches = await reportSdkApi(directory, process.argv.includes('--check') ? 'check' : 'write', spec)
  if (!matches) {
    process.stderr.write('SDK API raporu veya katkı tablosu derlenmiş deklarasyonlarla eşleşmiyor. pnpm sdk:api komutunu çalıştırın.\n')
    process.exitCode = 1
  }
}
