import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGuardian } from '@oxog/codeguardian'
import { architecturePlugin, purePackageViolations, readManifest } from './architecture.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const guardian = createGuardian({
  rootDir: root,
  autoDiscover: false,
})
guardian.use(architecturePlugin(root))

const result = await guardian.run({ plugins: ['wrongform'] })
process.stdout.write(guardian.format(result) + '\n')
if (result.stats.filesAnalyzed === 0) {
  process.stderr.write('CodeGuardian found no source files. Check the source patterns.\n')
  process.exitCode = 1
}
if (result.blocked) process.exitCode = 1

for (const name of ['schema', 'engine', 'kernel', 'plugin-sdk']) {
  const manifest = `packages/${name}/package.json`
  const path = resolve(root, manifest)
  if (!existsSync(path)) continue
  for (const dependency of purePackageViolations(name, readManifest(path))) {
    process.stderr.write(`${manifest} - wrongform/runtime-dependencies - ${dependency}\n`)
    process.exitCode = 1
  }
}
