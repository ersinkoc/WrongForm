import { v } from '@oxog/vld'
import { magicLinkRequestSchema } from '@wrongform/kernel'
import { memberIdSchema } from './tenant-members.js'
import { roleIdSchema } from './tenant-roles.js'

export const createInvitationSchema = magicLinkRequestSchema.extend({ roleId: roleIdSchema })
export const invitationSchema = v.strictObject({
  id: memberIdSchema, roleId: roleIdSchema, status: v.literal('invited'), expiresAt: v.iso.datetime({ offset: true }),
})
