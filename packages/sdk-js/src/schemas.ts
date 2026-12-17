import { aiFeatureTargetsSchema, aiPrivacySettingsSchema, aiTargetSchema, aiTranslationGlossarySchema } from '@wrongform/schema'
import { v } from '@oxog/vld'
import { blockFragmentSchema, fileRefSchema, formSchema, pluginIdSchema, textSchema } from '@wrongform/schema'

export const setupStatusSchema = v.strictObject({
  required: v.boolean(),
  publicUrl: v.string().exactOptional(),
  smtpSetupAvailable: v.boolean().exactOptional(),
})

export const runtimeScriptSourceSchema = v.strictObject({ name: v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u), source: v.string() })
export const draftPreviewFunctionsSchema = v.strictObject({
  rev: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER), scripts: v.array(runtimeScriptSourceSchema),
  validatorScripts: v.array(runtimeScriptSourceSchema).exactOptional(),
})

export const submissionEditFunctionsSchema = v.strictObject({
  versionId: v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u), scripts: v.array(runtimeScriptSourceSchema),
  validatorScripts: v.array(runtimeScriptSourceSchema).exactOptional(),
})
export type SubmissionEditFunctions = v.infer<typeof submissionEditFunctionsSchema>

export type DraftPreviewFunctions = v.infer<typeof draftPreviewFunctionsSchema>

const strings = v.array(v.string())
const responseRetentionDays = v.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable()
export const tenantRetentionPolicy = v.strictObject({ minimumDays: responseRetentionDays, maximumNewRuleDays: responseRetentionDays })
export type TenantRetentionPolicy = v.infer<typeof tenantRetentionPolicy>
export const tenantApiKeyPolicySchema = v.strictObject({ maxDays: v.number().int().positive().max(36_500).nullable() })
export type TenantApiKeyPolicy = v.infer<typeof tenantApiKeyPolicySchema>
export const tenantSsoPolicySchema = v.strictObject({
  required: v.boolean(), hasVerifiedDomain: v.boolean(), hasProvider: v.boolean(),
})
export type TenantSsoPolicy = v.infer<typeof tenantSsoPolicySchema>
const tenantSessionHours = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
export const tenantSessionPolicy = v.strictObject({ hours: tenantSessionHours.nullable(), installationHours: tenantSessionHours })
export type TenantSessionPolicy = v.infer<typeof tenantSessionPolicy>
export const tenantSessionIdlePolicy = v.strictObject({ minutes: v.number().int().positive().max(525_600).nullable() })
export type TenantSessionIdlePolicy = v.infer<typeof tenantSessionIdlePolicy>
export const tenantPasswordPolicy = v.strictObject({
  minLength: v.number().int().min(1).max(1_024), legacyBreachRequirement: v.literal(true).exactOptional(),
})
export type TenantPasswordPolicy = v.infer<typeof tenantPasswordPolicy>
export const tenantResponseKeyCheck = v.discriminatedUnion('status', [
  v.strictObject({ status: v.literal('ready'), version: v.number().int().min(1).max(2_147_483_647) }),
  v.strictObject({ status: v.literal('uninitialized') }),
  v.strictObject({ status: v.literal('unavailable') }),
])
export type TenantResponseKeyCheck = v.infer<typeof tenantResponseKeyCheck>

export const tenantNetworkPolicySchema = v.strictObject({ ipAllowlist: strings.max(128) })
export type TenantNetworkPolicy = v.infer<typeof tenantNetworkPolicySchema>

