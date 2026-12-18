import { v } from '@oxog/vld'

export const runtimeScriptSourceSchema = v.strictObject({ name: v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u), source: v.string() })

export const privateFileLinkSchema = v.strictObject({
  url: v.string().refine(value => {
    if (!/^https?:\/\//iu.test(value)) return false
    try {
      const { protocol } = new URL(value)
      return protocol === 'http:' || protocol === 'https:'
    } catch { return false }
  }, 'Expected a web address.'),
  expiresAt: v.iso.datetime({ offset: true }),
})

export const problemSchema = v.object({ code: v.string(), requestId: v.string().optional() })
const apiIssue = v.object({
  code: v.string(), message: v.string(),
  path: v.array(v.union([v.string(), v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)])),
})
export const problemIssuesSchema = v.object({ issues: v.array(apiIssue).max(1_000) })
export type WrongformFieldIssue = v.infer<typeof apiIssue>
