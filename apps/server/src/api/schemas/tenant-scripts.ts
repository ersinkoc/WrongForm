import { v } from '@oxog/vld'
import { tenantScriptIdSchema as scriptId } from '@wrongform/builder-core'
export { scriptId }
const kind = v.enum(['function', 'validator', 'export', 'condition'])
const name = v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u)
const timestamp = v.iso.datetime()
const maxVersion = 2_147_483_647
const version = v.number().int().min(1).max(maxVersion)
const sourceHash = v.string().regex(/^[0-9a-f]{64}$/u)
export const tenantScriptRevision = v.strictObject({ id: scriptId, version, sourceHash })
export const versionNumber = v.string().regex(/^[1-9][0-9]{0,9}$/u).refine(value => Number(value) <= maxVersion)
const source = v.string().min(1).refine(value => (
  Buffer.byteLength(value, 'utf8') <= 32_768 && !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value)
), 'Use valid Unicode source up to 32 KiB without null characters.')

export const createScriptSchema = v.strictObject({ kind, name, source })
export const runtimeScriptSourceSchema = v.strictObject({ name, source: v.string() })
export const addScriptVersionSchema = v.strictObject({ source })
export const activateScriptVersionSchema = v.strictObject({ version })
export const scriptSummary = v.strictObject({
  id: scriptId, kind, name, status: v.enum(['draft', 'active', 'archived']),
  latestVersion: version, activeVersion: version.nullable(), createdAt: timestamp, updatedAt: timestamp,
})
export const scriptVersionSummary = v.strictObject({
  version, sourceHash, createdAt: timestamp,
})
export const scriptVersion = scriptVersionSummary.extend({ source })
export const scriptDetail = v.strictObject({ script: scriptSummary, latest: scriptVersion })
export const scriptPage = v.strictObject({ items: v.array(scriptSummary), nextCursor: v.string().nullable() })
export const scriptVersionsPage = v.strictObject({ items: v.array(scriptVersionSummary), nextCursor: v.string().nullable() })

export const previewTenantScript = v.strictObject({
  source,
  inputJson: v.string().min(1).refine(value => Buffer.byteLength(value, 'utf8') <= 65_536, 'Use up to 64 KiB of JSON.'),
  locale: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/u),
})
export const tenantScriptPreviewResult = v.union([
  v.strictObject({ ok: v.literal(true), outputJson: v.string().min(1).max(65_536) }),
  v.strictObject({
    ok: v.literal(false),
    code: v.enum(['invalid_input', 'invalid_script', 'invalid_result', 'timeout', 'execution_failed', 'sandbox_unavailable']),
  }),
])
