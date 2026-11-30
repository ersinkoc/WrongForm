import { v } from '@oxog/vld'
import { tenantIdSchema } from '../db/tenant.js'
import { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from './session-tokens.js'

const memberIdSchema = v.string().regex(/^mem_[0-9A-HJKMNP-TV-Z]{26}$/u)
const tokenParts = v.tuple(opaqueTokenSchema, tenantIdSchema, memberIdSchema)

export function createInvitationToken(tenantId: string, memberId: string): string {
  return `${createOpaqueToken()}.${tenantIdSchema.parse(tenantId)}.${memberIdSchema.parse(memberId)}`
}

export function readInvitationToken(token: string): { readonly tenantId: string; readonly memberId: string } | null {
  const parsed = tokenParts.safeParse(token.split('.'))
  if (!parsed.success) return null
  const [, tenantId, memberId] = parsed.data
  return { tenantId, memberId }
}

export const invitationDigest = (token: string, email: string) => digestOpaqueToken(JSON.stringify([token, email.trim().toLowerCase()]))
