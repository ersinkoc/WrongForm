import { v } from '@oxog/vld'
import { roleIdSchema } from './tenant-roles.js'

export const memberIdSchema = v.string().regex(/^mem_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const updateMemberSchema = v.strictObject({ roleId: roleIdSchema })
export const memberSchema = v.strictObject({
  id: memberIdSchema, userId: v.string(), email: v.string(), name: v.string(), roleId: roleIdSchema,
  status: v.enum(['active', 'invited']), createdAt: v.iso.datetime({ offset: true }),
})
export const membersPageSchema = v.strictObject({ items: v.array(memberSchema), nextCursor: v.string().nullable() })
