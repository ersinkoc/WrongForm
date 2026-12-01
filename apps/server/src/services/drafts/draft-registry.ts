import { v } from '@oxog/vld'
import type { NodeDefinition, NodeRegistry } from '@wrongform/builder-core'
import type { WrongformKernel } from '@wrongform/kernel'

const fieldIdentity = v.object({ kind: v.enum(['field', 'display', 'section', 'repeat']), version: v.number().int().positive() })

export function draftNodeRegistry(registries: WrongformKernel['registries'], enabled: ReadonlySet<string>): NodeRegistry {
  const definitions = new Map<string, NodeDefinition & { readonly version: number }>()
  for (const field of registries.fields.list({ pluginIds: [...enabled] })) {
    const identity = fieldIdentity.safeParse(field)
    if (!identity.success || !('propsSchema' in field)) continue
    const { propsSchema } = field
    if (typeof propsSchema !== 'object' || propsSchema === null || !('safeParse' in propsSchema) || typeof propsSchema.safeParse !== 'function') continue
    // The SDK field registry accepts VLD schemas and the shared registry erases their generic type.
    definitions.set(field.fullName, { ...identity.data, propsSchema: propsSchema as NodeDefinition['propsSchema'] })
  }
  return (type, version) => {
    const definition = definitions.get(type)
    return definition?.version === version ? definition : undefined
  }
}
