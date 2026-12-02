import { v } from '@oxog/vld'
import { blockFragmentSchema } from '@wrongform/kernel'

export const blockIdSchema = v.string().regex(/^blk_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const blockVersionParamSchema = v.string().regex(/^[1-9][0-9]{0,9}$/u)
  .refine(value => Number(value) <= 2_147_483_647, 'Invalid block version.')
const name = v.string().trim().min(1).max(120).refine(value => !value.includes('\0'), 'Invalid block name.')
const description = v.string().trim().max(1_000).refine(value => !value.includes('\0'), 'Invalid block description.')
const version = v.number().int().positive()

export const createBlockSchema = v.strictObject({ name, description: description.exactOptional(), fragment: blockFragmentSchema })
export const updateBlockSchema = v.strictObject({
  name: name.exactOptional(), description: description.exactOptional(), fragment: blockFragmentSchema.exactOptional(),
})
export const blockMetadataSchema = v.strictObject({
  id: blockIdSchema, name: v.string(), description: v.string(), currentVersion: version,
  createdAt: v.string(), archivedAt: v.string().nullable(),
})
export const blockSnapshotSchema = blockMetadataSchema.extend({ version, fragment: blockFragmentSchema })
export const blocksPageSchema = v.strictObject({ items: v.array(blockMetadataSchema), nextCursor: v.string().nullable() })
