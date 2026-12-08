import { v } from '@oxog/vld'

export const scimPageQuery = v.strictObject({
  startIndex: v.number().int().min(1).max(999_999_999_999_999),
  count: v.number().int().min(0).max(200), filter: v.string().max(254).toLowerCase().nullable(),
})
export const scimTotalCount = v.string().regex(/^[0-9]+$/u).transform(Number).pipe(v.number().int().min(0).max(Number.MAX_SAFE_INTEGER))
