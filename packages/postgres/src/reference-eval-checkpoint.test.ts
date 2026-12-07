import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { referenceEvalCheckpoint } from './reference-eval-checkpoint.js'

const result = v.strictObject({ matched: v.boolean(), elapsedMs: v.number(), promptVersion: v.number() })
const score = { matched: false, elapsedMs: 42, promptVersion: 2 }

test('resumes scored cases for the same model, dataset and prompt without accepting response content', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-reference-eval-'))
  const prompt = join(directory, 'prompt.md')
  const provider = join(directory, 'provider.ts')
  const options = { output: join(directory, 'report.json.progress'), label: 'rule',
    model: { model: 'fixture:1', digest: '0'.repeat(64) }, resume: false, cases: [{ id: 'case-001' }],
    inputs: [pathToFileURL(prompt), pathToFileURL(provider)] }
  const open = (settings: typeof options) => referenceEvalCheckpoint(settings, raw => result.parse(raw))
  try {
    await writeFile(prompt, 'original prompt')
    await writeFile(provider, 'original provider')
    const first = await open(options)
    await first.write('case-001', score)
    expect(() => first.write('case-002', { ...score, response: 'raw text' })).toThrow()
    await expect(first.read('../case-001')).rejects.toThrow()
    const resumed = await open({ ...options, resume: true })
    await expect(resumed.read('case-001')).resolves.toEqual(score)
    await expect(resumed.read('case-002')).resolves.toBeUndefined()
    await expect(open({ ...options, resume: true, cases: [] })).rejects.toThrow('different model or fixture')
    await expect(open({ ...options, resume: true, model: { ...options.model, digest: 'f'.repeat(64) } })).rejects.toThrow('different model or fixture')
    await writeFile(prompt, 'new prompt')
    await expect(open({ ...options, resume: true })).rejects.toThrow('different model or fixture')
    await writeFile(prompt, 'original prompt')
    await writeFile(provider, 'new provider')
    await expect(open({ ...options, resume: true })).rejects.toThrow('different model or fixture')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
