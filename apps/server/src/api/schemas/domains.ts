import { v } from '@oxog/vld'
import { opaqueTokenSchema } from '@wrongform/kernel'

export const domainIdSchema = v.string().regex(/^dom_[0-9A-HJKMNP-TV-Z]{26}$/u)
const time = v.iso.datetime()
export const domainSchema = v.strictObject({
  id: domainIdSchema,
  hostname: v.string().max(253),
  verifiedAt: time.nullable(),
  tlsStatus: v.enum(['pending', 'issued', 'failed']),
  createdAt: time,
  updatedAt: time,
  archivedAt: time.nullable(),
})
export const domainDetailSchema = domainSchema.extend({ proof: opaqueTokenSchema.nullable() })
export const domainsPageSchema = v.strictObject({ items: v.array(domainSchema), nextCursor: v.string().nullable() })
export const registerDomainSchema = v.strictObject({ hostname: v.string().trim().min(1).max(1024) })
export const restoreDomainSchema = v.strictObject({ archived: v.literal(false) })
export const verifyDomainSchema = v.strictObject({ method: v.enum(['dns', 'http']) })
