import { pluginIdSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'

export function pluginDatabaseNames(owner: string): { readonly schema: string; readonly migrationRole: string } {
  if (owner === 'core' || !pluginIdSchema.safeParse(owner).success) {
    throw new WfError('db.migration_owner_invalid', 'Invalid plugin database owner')
  }
  const suffix = owner.replaceAll('-', '_')
  return { schema: `plugin_${suffix}`, migrationRole: `wrongform_migrate_${suffix}` }
}
