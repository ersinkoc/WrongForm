import { v } from '@oxog/vld'

export const tenantScriptKinds = ['function', 'validator', 'export', 'condition'] as const
const timestamp = v.iso.datetime()
const kind = v.enum(tenantScriptKinds)
const version = v.number().int().min(1).max(2_147_483_647)
export const tenantScriptSummary = v.strictObject({
  id: v.string().regex(/^tsc_[0-9A-HJKMNP-TV-Z]{26}$/u),
  kind, name: v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u), status: v.enum(['draft', 'active', 'archived']),
  latestVersion: version, activeVersion: version.nullable().exactOptional(), createdAt: timestamp, updatedAt: timestamp,
})
const tenantScriptVersionSummary = v.strictObject({ version, sourceHash: v.string().regex(/^[0-9a-f]{64}$/u), createdAt: timestamp })
export const tenantScriptVersion = tenantScriptVersionSummary.extend({ source: v.string().min(1).max(32_768) })
export const tenantScriptDetail = v.strictObject({ script: tenantScriptSummary, latest: tenantScriptVersion })
export const tenantScriptsPage = v.strictObject({ items: v.array(tenantScriptSummary), nextCursor: v.string().nullable() })
export const tenantScriptVersionsPage = v.strictObject({ items: v.array(tenantScriptVersionSummary), nextCursor: v.string().nullable() })

export type TenantScriptKind = v.infer<typeof kind>
export type TenantScriptSummary = v.infer<typeof tenantScriptSummary>
export type TenantScriptVersion = v.infer<typeof tenantScriptVersion>
export type TenantScriptVersionSummary = v.infer<typeof tenantScriptVersionSummary>
export type TenantScriptDetail = v.infer<typeof tenantScriptDetail>
export interface TenantScriptInput {
  readonly kind: TenantScriptKind
  readonly name: string
  readonly source: string
}

const previewErrorCodes = ['invalid_input', 'invalid_script', 'invalid_result', 'timeout', 'execution_failed', 'sandbox_unavailable'] as const

export const tenantScriptPreviewResult = v.union([
  v.strictObject({ ok: v.literal(true), outputJson: v.string().min(1).max(65_536) }),
  v.strictObject({
    ok: v.literal(false),
    code: v.enum(previewErrorCodes),
  }),
])
export type TenantScriptPreviewResult = { readonly ok: true; readonly outputJson: string }
  | { readonly ok: false; readonly code: typeof previewErrorCodes[number] }
export interface TenantScriptPreview {
  readonly source: string
  readonly inputJson: string
  readonly locale: string
}
