import { resolveNodeVersion } from '@wrongform/builder-core'
import type { NodeRegistry } from '@wrongform/builder-core'
import type { WrongformKernel } from '@wrongform/kernel'
import { enabledFields } from '../builder-catalog/contributions.js'

export function draftNodeRegistry(registries: WrongformKernel['registries'], enabled: ReadonlySet<string>): NodeRegistry {
  const definitions = new Map(enabledFields(registries, enabled).map(({ entry, ...definition }) => {
    const migrate = 'migrateProps' in entry ? entry.migrateProps : undefined
    return [entry.fullName, { ...definition, ...(typeof migrate === 'function' && {
      migrateProps: (version: number, props: unknown): unknown => migrate(version, props),
    }) }]
  }))
  return (type, version) => {
    const definition = definitions.get(type)
    return definition && resolveNodeVersion(definition, version)
  }
}
