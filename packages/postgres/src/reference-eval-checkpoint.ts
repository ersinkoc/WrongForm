import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { v } from '@oxog/vld'

const digest = v.string().regex(/^[a-f0-9]{64}$/u)
const checkpoint = v.strictObject({ model: v.string().min(1), digest, fixture: digest, run: v.string().uuid() })
const caseId = v.string().regex(/^[a-z0-9-]+$/u)

type Model = { readonly model: string; readonly digest: string }
interface CheckpointOptions {
  readonly output: string
  readonly label: string
  readonly model: Model
  readonly resume: boolean
  readonly cases: readonly unknown[]
  readonly inputs: readonly URL[]
}

async function atomicJson(path: string, value: unknown) {
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(value) + '\n')
  await rename(temporary, path)
}

export async function referenceEvalCheckpoint<T>({ output, label, model, resume, cases, inputs }: CheckpointOptions,
  parse: (raw: unknown) => T) {
  const files = await Promise.all(inputs.map(path => readFile(path)))
  const fixture = createHash('sha256').update(JSON.stringify(cases)).update(JSON.stringify(files.map(file =>
    createHash('sha256').update(file).digest('hex')))).digest('hex')
  const marker = join(output, 'checkpoint.json')
  const record = resume ? checkpoint.parse(JSON.parse(await readFile(marker, 'utf8'))) : { ...model, fixture, run: randomUUID() }
  if (record.model !== model.model || record.digest !== model.digest || record.fixture !== fixture) {
    throw new Error(`The saved ${label} checkpoint uses a different model or fixture`)
  }
  const directory = join(output, 'progress-' + record.run)
  if (!resume) {
    await mkdir(output, { recursive: true })
    await mkdir(directory)
    await atomicJson(marker, record)
  }
  const path = (id: string) => join(directory, caseId.parse(id) + '.json')
  return {
    async read(id: string) {
      let raw: string
      try { raw = await readFile(path(id), 'utf8') } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return
        throw error
      }
      return parse(JSON.parse(raw))
    },
    write(id: string, value: unknown) {
      return atomicJson(path(id), parse(value))
    },
  }
}
