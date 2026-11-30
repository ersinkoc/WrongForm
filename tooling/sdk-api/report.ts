import { readFile, writeFile } from 'node:fs/promises'

interface PackageManifest {
  readonly name: string
  readonly exports: Readonly<Record<string, { readonly types?: string }>>
}

export async function reportSdkApi(directory: URL, mode: 'write' | 'check'): Promise<boolean> {
  const packageFile = new URL('package.json', directory)
  const manifest = JSON.parse(await readFile(packageFile, 'utf8')) as PackageManifest
  const sections = await Promise.all(Object.keys(manifest.exports).sort().map(async key => {
    const entry = key === '.' ? manifest.name : `${manifest.name}/${key.slice(2)}`
    const declaration = manifest.exports[key]?.types
    if (!declaration) throw new Error(`Missing published declarations for ${entry}`)
    const source = (await readFile(new URL(declaration, directory), 'utf8')).replaceAll('\r\n', '\n').trimEnd()
    return `## \`${entry}\`\n\n\`\`\`ts\n${source}\n\`\`\`\n`
  }))
  const header = '# Plugin SDK public API\n\nBu dosya `pnpm sdk:api` ile üretilir.\n'
  const output = [header, ...sections].join('\n')
  const target = new URL('api.md', directory)
  if (mode === 'write') {
    await writeFile(target, output)
    return true
  }
  const current = await readFile(target, 'utf8').catch((error: unknown) => {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  })
  return current === output
}

if (import.meta.main) {
  const directory = new URL('../../packages/plugin-sdk/', import.meta.url)
  const matches = await reportSdkApi(directory, process.argv.includes('--check') ? 'check' : 'write')
  if (!matches) {
    process.stderr.write('SDK API raporu derlenmiş deklarasyonlarla eşleşmiyor. pnpm sdk:api komutunu çalıştırın.\n')
    process.exitCode = 1
  }
}