export const profileSchema = v.object({
  user: v.object({ id: v.string(), email: v.string(), name: v.string(), locale: v.string(), isPlatformAdmin: v.boolean() }),
  memberships: v.array(v.object({ tenantId: v.string(), tenantSlug: v.string(), tenantName: v.string(), roleId: v.string() })),
  activeTenantId: v.string().nullable(), permissions: v.object({ tenant: strings, workspaces: v.record(v.string(), strings) }),
})
const accountSessionSchema = v.strictObject({
  id: v.string().regex(/^ses_[0-9A-HJKMNP-TV-Z]{26}$/u), current: v.boolean(),
  method: v.enum(['password', 'magic-link', 'passkey', 'oidc', 'saml']).nullable(), ip: v.string().nullable(),
  userAgent: v.string().max(512).nullable(), createdAt: v.iso.datetime(), expiresAt: v.iso.datetime(),
})
export const accountSessionsSchema = v.strictObject({
  items: v.array(accountSessionSchema), nextCursor: v.string().nullable(),
})
export const accountPasswordSchema = tenantPasswordPolicy.extend({ available: v.boolean() })
const memberSessionSchema = accountSessionSchema.pick({ id: true, method: true, createdAt: true, expiresAt: true })
export const memberSessionsSchema = v.strictObject({ items: v.array(memberSessionSchema), nextCursor: v.string().nullable() })
export type TenantMemberSession = v.infer<typeof memberSessionSchema>
export type AccountSession = v.infer<typeof accountSessionSchema>
export const loginSchema = v.union([
  v.object({ mfaRequired: v.literal(false) }), v.object({ mfaRequired: v.literal(true), challengeId: v.string() }),
])
export const authProvidersSchema = v.strictObject({
  providers: v.array(v.enum(['password', 'magic-link', 'passkey'])),
  passkeyOrigin: v.string().exactOptional(),
})
export const organizationSignInProviders = v.strictObject({
  providers: v.array(v.strictObject({ id: v.string().regex(/^oid_[0-9A-HJKMNP-TV-Z]{26}$/u), name: v.string() })),
})
const scimCredentialSchema = v.strictObject({
  id: v.string().regex(/^sct_[0-9A-HJKMNP-TV-Z]{26}$/u), name: v.string(), prefix: v.string(), createdBy: v.string(),
  createdAt: v.iso.datetime(), expiresAt: v.iso.datetime().nullable(), lastUsedAt: v.iso.datetime().nullable(),
  revokedAt: v.iso.datetime().nullable(),
})
export const scimCredentialsSchema = v.strictObject({
  items: v.array(scimCredentialSchema), nextCursor: v.string().nullable(),
})
export const issuedScimCredentialSchema = v.strictObject({ credential: scimCredentialSchema, token: v.string() })
export type ScimCredential = v.infer<typeof scimCredentialSchema>
export const samlSignInProviders = v.strictObject({
  providers: v.array(v.strictObject({ id: v.string().regex(/^sam_[0-9A-HJKMNP-TV-Z]{26}$/u), name: v.string() })),
})
export const organizationSignInRedirect = v.strictObject({
  authorizationUrl: v.string().refine(value => {
    const url = URL.parse(value)
    return url?.protocol === 'https:' && !url.username && !url.password && !url.hash
  }, 'Expected a secure authorization URL.'),
})
export const verifiedSchema = v.object({ mfaRequired: v.literal(false) })
export const totpSchema = v.object({ secret: v.string(), uri: v.string().startsWith('otpauth://totp/'), expiresAt: v.string() })
export const totpStatusSchema = v.strictObject({ enrolled: v.boolean(), available: v.boolean(), removable: v.boolean().exactOptional() })
export const recoverySchema = v.object({ recoveryCodes: strings })
export const tenantSchema = v.object({ id: v.string(), slug: v.string(), name: v.string(), planId: v.string(),
  settings: v.object({ pdfa: v.boolean().exactOptional(), locale: v.string(), timezone: v.string(), branding: v.object({ primary: v.string().nullable(), primaryContrast: v.string().nullable() }) }),
})
const optionalUsageCount = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().exactOptional()
const decimalBytes = v.string().regex(/^(0|[1-9]\d*)$/u)
export const usageSchema = v.object({
  usage: v.object({ forms: optionalUsageCount, members: v.number(), submissionsPerMonth: optionalUsageCount, storageBytes: optionalUsageCount }),
  limits: v.object({ forms: optionalUsageCount, members: v.number().nullable(), submissionsPerMonth: optionalUsageCount, storageBytes: optionalUsageCount }),
  storage: v.object({ retainedBytes: decimalBytes, reservedBytes: decimalBytes }).exactOptional(),
})
const oidcMappingRule = v.strictObject({ equals: v.string(), roleKey: v.string(),
  workspaceGrants: v.array(v.strictObject({ workspaceId: v.string(), permissions: strings })).exactOptional(),
})
export const oidcMapping = v.strictObject({ source: v.enum(['claim', 'group']), attribute: v.string(), rules: v.array(oidcMappingRule),
  defaultRoleKey: v.string().exactOptional(), syncOnLogin: v.boolean(),
})
export const oidcProviderSettings = v.strictObject({ id: v.string(), name: v.string(), issuer: v.string(), clientId: v.string(),
  scopes: strings, trustedOrigins: strings, claimMapping: oidcMapping, enabled: v.boolean(), createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(),
})
export const oidcProviderSettingsPage = v.strictObject({ items: v.array(oidcProviderSettings), nextCursor: v.string().nullable() })
export const oidcProviderOptions = v.strictObject({ publicOrigin: v.string(), roles: v.array(v.strictObject({ key: v.string(), name: v.string() })) })
export type OidcProviderSettings = v.infer<typeof oidcProviderSettings>
export type OidcProviderInput = Pick<OidcProviderSettings, 'name' | 'issuer' | 'clientId' | 'scopes' | 'trustedOrigins' | 'claimMapping'> & {
  readonly clientSecret: string
}
export const scimGroupOptionSchema = v.strictObject({ id: v.string(), displayName: v.string() })
export const scimGroupOptionsSchema = v.strictObject({ items: v.array(scimGroupOptionSchema), nextCursor: v.string().nullable() })
export const scimRoleOptionSchema = v.strictObject({ id: v.string(), key: v.string(), name: v.string() })
export const scimRoleOptionsSchema = v.strictObject({ items: v.array(scimRoleOptionSchema), nextCursor: v.string().nullable() })
export const scimRoleMappingSchema = v.strictObject({ rules: oidcMapping.shape.rules })
export type ScimGroupOption = v.infer<typeof scimGroupOptionSchema>
export type ScimRoleOption = v.infer<typeof scimRoleOptionSchema>
export type ScimRoleMapping = v.infer<typeof scimRoleMappingSchema>
export type OidcRoleMapping = v.infer<typeof oidcMapping>
export const samlProviderSettings = v.strictObject({
  id: v.string(), name: v.string(), idpEntityId: v.string(), entryPoint: v.string(), certificates: strings,
  emailAttribute: v.string(), nameAttribute: v.string().nullable(), claimMapping: oidcMapping, enabled: v.boolean(), portalLoginEnabled: v.boolean().default(false),
  createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(), entityId: v.string(), callbackUrl: v.string(), metadataUrl: v.string(), portalCallbackUrl: v.string().exactOptional(),
})
export const samlProviderMetadata = v.strictObject({ idpEntityId: v.string(), entryPoint: v.string(), certificates: strings })
export const samlProviderSettingsPage = v.strictObject({ items: v.array(samlProviderSettings), nextCursor: v.string().nullable() })
export type SamlProviderSettings = v.infer<typeof samlProviderSettings>
export type SamlProviderInput = Pick<SamlProviderSettings, 'name' | 'idpEntityId' | 'entryPoint' | 'certificates' | 'emailAttribute' | 'nameAttribute' | 'claimMapping'>
export const tenantSmtpSchema = v.strictObject({
  mode: v.enum(['platform', 'tenant']), relay: v.string().nullable(), from: v.string().nullable(),
  username: v.string().nullable(), hasPassword: v.boolean(),
})
export type TenantSmtpSettings = v.infer<typeof tenantSmtpSchema>
const formStatus = v.enum(['draft', 'published', 'closed', 'archived'])
export const formMetadata = v.object({
  id: v.string(), workspaceId: v.string(), title: v.string(), slug: v.string(), status: formStatus,
  draftRev: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER), currentVersionId: v.string().nullable(),
  themeId: v.string().nullable(), createdBy: v.string(), createdAt: v.iso.datetime({ offset: true }), updatedAt: v.iso.datetime({ offset: true }),
})
const formListRecord = formMetadata.extend({ currentVersion: v.number().int().positive().nullable().exactOptional() })
export const formsSchema = v.object({ items: v.array(formListRecord), nextCursor: v.string().nullable() })
export const formMediaPageSchema = v.strictObject({ items: v.array(fileRefSchema), nextCursor: v.string().nullable() })
export const formMediaUploadSchema = v.strictObject({ file: fileRefSchema, status: v.enum(['clean', 'quarantined']) })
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
export const formVersionIdentity = v.strictObject({
  id: v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u), formId: v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u),
  version: v.number().int().positive(), draftRev: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  notes: v.string().nullable(), publishedBy: v.string(), publishedAt: v.iso.datetime({ offset: true }),
})
export const formVersionSummary = formVersionIdentity.extend({ current: v.boolean() })
export const formVersionSnapshot = {
  schema: formSchema, schemaHash: v.string().regex(/^[a-f0-9]{64}$/u), pluginLock: v.record(pluginIdSchema, v.string().min(1)),
}
export const formVersionDetailSchema = formVersionSummary.extend(formVersionSnapshot)
export const restoreFormSchema = v.strictObject({ versionId: formVersionIdentity.shape.id, expectedDraftRev: formVersionIdentity.shape.draftRev })
export const formRestoreResultSchema = v.strictObject({ rev: formVersionIdentity.shape.draftRev, restored: v.boolean() })
export type FormRestoreInput = v.infer<typeof restoreFormSchema>
export type FormRestoreResult = v.infer<typeof formRestoreResultSchema>
export type FormVersionDetail = v.infer<typeof formVersionDetailSchema>
export const formVersionsSchema = v.strictObject({ items: v.array(formVersionSummary), nextCursor: v.string().nullable() })
export type FormVersionSummary = v.infer<typeof formVersionSummary>
const formWorkspaceOption = v.object({ id: v.string(), name: v.string() })
export const formWorkspaceOptionsSchema = v.object({
  items: v.array(formWorkspaceOption), nextCursor: v.string().nullable(),
})
const readableFormWorkspace = formWorkspaceOption.extend({ parentId: v.string().nullable() })
export const readableFormWorkspacesSchema = v.strictObject({ items: v.array(readableFormWorkspace), nextCursor: v.string().nullable() })
export type ReadableFormWorkspace = v.infer<typeof readableFormWorkspace>
export type FormStatus = v.infer<typeof formStatus>
export type FormMetadata = v.infer<typeof formMetadata>
export type FormListRecord = v.infer<typeof formListRecord>
export type FormWorkspaceOption = v.infer<typeof formWorkspaceOption>
const templateSummary = v.strictObject({
  id: v.string(), name: v.string(), category: v.string(), locale: v.string(), source: v.enum(['system', 'tenant']),
})
export const formTemplatesSchema = v.strictObject({ items: v.array(templateSummary), nextCursor: v.string().nullable() })
export const formTemplateSchema = templateSummary.extend({ schema: formSchema })
export type FormTemplateSummary = v.infer<typeof templateSummary>
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
const formLinkDate = v.iso.datetime({ offset: true })
const formLinkStatus = v.enum(['active', 'paused', 'revoked'])
const formLinkRecipient = v.strictObject({ email: v.string(), name: v.string().exactOptional() })
export const formLinkSchema = v.object({
  id: v.string(), formId: v.string(), kind: v.enum(['public', 'single_use', 'personal', 'expiring']),
  slug: v.string().nullable(), status: formLinkStatus, recipient: formLinkRecipient.nullable(),
  prefill: v.record(v.json<JsonValue>()), lockedKeys: v.array(v.string()),
  opensAt: formLinkDate.nullable(), closesAt: formLinkDate.nullable(), maxSubmissions: v.number().int().positive().nullable(),
  usedCount: v.number().int().min(0), createdAt: formLinkDate, updatedAt: formLinkDate,
  publicUrl: v.string().nullable(), etag: v.string(),
})
export const formLinkPageSchema = v.object({ items: v.array(formLinkSchema), nextCursor: v.string().nullable() })
export const formLinkIssuedSchema = v.object({ link: formLinkSchema, url: v.string().nullable() })
export type FormLink = v.infer<typeof formLinkSchema>
export const bulkLinkRecipientsSchema = v.array(formLinkRecipient).min(1).max(200)
const bulkLinkItemSchema = formLinkIssuedSchema.extend({ delivery: v.enum(['not_requested', 'sent', 'failed', 'replayed']) })
export const bulkFormLinksSchema = v.object({ items: v.array(bulkLinkItemSchema) })
export type BulkFormLink = v.infer<typeof bulkLinkItemSchema>
const builderField = v.object({
  id: v.string().min(1), kind: v.enum(['field', 'display', 'section', 'repeat']),
  version: v.number().int().positive(), category: v.string(), icon: v.string(),
  label: v.record(v.string()), defaultProps: v.record(v.json<JsonValue>()),
  propsSchema: v.record(v.unknown()).optional(),
  pii: v.boolean().exactOptional(),
})
const builderValidator = v.object({
  id: v.string().min(1), kind: v.enum(['local', 'remote']), paramsSchema: v.record(v.unknown()),
  messageKey: v.string().exactOptional(), source: v.literal('tenant').exactOptional(),
})
const blockEntry = { id: v.string().min(1), label: textSchema, fragment: blockFragmentSchema, description: v.string().exactOptional(),
  category: v.string().exactOptional() }
