import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { digitizeCases } from '@wrongform/ai-evals/digitize-cases'
import { digitizeFieldType } from '@wrongform/kernel'

const digest = v.string().regex(/^[a-f0-9]{64}$/u)
const checkpoint = v.strictObject({ model: v.string().min(1), digest, fixture: digest, run: v.string().uuid() })
const pages = v.array(v.object({ sections: v.array(v.object({ items: v.array(v.object({
  label: v.string().min(1), inferredType: digitizeFieldType, bbox: v.unknown().exactOptional(),
})) })) }))
const result = v.strictObject({ elapsedMs: v.number().int().nonnegative(), pages })

type Model = { readonly model: string; readonly digest: string }
const versionedInputs = [
  new URL('../../../tooling/ai-evals/datasets/digitize/source.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/prompts/digitize/2.md', import.meta.url),
]

async function atomicJson(path: string, value: unknown) {
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(value) + '\n')
  await rename(temporary, path)
}

export async function digitizeCheckpoint(output: string, model: Model, resume: boolean) {
  const files = await Promise.all(versionedInputs.map(path => readFile(path)))
  const fixture = createHash('sha256').update(JSON.stringify(digitizeCases)).update(JSON.stringify(files.map(file =>
    createHash('sha256').update(file).digest('hex')))).digest('hex')
  const marker = join(output, 'checkpoint.json')
  const record = resume ? checkpoint.parse(JSON.parse(await readFile(marker, 'utf8'))) : { ...model, fixture, run: randomUUID() }
  if (record.model !== model.model || record.digest !== model.digest || record.fixture !== fixture) {
    throw new Error('The saved digitization checkpoint uses a different model or fixture')
  }
  const directory = join(output, 'progress-' + record.run)
  if (!resume) {
    await mkdir(directory)
    await atomicJson(marker, record)
  }
  return {
    async read(id: string) {
      let raw: string
      try { raw = await readFile(join(directory, id + '.json'), 'utf8') } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return
        throw error
      }
      return result.parse(JSON.parse(raw))
    },
    write(id: string, value: { readonly pages: readonly unknown[]; readonly elapsedMs: number }) {
      return atomicJson(join(directory, id + '.json'), value)
    },
  }
}
