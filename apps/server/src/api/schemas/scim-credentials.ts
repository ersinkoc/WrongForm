import { v } from '@oxog/vld'
import { scimCredentialId } from '@wrongform/kernel'

export const newScimCredential = v.strictObject({
  name: v.string().trim().min(1).max(120), expiresAt: v.iso.datetime({ offset: true }).exactOptional(),
})
export const scimCredential = v.strictObject({
  id: scimCredentialId, name: newScimCredential.shape.name, prefix: v.string(),
  createdBy: v.string(), createdAt: v.iso.datetime(), expiresAt: v.iso.datetime().nullable(),
  lastUsedAt: v.iso.datetime().nullable(), revokedAt: v.iso.datetime().nullable(),
})
export const issuedScimCredential = v.strictObject({ credential: scimCredential, token: v.string() })
export const scimCredentialsPage = v.strictObject({ items: v.array(scimCredential), nextCursor: v.string().nullable() })