const builderBlock = v.union([
  v.object({ ...blockEntry, source: v.literal('tenant'), version: v.number().int().positive() }),
  v.object({ ...blockEntry, source: v.literal('plugin') }),
])
export const builderCatalog = v.object({ fields: v.array(builderField), validators: v.array(builderValidator).exactOptional(),
  blocks: v.array(builderBlock).exactOptional(), lintPlugins: strings.exactOptional(), panelPlugins: strings.exactOptional() })
export const blockMetadata = v.strictObject({ id: v.string().regex(/^blk_[0-9A-HJKMNP-TV-Z]{26}$/u), name: v.string(), description: v.string(),
  currentVersion: v.number().int().positive(), createdAt: v.iso.datetime({ offset: true }), archivedAt: v.iso.datetime({ offset: true }).nullable() })
export const blockSnapshot = blockMetadata.extend({ version: v.number().int().positive(), fragment: blockFragmentSchema })
export type BuilderCatalogField = v.infer<typeof builderField>
export type BuilderCatalogValidator = v.infer<typeof builderValidator>
export const pluginSchema = v.object({ id: v.string(), version: v.string(), displayName: v.record(v.string()), description: v.record(v.string()),
  status: v.enum(['installed', 'disabled', 'failed']), enabled: v.boolean(), configuredEnabled: v.boolean(), dependsOn: strings,
  configSchema: v.record(v.unknown()).nullable(), config: v.record(v.json<JsonValue>()),
  secrets: v.array(v.object({ name: v.string(), label: v.record(v.string()), configured: v.boolean() })),
})
const audit = v.object({ id: v.string(), seq: v.string(), occurredAt: v.iso.datetime({ offset: true }), action: v.string(),
  actor: v.object({ type: v.enum(['user', 'respondent', 'apiKey', 'system', 'plugin']), id: v.string().nullable() }),
  subject: v.object({ type: v.string(), id: v.string().nullable() }),
})
export const pluginsSchema = v.object({ items: v.array(pluginSchema), nextCursor: v.string().nullable() })
export const auditVerificationSchema = v.object({
  from: v.string().nullable(), to: v.string().nullable(), firstBrokenSeq: v.string().nullable(),
})
export const auditSchema = v.object({ items: v.array(audit), nextCursor: v.string().nullable() })
export const platformTenantSchema = v.object({ id: v.string(), slug: v.string(), name: v.string(), status: v.enum(['active', 'suspended', 'deleted']),
  planId: v.string(), createdAt: v.iso.datetime({ offset: true }), updatedAt: v.iso.datetime({ offset: true }) })
