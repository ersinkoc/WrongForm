import { v } from '@oxog/vld'
import type { NodeDefinition } from './types.js'

export function resolveNodeVersion(definition: NodeDefinition & { readonly version: number }, version: number): NodeDefinition | undefined {
  if (definition.version === version) return definition
  const migrate = definition.migrateProps
  if (!migrate || version < 1 || version >= definition.version) return
  const propsSchema = v.record(v.unknown()).refine(props => {
    try {
      const current = definition.propsSchema.safeParse(migrate(version, props))
      return current.success && v.json().safeParse(current.data).success
    } catch { return false }
  }, 'The older field options could not be migrated.')
  return { ...definition, propsSchema }
}
