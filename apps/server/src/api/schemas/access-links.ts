import { v } from '@oxog/vld'
import { dataKeySchema, magicLinkRequestSchema } from '@wrongform/kernel'
import { formIdSchema, formSlugSchema } from './forms.js'
import { slugSchema as tenantSlugSchema } from './platform-tenancy.js'

export const accessLinkIdSchema = v.string().regex(/^lnk_(?:public_frm_)?[0-9A-HJKMNP-TV-Z]{26}$/u)
export const accessLinkLocatorSchema = v.union([
  v.strictObject({ tenantSlug: tenantSlugSchema, slug: formSlugSchema }),
  v.strictObject({ token: v.string().regex(/^[A-Za-z0-9_-]{43}$/u) }),
])
export const accessLinkKindSchema = v.enum(['public', 'single_use', 'personal', 'expiring'])
const date = v.iso.datetime({ offset: true })
const submissionLimit = v.number().int().positive().max(2_147_483_647)
export const validLinkText = (value: string): boolean => !/[\0\uD800-\uDFFF]/u.test(value)
const name = v.string().trim().min(1).max(200).refine(validLinkText, 'Invalid recipient name.')
export const linkRecipientSchema = magicLinkRequestSchema.extend({ name: name.exactOptional() })
const prefill = v.record(dataKeySchema, v.json<unknown>())
const lockedKeys = v.array(dataKeySchema).max(500)
  .refine(keys => new Set(keys).size === keys.length, 'Locked field keys must be distinct.')
const constraints = {
  opensAt: date.nullable().exactOptional(),
  closesAt: date.nullable().exactOptional(),
  maxSubmissions: submissionLimit.nullable().exactOptional(),
}

const settings = { ...constraints, prefill: prefill.exactOptional(), lockedKeys: lockedKeys.exactOptional() }

export const createAccessLinkSchema = v.strictObject({
  ...settings, kind: v.enum(['single_use', 'personal', 'expiring']), recipient: linkRecipientSchema.exactOptional(),
})
export const updateAccessLinkSchema = v.strictObject({ ...settings, status: v.enum(['active', 'paused']).exactOptional() })
export const accessLinkMetadataSchema = v.strictObject({
  id: accessLinkIdSchema, formId: formIdSchema, kind: accessLinkKindSchema, slug: formSlugSchema.nullable(),
  status: v.enum(['active', 'paused', 'revoked']), recipient: linkRecipientSchema.nullable(),
  prefill, lockedKeys, opensAt: date.nullable(), closesAt: date.nullable(), maxSubmissions: submissionLimit.nullable(),
  usedCount: v.number().int().min(0), createdAt: date, updatedAt: date,
})
export const accessLinkRecordSchema = accessLinkMetadataSchema.extend({
  publicUrl: v.string().nullable(), etag: v.string().regex(/^"[0-9a-f]{64}"$/u),
})
export const accessLinksPageSchema = v.strictObject({ items: v.array(accessLinkRecordSchema), nextCursor: v.string().nullable() })
export const issuedAccessLinkSchema = v.strictObject({ link: accessLinkRecordSchema, url: v.string().nullable() })

export const bulkLinkLimit = 200
export const emailLinkLimit = 20
const bulkSettings = { ...constraints, sendEmail: v.boolean().exactOptional() }
export const bulkAccessLinksSchema = v.union([
  v.strictObject({ ...bulkSettings, recipients: v.array(linkRecipientSchema).min(1).max(bulkLinkLimit) }),
  v.strictObject({ ...bulkSettings, csv: v.string().min(1).max(131_072) }),
])
export const issuedBulkAccessLinksSchema = v.strictObject({ items: v.array(issuedAccessLinkSchema.extend({
  delivery: v.enum(['not_requested', 'sent', 'failed', 'replayed']),
})) })
