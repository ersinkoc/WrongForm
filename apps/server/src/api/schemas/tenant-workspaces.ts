import { v } from '@oxog/vld'
import { assignablePermissionsSchema } from './tenant-roles.js'

export const workspaceIdSchema = v.string().regex(/^ws_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const workspaceGrantIdSchema = v.string().regex(/^[A-Za-z0-9_-]{1,80}$/u)
const name = v.string().trim().min(1).max(160)
const workspaceFields = { id: workspaceIdSchema, parentId: workspaceIdSchema.nullable(), name }
export const workspaceSchema = v.strictObject({ ...workspaceFields, createdAt: v.iso.datetime({ offset: true }) })
export const workspacesPageSchema = v.strictObject({ items: v.array(workspaceSchema), nextCursor: v.string().nullable() })
export const createWorkspaceSchema = v.strictObject({ parentId: workspaceIdSchema, name })
export const updateWorkspaceSchema = createWorkspaceSchema.partial()
  .refine(input => Object.keys(input).length > 0, 'Choose at least one workspace field to update.')

const principal = {
  principalType: v.enum(['user', 'role']),
  principalId: v.string().regex(/^(?:usr|rol)_[0-9A-HJKMNP-TV-Z]{26}$/u),
}
const permissions = assignablePermissionsSchema.refine(input => input.length > 0, 'Choose at least one permission.')
export const createWorkspaceGrantSchema = v.strictObject({ ...principal, permissions })
  .refine(input => input.principalId.startsWith(input.principalType === 'role' ? 'rol_' : 'usr_'), 'Invalid principal for this type.')
export const updateWorkspaceGrantSchema = v.strictObject({ permissions })
export const workspaceGrantSchema = v.strictObject({
  id: workspaceGrantIdSchema, workspaceId: workspaceIdSchema, ...principal, permissions: v.array(v.string()),
})
export const workspaceGrantsPageSchema = v.strictObject({ items: v.array(workspaceGrantSchema), nextCursor: v.string().nullable() })