const platformLimit = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable()
const platformLimits = v.object({ forms: platformLimit, members: platformLimit, submissionsPerMonth: platformLimit, storageBytes: platformLimit,
  aiTokensPerMonth: platformLimit, customDomains: platformLimit, byokUnlimited: v.boolean().exactOptional() })
export const platformPlanSchema = v.object({ id: v.string(), name: v.string(), limits: platformLimits, createdAt: v.iso.datetime({ offset: true }) })
export const platformTenantsSchema = v.object({ items: v.array(platformTenantSchema), nextCursor: v.string().nullable() })
export const platformPlansSchema = v.object({ items: v.array(platformPlanSchema), nextCursor: v.string().nullable() })
const priceMicros = v.string().regex(/^(?:0|[1-9][0-9]{0,11})$/u)
const modelProvider = v.string().trim().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9_.-]*$/u).max(180)
const aiModelId = v.string().trim().min(1).max(240)
export const modelPriceInputSchema = v.strictObject({
  provider: modelProvider, model: aiModelId,
  inputMicrosPerMillion: priceMicros,
  outputMicrosPerMillion: priceMicros,
})
const modelPriceSchema = modelPriceInputSchema.extend({ source: v.enum(['reference', 'platform']) })
export const modelPricesSchema = v.strictObject({ items: v.array(modelPriceSchema) })
export type ModelPriceInput = v.infer<typeof modelPriceInputSchema>
export type ModelPrice = v.infer<typeof modelPriceSchema>
export type ModelPrices = v.infer<typeof modelPricesSchema>

