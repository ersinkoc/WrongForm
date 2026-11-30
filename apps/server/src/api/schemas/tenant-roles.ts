import { v } from '@oxog/vld'
import { permissionCatalog } from '@wrongform/kernel'

export const roleIdSchema = v.string().regex(/^rol_[0-9A-HJKMNP-TV-Z]{26}$/u)
const key = v.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/u)
const name = v.string().trim().min(1).max(160)
export const assignablePermissionsSchema = v.array(v.enum(permissionCatalog)).max(permissionCatalog.length)
  .refine(names => new Set(names).size === names.length, 'Role permissions must be unique.')

export const createRoleSchema = v.strictObject({ key, name, permissions: assignablePermissionsSchema })
export const updateRoleSchema = v.strictObject({
  name: name.exactOptional(), permissions: assignablePermissionsSchema.exactOptional(),
}).refine(update => Object.keys(update).length > 0, 'Choose at least one role field to update.')
export const roleSchema = v.strictObject({ id: roleIdSchema, key, name, permissions: v.array(v.string()), isSystem: v.boolean() })
export const rolesPageSchema = v.strictObject({ items: v.array(roleSchema), nextCursor: v.string().nullable() })
