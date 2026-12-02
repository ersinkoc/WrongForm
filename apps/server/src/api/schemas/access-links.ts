import { v } from '@oxog/vld'
import { dataKeySchema, magicLinkRequestSchema } from '@wrongform/kernel'
import { formIdSchema, formSlugSchema } from './forms.js'

export const accessLinkIdSchema = v.string().regex(/^lnk_(?:public_frm_)?[0-9A-HJKMNP-TV-Z]{26}$/u)
export const accessLinkKindSchema = v.enum(['public', 'single_use', 'personal', 'expiring'])
const date = v.iso.datetime({ offset: true })
const submissionLimit = v.number().int().positive().max(2_147_483_647)
export const validLinkText = (value: string): boolean => !/[\0\uD800-\uDFFF]/u.test(value)
const name = v.string().trim().min(1).max(200).refine(validLinkText, 'Invalid recipient name.')
const recipient = magicLinkRequestSchema.extend({ name: name.exactOptional() })
const prefill = v.record(dataKeySchema, v.json<unknown>())
const lockedKeys = v.array(dataKeySchema).max(500)
  .refine(keys => new Set(keys).size === keys.length, 'Locked field keys must be distinct.')
const settings = {
  prefill: prefill.exactOptional(),
  lockedKeys: lockedKeys.exactOptional(),
  opensAt: date.nullable().exactOptional(),
  closesAt: date.nullable().exactOptional(),
  maxSubmissions: submissionLimit.nullable().exactOptional(),
}

export const createAccessLinkSchema = v.strictObject({
  ...settings, kind: v.enum(['single_use', 'personal', 'expiring']), recipient: recipient.exactOptional(),
})
export const updateAccessLinkSchema = v.strictObject({ ...settings, status: v.enum(['active', 'paused']).exactOptional() })
export const accessLinkMetadataSchema = v.strictObject({
  id: accessLinkIdSchema, formId: formIdSchema, kind: accessLinkKindSchema, slug: formSlugSchema.nullable(),
  status: v.enum(['active', 'paused', 'revoked']), recipient: recipient.nullable(),
  prefill, lockedKeys, opensAt: date.nullable(), closesAt: date.nullable(), maxSubmissions: submissionLimit.nullable(),
  usedCount: v.number().int().min(0), createdAt: date, updatedAt: date,
})
export const accessLinkRecordSchema = accessLinkMetadataSchema.extend({
  publicUrl: v.string().nullable(), etag: v.string().regex(/^"[0-9a-f]{64}"$/u),
})
export const accessLinksPageSchema = v.strictObject({ items: v.array(accessLinkRecordSchema), nextCursor: v.string().nullable() })
export const issuedAccessLinkSchema = v.strictObject({ link: accessLinkRecordSchema, url: v.string().nullable() })