const tenantAiSelectionShape = {
  provider: modelProvider, model: aiModelId, fallbackModel: aiModelId.exactOptional(), perFeature: aiFeatureTargetsSchema.exactOptional(),
}
export const tenantAiSelectionSchema = v.strictObject({ ...tenantAiSelectionShape, fallback: aiTargetSchema.exactOptional() })
export const tenantAiSelectionInputSchema = v.strictObject({
  ...tenantAiSelectionShape, fallback: aiTargetSchema.nullable().exactOptional(),
})
const tenantAiProvider = v.strictObject({
  id: modelProvider, pluginId: v.string(), name: v.record(v.string(), v.string()), active: v.boolean(),
  key: v.enum(['missing', 'set', 'unavailable']),
})
const tenantAiUsage = v.strictObject({ period: v.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u), usedTokens: v.string().regex(/^\d+$/u),
  limit: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable() })
export const tenantAiSettingsSchema = v.strictObject({
  selection: tenantAiSelectionSchema.nullable(), providers: v.array(tenantAiProvider), usage: tenantAiUsage,
  privacy: aiPrivacySettingsSchema.exactOptional(), glossary: aiTranslationGlossarySchema.exactOptional(),
})
const discoveredAiModel = v.strictObject({
  id: aiModelId, contextTokens: v.number().int().positive().max(Number.MAX_SAFE_INTEGER).exactOptional(),
  vision: v.boolean().exactOptional(), tools: v.boolean().exactOptional(), jsonSchema: v.boolean().exactOptional(), local: v.boolean(),
})
export const aiConnectionSchema = v.strictObject({ models: v.array(discoveredAiModel).max(10_000), selectedModelAvailable: v.boolean() })
export type TenantAiSelection = v.infer<typeof tenantAiSelectionSchema>
export type TenantAiSelectionInput = v.infer<typeof tenantAiSelectionInputSchema>
export type TenantAiSettings = v.infer<typeof tenantAiSettingsSchema>
export type AiConnection = v.infer<typeof aiConnectionSchema>


