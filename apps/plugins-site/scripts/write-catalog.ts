import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { collectCatalog } from './catalog.ts'
import { discoverNpmPlugins } from './npm-catalog.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const cli = fileURLToPath(new URL('../node_modules/@wrongform/create-wrongform-plugin/dist/cli.js', import.meta.url))
const output = new URL('../dist/plugin-catalog.json', import.meta.url)
const run = promisify(execFile)

const [workspace, registry] = await Promise.all([collectCatalog(root, async directory => {
  try {
    await run(process.execPath, [cli, 'check', '--directory', directory], { timeout: 45_000, maxBuffer: 64 * 1024 })
    return true
  } catch {
    return false
  }
}, new Date()), discoverNpmPlugins()])
const catalog = { ...workspace, registry }

await writeFile(output, JSON.stringify(catalog, null, 2) + '\n')
process.stdout.write(`npm discovery ${registry.state}: ${registry.items.length} packages\n`)
const failures = catalog.items.filter(item => !item.compatible)
process.stdout.write(`Verified ${catalog.items.length - failures.length} of ${catalog.items.length} workspace plugins against kernel ${catalog.kernel}\n`)
if (failures.length) {
  process.stderr.write('Conformance failed for ' + failures.map(item => item.name).join(', ') + '\n')
  process.exitCode = 1
}
