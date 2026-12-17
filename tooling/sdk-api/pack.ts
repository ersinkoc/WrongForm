import { execFile } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../..', import.meta.url))
const releasePackages = ['schema', 'engine', 'plugin-sdk'] as const
type ReleasePackage = typeof releasePackages[number]
const releasedNames = new Set<string>(releasePackages.map(name => `@wrongform/${name}`))
const versionNumber = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u
const distributionFile = v.string().regex(/^\.\/dist\/(?:[\w-]+\/)*[\w-]+\.(?:d\.ts|js)$/u)
const packageManifest = v.object({
  name: v.string(),
  type: v.literal('module'),
  exports: v.record(v.string(), v.object({ types: distributionFile, import: distributionFile })),
  dependencies: v.record(v.string(), v.string()),
})

export function releaseManifest(input: unknown, name: ReleasePackage, version: string) {
  if (!versionNumber.test(version)) throw new Error('Expected a stable version in MAJOR.MINOR.PATCH form')
  const { name: packageName, type, exports, dependencies } = packageManifest.parse(input)
  if (packageName !== `@wrongform/${name}`) throw new Error(`Expected @wrongform/${name}, received ${packageName}`)
  const resolvedDependencies = Object.fromEntries(Object.entries(dependencies).map(([dependency, requirement]) => {
    if (releasedNames.has(dependency)) return [dependency, version]
    if (dependency.startsWith('@wrongform/')) throw new Error(`${dependency} is outside the SDK release set`)
    if (!versionNumber.test(requirement)) throw new Error(`${dependency} must use a registry version`)
    return [dependency, requirement]
  }))
  return {
    name: packageName, version, type, license: 'MIT', files: ['dist'], publishConfig: { access: 'public' },
    exports, dependencies: resolvedDependencies,
  }
}

async function packSdk(version: string, output?: string) {
  const destination = output === undefined ? undefined : resolve(output)
  const temporary = await mkdtemp(join(destination ? dirname(destination) : tmpdir(), '.wrongform-sdk-'))
  try {
    const archives = join(temporary, 'archives')
    const consumer = join(temporary, 'consumer')
    await Promise.all([mkdir(archives), mkdir(consumer)])
    for (const name of releasePackages) {
      const source = join(root, 'packages', name)
      const target = join(temporary, name)
      const manifest = releaseManifest(JSON.parse(await readFile(join(source, 'package.json'), 'utf8')), name, version)
      await mkdir(target)
      await cp(join(source, 'dist'), join(target, 'dist'), { recursive: true })
      await cp(join(root, 'LICENSE'), join(target, 'LICENSE'))
      await writeFile(join(target, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
      await Promise.all(Object.values(manifest.exports).flatMap(entry => Object.values(entry).map(path => access(join(target, path)))))
      await run('npm', ['pack', '--ignore-scripts', '--pack-destination', archives], { cwd: target, timeout: 30_000 })
    }

    const archive = (name: ReleasePackage) => `file:../archives/wrongform-${name}-${version}.tgz`
    await writeFile(join(consumer, 'package.json'), JSON.stringify({
      name: 'wrongform-sdk-consumer', private: true, type: 'module',
      dependencies: { '@wrongform/plugin-sdk': archive('plugin-sdk') },
      overrides: { '@wrongform/engine': archive('engine'), '@wrongform/schema': archive('schema') },
    }))
    await run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'], { cwd: consumer, timeout: 90_000 })
    await run('npm', ['ls', '--all'], { cwd: consumer, timeout: 30_000 })
    await cp(join(root, 'tooling/sdk-api/packed-consumer.mts'), join(consumer, 'consumer.mts'))
    await run(process.execPath, [join(root, 'node_modules/typescript-native/bin/tsc'),
      '--target', 'es2023', '--module', 'nodenext', '--strict', '--noEmit', 'consumer.mts'], { cwd: consumer, timeout: 30_000 })
    await run(process.execPath, ['consumer.mts'], { cwd: consumer, timeout: 30_000 })

    if (destination) {
      await mkdir(destination)
      try {
        await rename(archives, destination)
      } catch (error) {
        await rmdir(destination).catch(() => undefined)
        throw error
      }
    }
    process.stdout.write(`SDK ${version}: three archives verified with the independent Node.js and TypeScript consumer.\n`)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [version, output, ...extra] = process.argv.slice(2)
  if (!version || extra.length) throw new Error('Usage: pnpm sdk:release:check <version> [output-directory]')
  await packSdk(version, output)
}