const platformPlugin = v.object({
  id: v.string(), packageName: v.string().nullable(), version: v.string(), trust: v.enum(['core', 'platform']),
  status: v.enum(['installed', 'disabled', 'failed']), error: v.string().nullable(), candidate: v.string().regex(/^[0-9a-f]{64}$/u).nullable(),
  requestedPermissions: strings, approvedPermissions: strings,
})
export const platformPluginsSchema = v.object({ items: v.array(platformPlugin), nextCursor: v.string().nullable() })
export const platformPluginApprovalSchema = v.object({ restartRequired: v.literal(true) })
const queueCount = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const platformQueue = v.object({
  id: v.string(), paused: v.boolean(), queued: queueCount, deferred: queueCount, blocked: queueCount,
  ready: queueCount, active: queueCount, failed: queueCount, total: queueCount,
})
const platformDelivery = v.object({ id: v.string(), eventId: v.string(), tenantId: v.string().nullable(),
  consumer: v.string(), attempt: v.number().int().min(1).max(10) })
export const platformQueuesSchema = v.object({ view: v.literal('queues'), items: v.array(platformQueue), nextCursor: v.string().nullable() })
export const platformDeliveriesSchema = v.object({ view: v.literal('dead'), items: v.array(platformDelivery), nextCursor: v.string().nullable() })
const readiness = v.enum(['ready', 'not_ready'])
export const platformAuditChecksSchema = v.strictObject({
  checkedAt: v.iso.datetime({ offset: true }).nullable(), scopes: v.number().int().min(0), issueCount: v.number().int().min(0),
  firstIssue: v.strictObject({ tenantId: v.string().nullable(), firstBrokenSeq: v.string() }).nullable(),
})
export const platformHealthSchema = v.strictObject({
  status: readiness, checks: v.strictObject({ postgres: readiness, migrations: readiness, criticalPlugins: readiness }),
})
export const problemSchema = v.object({ code: v.string(), requestId: v.string().optional() })
const apiIssue = v.object({
  code: v.string(), message: v.string(),
  path: v.array(v.union([v.string(), v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)])),
})
export const problemIssuesSchema = v.object({ issues: v.array(apiIssue).max(1_000) })
export type WrongformFieldIssue = v.infer<typeof apiIssue>

