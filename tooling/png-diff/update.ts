import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const referencePath = /^(apps\/server\/test\/visual|plugins\/pdf-(?:designer|overlay)\/test)\/baselines\/([a-z0-9-]+)\/([1-9]\d*\.png)$/u
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const usage = 'pnpm visual:update --artifact <test-results PNG> --baseline <reference PNG> --approved-sha256 <SHA-256>'

export async function updateVisualReference(root: string, input: { readonly artifact: string; readonly baseline: string; readonly approvedSha256: string }) {
  const directory = await realpath(root)
  const [artifact, baseline] = await Promise.all([input.artifact, input.baseline].map(path => realpath(resolve(directory, path))))
  if (!artifact || !baseline) throw new Error('Both the generated image and its existing reference are required')
  const workspacePath = (path: string) => relative(directory, path).split(sep).join('/')
  const from = workspacePath(artifact)
  const to = workspacePath(baseline)
  const [, family, fixture, page] = referencePath.exec(to) ?? []
  const prefix = family === 'plugins/pdf-designer/test' ? 'designed-' : family === 'plugins/pdf-overlay/test' ? 'overlay-' : ''
  if (!family || !fixture || !page || !from.startsWith('test-results/pdf-visual/') || !from.endsWith('/' + prefix + fixture + '/' + page)) {
    throw new Error('Choose a generated visual-test PNG and its matching PDF reference page')
  }
  const bytes = await readFile(artifact)
  if (!bytes.subarray(0, pngSignature.length).equals(pngSignature)) throw new Error('The generated file is not a PNG')
  if (createHash('sha256').update(bytes).digest('hex') !== input.approvedSha256) {
    throw new Error('The generated PNG differs from the approved SHA-256')
  }
  const temporary = await mkdtemp(join(dirname(baseline), '.visual-update-'))
  try {
    const replacement = join(temporary, 'reference.png')
    await writeFile(replacement, bytes)
    await rename(replacement, baseline)
  } finally { await rm(temporary, { recursive: true, force: true }) }
  return to
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    artifact: { type: 'string' }, baseline: { type: 'string' }, 'approved-sha256': { type: 'string' }, help: { type: 'boolean' },
  } })
  if (values.help) process.stdout.write(usage + '\n')
  else if (!values.artifact || !values.baseline || !values['approved-sha256']) {
    process.stderr.write(usage + '\n')
    process.exitCode = 1
  } else {
    try {
      const file = await updateVisualReference(fileURLToPath(new URL('../..', import.meta.url)), {
        artifact: values.artifact, baseline: values.baseline, approvedSha256: values['approved-sha256'],
      })
      process.stdout.write(file + '\n')
    } catch (error) {
      process.stderr.write((error instanceof Error ? error.message : 'The approved PDF reference could not be updated') + '\n')
      process.exitCode = 1
    }
  }
}
