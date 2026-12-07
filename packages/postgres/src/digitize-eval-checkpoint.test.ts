import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { digitizeCheckpoint } from './digitize-eval-checkpoint.js'

const model = { model: 'fixture:0.1', digest: '0'.repeat(64) }
const extraction = { elapsedMs: 42, pages: [{ sections: [{ items: [{ label: 'Contact', inferredType: 'text' }] }] }] }

test('resumes atomic results for the same model and isolates a fresh run at the same report path', async () => {
  const output = await mkdtemp(join(tmpdir(), 'wrongform-eval-checkpoint-'))
  try {
    const first = await digitizeCheckpoint(output, model, false)
    await first.write('contact-form', extraction)
    const resumed = await digitizeCheckpoint(output, model, true)
    await expect(resumed.read('contact-form')).resolves.toEqual(extraction)
    await expect(resumed.read('pending-form')).resolves.toBeUndefined()
    await expect(digitizeCheckpoint(output, { ...model, digest: 'f'.repeat(64) }, true)).rejects.toThrow('different model or fixture')
    const fresh = await digitizeCheckpoint(output, model, false)
    await expect(fresh.read('contact-form')).resolves.toBeUndefined()
    await expect(first.read('contact-form')).resolves.toEqual(extraction)
  } finally { await rm(output, { recursive: true, force: true }) }
})