const member = v.object({ id: v.string(), userId: v.string(), email: v.string(), name: v.string(), roleId: v.string(),
  status: v.enum(['active', 'invited']), createdAt: v.string() })
const role = v.object({ id: v.string(), key: v.string(), name: v.string(), permissions: strings, isSystem: v.boolean() })
const workspace = v.object({ id: v.string(), parentId: v.string().nullable(), name: v.string(), createdAt: v.string() })
const grant = v.object({ id: v.string(), workspaceId: v.string(), principalType: v.enum(['user', 'role']), principalId: v.string(), permissions: strings })
const apiKey = v.object({ id: v.string(), name: v.string(), prefix: v.string(), scopes: strings, createdBy: v.string(), createdAt: v.string(),
  expiresAt: v.string().nullable(), lastUsedAt: v.string().nullable(), revokedAt: v.string().nullable() })
export const managementSchemas = { member, role, workspace, grant, apiKey }
export const invitationSchema = v.object({ id: v.string(), roleId: v.string(), status: v.literal('invited'), expiresAt: v.string() })
export const ownerInvitationStatusSchema = v.strictObject({ pending: v.boolean() })
export const issuedKeySchema = v.object({ key: apiKey, token: v.string() })
export const managementPages = {
  members: v.object({ items: v.array(member), nextCursor: v.string().nullable() }),
  roles: v.object({ items: v.array(role), nextCursor: v.string().nullable() }),
  workspaces: v.object({ items: v.array(workspace), nextCursor: v.string().nullable() }),
  grants: v.object({ items: v.array(grant), nextCursor: v.string().nullable() }),
  apiKeys: v.object({ items: v.array(apiKey), nextCursor: v.string().nullable() }),
}
export type TenantMember = v.infer<typeof member>
export type TenantRole = v.infer<typeof role>
export type Workspace = v.infer<typeof workspace>
export type WorkspaceGrant = v.infer<typeof grant>
export type TenantApiKey = v.infer<typeof apiKey>

export type AccountProfile = v.infer<typeof profileSchema>
export type LoginResult = v.infer<typeof loginSchema>
export type TotpEnrollment = v.infer<typeof totpSchema>
export type TenantDetails = v.infer<typeof tenantSchema>
export type TenantPlugin = v.infer<typeof pluginSchema>
export type AuditEntry = v.infer<typeof audit>
export type PlatformTenant = v.infer<typeof platformTenantSchema>
export type PlatformPlan = v.infer<typeof platformPlanSchema>
export type PlatformPlugin = v.infer<typeof platformPlugin>
export type PlatformDelivery = v.infer<typeof platformDelivery>
export type PlatformQueue = v.infer<typeof platformQueue>

export const adminPageCatalog = v.object({
  tenantId: v.string(),
  pages: v.array(v.object({
    id: v.string(), pluginId: pluginIdSchema, path: v.string(), title: textSchema, moduleUrl: v.string(),
    nav: v.object({ label: textSchema, order: v.number().int().exactOptional() }).exactOptional(),
  })),
})
export type AdminPage = v.infer<typeof adminPageCatalog>['pages'][number]
