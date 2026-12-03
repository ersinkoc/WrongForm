import { v } from '@oxog/vld'

const date = v.iso.datetime({ offset: true })
export const domainRecord = v.strictObject({
  id: v.string(), hostname: v.string(),
  verifiedAt: date.nullable(), tlsStatus: v.enum(['pending', 'issued', 'failed']),
  createdAt: date, updatedAt: date, archivedAt: date.nullable(),
})
export const domainDetail = domainRecord.extend({ proof: v.string().nullable() })
export const domainPage = v.strictObject({ items: v.array(domainRecord), nextCursor: v.string().nullable() })

export type DomainRecord = v.infer<typeof domainRecord>
export type DomainDetail = v.infer<typeof domainDetail>
export type DomainVerificationMethod = 'dns' | 'http'
