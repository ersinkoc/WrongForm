import { readFile, mkdtemp, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pluginEntryNames, parsePluginManifest } from '@wrongform/kernel'
import { checkPluginDistribution } from '@wrongform/testing/check-distribution'
import { registryVersion } from '../src/catalog.ts'
import { readArchiveMember, unpackVerifiedArchive } from './registry-manifest.ts'

const receipt = readFileSync(0, 'utf8')
const writeReceipt = process.stdout.write.bind(process.stdout)

try {
  if (!/^[\da-f-]{36}$/u.test(receipt)) throw new Error('Invalid runner receipt')
  const version = registryVersion.parse(process.argv[2])
  const digest = process.argv[3] ?? ''
  if (!/^[\da-f]{128}$/u.test(digest)) throw new Error('Invalid archive digest')

  const archive = unpackVerifiedArchive(await readFile('/input.tgz'), digest)
  const manifestBytes = await readArchiveMember(archive, 'package/dist/plugin.json', 128 * 1024)
  const manifest = parsePluginManifest(JSON.parse(manifestBytes.toString('utf8')))
  if (manifest.version !== version) throw new Error('Unexpected published version')
  const directory = await mkdtemp('/checker/work/plugin-')
  await writeFile(join(directory, 'plugin.json'), manifestBytes)
  for (const entry of pluginEntryNames) {
    if (!manifest.entries[entry]) continue
    const name = `${entry}.js`
    const contents = await readArchiveMember(archive, `package/dist/${name}`, 8 * 1024 * 1024)
    await writeFile(join(directory, name), contents)
  }
  const issues = await checkPluginDistribution(directory)
  if (issues.length) process.exitCode = 1
  else writeReceipt(`\nwrongform-conformance:${receipt}\n`)
} catch {
  process.exitCode = 1
}
