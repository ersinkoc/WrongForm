import type { NodeRegistry } from '@wrongform/builder-core'
import type { WrongformKernel } from '@wrongform/kernel'
import { enabledFields } from '../builder-catalog/contributions.js'

export function draftNodeRegistry(registries: WrongformKernel['registries'], enabled: ReadonlySet<string>): NodeRegistry {
  const definitions = new Map(enabledFields(registries, enabled).map(({ entry, ...definition }) => [entry.fullName, definition]))
  return (type, version) => {
    const definition = definitions.get(type)
    return definition?.version === version ? definition : undefined
  }
}
