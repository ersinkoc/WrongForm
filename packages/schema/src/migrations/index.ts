import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import type { FormSchema, Issue } from '../types.js'
import { formSchema } from '../validators.js'

type Migration = (input: unknown) => Result<{ schemaVersion: number }, Issue[]>
const migrations: ReadonlyMap<number, Migration> = new Map()
const currentVersion = 1

function versionOf(input: unknown): number | undefined {
  if (typeof input !== 'object' || input === null || !('schemaVersion' in input)) return
  const version = input.schemaVersion
  return typeof version === 'number' && Number.isSafeInteger(version) ? version : undefined
}

export function migrateSchema(raw: unknown): Result<FormSchema, Issue[]> {
  let input = raw
  let version = versionOf(input)
  while (version !== undefined && version < currentVersion) {
    const migrate = migrations.get(version)
    if (!migrate) break
    const next = migrate(input)
    if (!next.success) return next
    if (next.data.schemaVersion !== version + 1) break
    input = next.data
    version = next.data.schemaVersion
  }
  const result = formSchema.safeParse(input)
  if (result.success) return Ok(result.data)
  return Err(result.error.issues.map(issue => ({
    code: 'schema.invalid',
    severity: 'error',
    path: issue.path.map(key => typeof key === 'number' ? key : String(key)),
  })))
}
