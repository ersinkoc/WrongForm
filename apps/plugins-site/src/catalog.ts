import { v } from '@oxog/vld'

const packageEntry = v.strictObject({
  id: v.string().regex(/^[a-z][a-z0-9-]{1,39}$/u),
  name: v.string(),
  version: v.string(),
  engine: v.string(),
  title: v.record(v.string()),
  description: v.record(v.string()),
  contributions: v.array(v.string()),
  permissions: v.array(v.string()),
  source: v.string().regex(/^plugins\/(?:examples\/)?[a-z][a-z0-9-]*$/u),
  compatible: v.boolean(),
})

export const catalogSchema = v.strictObject({
  kernel: v.string(),
  checkedAt: v.iso.datetime(),
  items: v.array(packageEntry),
})
export type Catalog = v.infer<typeof catalogSchema>
export type CatalogEntry = Catalog['items'][number]
