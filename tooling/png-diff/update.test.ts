import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { updateVisualReference } from './update.js'

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=', 'base64')
const reference = 'apps/server/test/visual/baselines/applied-form/1.png'
const artifact = 'test-results/pdf-visual/run-fixture/applied-form/1.png'
const approvedSha256 = createHash('sha256').update(pixel).digest('hex')

test('replaces only the matching page with exactly the approved PNG', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-visual-baseline-test-'))
  const previous = Buffer.from('previous visual reference')
  try {
    async function prepare(path: string, bytes: Uint8Array) {
      const file = join(directory, path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, bytes)
      return file
    }
    const target = await prepare(reference, previous)
    await prepare(artifact, pixel)
    const unrelated = await prepare('test-results/pdf-visual/run-fixture/other-form/1.png', pixel)

    await expect(updateVisualReference(directory, { artifact, baseline: reference, approvedSha256: '0'.repeat(64) }))
      .rejects.toThrow('differs from the approved SHA-256')
    await expect(updateVisualReference(directory, { artifact: unrelated, baseline: reference, approvedSha256 }))
      .rejects.toThrow('matching PDF reference page')
    expect(await readFile(target)).toEqual(previous)
    expect(await updateVisualReference(directory, { artifact, baseline: reference, approvedSha256 })).toBe(reference)
    expect(await readFile(target)).toEqual(pixel)
  } finally { await rm(directory, { force: true, recursive: true }) }
})
