import { v } from '@oxog/vld'
import { assignablePermissionsSchema } from './tenant-roles.js'

export const apiKeyIdSchema = v.string().regex(/^key_[0-9A-HJKMNP-TV-Z]{26}$/u)
const timestamp = v.iso.datetime({ offset: true })
const name = v.string().trim().min(1).max(160)

export const createApiKeySchema = v.strictObject({
  name, scopes: assignablePermissionsSchema.refine(scopes => scopes.length > 0, 'Choose at least one scope.'),
  expiresAt: timestamp.exactOptional(),
})
export const apiKeySchema = v.strictObject({
  id: apiKeyIdSchema, name, prefix: v.string(), scopes: v.array(v.string()), createdBy: v.string(),
  createdAt: timestamp, expiresAt: timestamp.nullable(), lastUsedAt: timestamp.nullable(), revokedAt: timestamp.nullable(),
})
export const issuedApiKeySchema = v.strictObject({ key: apiKeySchema, token: v.string() })
export const apiKeysPageSchema = v.strictObject({ items: v.array(apiKeySchema), nextCursor: v.string().nullable() })
