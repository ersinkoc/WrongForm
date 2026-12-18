import { sql } from 'drizzle-orm'
import { bigint, boolean, check, foreignKey, index, inet, integer, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'
import { bytea, citext, core, jsonObject, tenantPolicy, timestamptz } from './common.js'

export const plans = core.table('plans', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  limits: jsonObject('limits').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
})

export const tenants = core.table('tenants', {
  id: text('id').primaryKey(),
  slug: text('slug').unique('tenants_slug_key').notNull(),
  name: text('name').notNull(),
  status: text('status', { enum: ['active', 'suspended', 'deleted'] }).notNull(),
  planId: text('plan_id').notNull().references(() => plans.id),
  settings: jsonObject('settings').notNull().default({}),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  securityPolicy: jsonObject('security_policy').notNull().default({}),
  responseRetentionMinDays: bigint('response_retention_min_days', { mode: 'bigint' }),
  dbTarget: text('db_target').notNull().default('shared'),
}, table => [
  check('tenants_security_policy_object_check', sql`jsonb_typeof(${table.securityPolicy}) = 'object'`),
  check('tenants_response_retention_min_days_check', sql`${table.responseRetentionMinDays} BETWEEN 1 AND 9007199254740991`),
  check('tenants_slug_check', sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]{1,47}$'`),
  check('tenants_status_check', sql`${table.status} IN ('active', 'suspended', 'deleted')`),
  check('tenants_db_target_format', sql`${table.dbTarget} = 'shared' OR ${table.dbTarget} ~ '^dedicated:[a-z][a-z0-9-]{0,62}$'`),
  uniqueIndex('tenants_dedicated_db_target_key').on(table.dbTarget).where(sql`${table.dbTarget} <> 'shared'`),
  tenantPolicy(table.id),
]).enableRLS()

export const dedicatedDatabaseOwner = core.table('dedicated_database_owner', {
  singleton: boolean('singleton').primaryKey().default(true),
  tenantId: text('tenant_id').notNull(),
  targetRef: text('target_ref').notNull(),
  reservedAt: timestamptz('reserved_at').notNull().default(sql`clock_timestamp()`),
}, table => [
  check('dedicated_database_owner_singleton_check', sql`${table.singleton}`),
  check('dedicated_database_owner_tenant_id_check', sql`${table.tenantId} ~ '^tnt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('dedicated_database_owner_target_ref_check', sql`${table.targetRef} ~ '^[a-z][a-z0-9-]{0,62}$'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const users = core.table('users', {
  id: text('id').primaryKey(),
  email: citext('email').unique('users_email_key').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash'),
  locale: text('locale').notNull().default('en'),
  isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
  status: text('status', { enum: ['active', 'disabled'] }).notNull().default('active'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  lastLoginAt: timestamptz('last_login_at'),
  preferences: jsonObject('preferences').notNull().default({}),
}, table => [
  check('users_preferences_object_check', sql`jsonb_typeof(${table.preferences}) = 'object'`),
])

export const roles = core.table('roles', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  permissions: text('permissions').array().notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  archivedAt: timestamptz('archived_at'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
}, table => [
  unique('roles_tenant_id_key_key').on(table.tenantId, table.key),
  unique('roles_tenant_id_id_key').on(table.tenantId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const memberships = core.table('memberships', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  userId: text('user_id').notNull().references(() => users.id),
  roleId: text('role_id').notNull(),
  status: text('status', { enum: ['invited', 'active', 'removed'] }).notNull(),
  inviteTokenHash: text('invite_token_hash'),
  invitedBy: text('invited_by'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  inviteExpiresAt: timestamptz('invite_expires_at'),
  inviteDelivery: jsonObject('invite_delivery'),
}, table => [
  check('memberships_status_check', sql`${table.status} IN ('invited', 'active', 'removed')`),
  unique('memberships_tenant_id_user_id_key').on(table.tenantId, table.userId),
  index('memberships_active_user_idx').on(table.userId, table.tenantId).where(sql`${table.status} = 'active'`),
  index('memberships_live_role_idx').on(table.tenantId, table.roleId).where(sql`${table.status} IN ('active', 'invited')`),
  index('memberships_live_directory_idx').on(table.tenantId, table.id).where(sql`${table.status} IN ('active', 'invited')`),
  foreignKey({
    name: 'memberships_tenant_id_role_id_fkey',
    columns: [table.tenantId, table.roleId],
    foreignColumns: [roles.tenantId, roles.id],
  }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workspaces = core.table('workspaces', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  parentId: text('parent_id'),
  name: text('name').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  archivedAt: timestamptz('archived_at'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
}, table => [
  unique('workspaces_tenant_id_id_key').on(table.tenantId, table.id),
  index('workspaces_live_parent_idx').on(table.tenantId, table.parentId).where(sql`${table.archivedAt} IS NULL`),
  foreignKey({
    name: 'workspaces_tenant_id_parent_id_fkey',
    columns: [table.tenantId, table.parentId],
    foreignColumns: [table.tenantId, table.id],
  }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workspaceGrants = core.table('workspace_grants', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  principalType: text('principal_type', { enum: ['user', 'role'] }).notNull(),
  principalId: text('principal_id').notNull(),
  permissions: text('permissions').array().notNull(),
  revokedAt: timestamptz('revoked_at'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  oidcManaged: boolean('oidc_managed').notNull().default(false),
  scimManaged: boolean('scim_managed').notNull().default(false),
}, table => [
  check('workspace_grants_scim_user_check', sql`NOT ${table.scimManaged} OR (${table.principalType} = 'user' AND NOT ${table.oidcManaged})`),
  uniqueIndex('workspace_grants_scim_active_idx').on(table.tenantId, table.principalId, table.workspaceId)
    .where(sql`${table.scimManaged} AND ${table.revokedAt} IS NULL`),
  check('workspace_grants_oidc_user_check', sql`NOT ${table.oidcManaged} OR ${table.principalType} = 'user'`),
  uniqueIndex('workspace_grants_oidc_active_idx').on(table.tenantId, table.principalId, table.workspaceId)
    .where(sql`${table.oidcManaged} AND ${table.revokedAt} IS NULL`),
  check('workspace_grants_principal_type_check', sql`${table.principalType} IN ('user', 'role')`),
  index('workspace_grants_tenant_principal_idx').on(table.tenantId, table.principalType, table.principalId),
  index('workspace_grants_live_workspace_idx').on(table.tenantId, table.workspaceId, table.id).where(sql`${table.revokedAt} IS NULL`),
  foreignKey({
    name: 'workspace_grants_tenant_id_workspace_id_fkey',
    columns: [table.tenantId, table.workspaceId],
    foreignColumns: [workspaces.tenantId, workspaces.id],
  }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const authIdentities = core.table('auth_identities', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  provider: text('provider').notNull(),
  subject: text('subject').notNull(),
  data: jsonObject('data').notNull().default({}),
}, table => [
  unique('auth_identities_provider_subject_key').on(table.provider, table.subject),
  index('auth_identities_user_provider_idx').on(table.userId, table.provider),
])

export const sessions = core.table('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  tokenHash: text('token_hash').unique('sessions_token_hash_key').notNull(),
  activeTenantId: text('active_tenant_id'),
  mfaVerifiedAt: timestamptz('mfa_verified_at'),
  ip: inet('ip'),
  userAgent: text('user_agent'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  expiresAt: timestamptz('expires_at').notNull(),
  revokedAt: timestamptz('revoked_at'),
  primaryMethod: text('primary_method', { enum: ['password', 'magic-link', 'passkey', 'oidc', 'saml'] }),
  oidcProviderId: text('oidc_provider_id').references(() => oidcProviders.id),
  oidcProviderRevision: bigint('oidc_provider_revision', { mode: 'bigint' }),
  samlProviderId: text('saml_provider_id'),
  samlProviderRevision: bigint('saml_provider_revision', { mode: 'bigint' }),
  mfaMethod: text('mfa_method', { enum: ['totp', 'passkey', 'recovery-code'] }),
  federatedVerifiedAt: timestamptz('federated_verified_at'),
}, table => [
  check('sessions_mfa_method_check', sql`${table.mfaMethod} IS NULL OR (${table.mfaVerifiedAt} IS NOT NULL
    AND ${table.mfaMethod} IN ('totp','passkey','recovery-code'))`),
  check('sessions_primary_method_check', sql`${table.primaryMethod} IN ('password','magic-link','passkey','oidc','saml')`),
  foreignKey({ name: 'sessions_saml_provider_fkey', columns: [table.activeTenantId, table.samlProviderId],
    foreignColumns: [samlProviders.tenantId, samlProviders.id] }),
  check('sessions_saml_scope_check', sql`
    (${table.primaryMethod} IS NOT DISTINCT FROM 'saml' AND ${table.activeTenantId} IS NOT NULL AND ${table.samlProviderId} IS NOT NULL
      AND ${table.samlProviderRevision} IS NOT NULL AND ${table.samlProviderRevision} > 0) OR
    (${table.primaryMethod} IS DISTINCT FROM 'saml' AND ${table.samlProviderId} IS NULL AND ${table.samlProviderRevision} IS NULL)
  `),
  check('sessions_oidc_scope_check', sql`
    (${table.primaryMethod} IS NOT DISTINCT FROM 'oidc' AND ${table.activeTenantId} IS NOT NULL AND ${table.oidcProviderId} IS NOT NULL
      AND ${table.oidcProviderRevision} IS NOT NULL AND ${table.oidcProviderRevision} > 0) OR
    (${table.primaryMethod} IS DISTINCT FROM 'oidc' AND ${table.oidcProviderId} IS NULL AND ${table.oidcProviderRevision} IS NULL)
  `),
])

export const magicLoginTokens = core.table('magic_login_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  expiresAt: timestamptz('expires_at').notNull(),
  consumedAt: timestamptz('consumed_at'),
  platformDestination: boolean('platform_destination').notNull().default(false),
  issuedAt: timestamptz('issued_at').default(sql`statement_timestamp()`),
  returnTo: text('return_to'),
}, table => [
  check('magic_login_tokens_token_hash_check', sql`${table.tokenHash} ~ '^[a-f0-9]{64}$'`),
  check('magic_login_tokens_return_to_length', sql`char_length(${table.returnTo}) BETWEEN 1 AND 2048`),
  index('magic_login_tokens_expiry_idx').on(table.expiresAt),
])

export const apiKeys = core.table('api_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  prefix: text('prefix').notNull(),
  tokenHash: text('token_hash').unique('api_keys_token_hash_key').notNull(),
  scopes: text('scopes').array().notNull(),
  createdBy: text('created_by').notNull(),
  expiresAt: timestamptz('expires_at'),
  lastUsedAt: timestamptz('last_used_at'),
  revokedAt: timestamptz('revoked_at'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  index('api_keys_live_owner_idx').on(table.tenantId, table.createdBy).where(sql`${table.revokedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const passkeyChallenges = core.table('passkey_challenges', {
  challengeHash: text('challenge_hash').primaryKey(),
  purpose: text('purpose', { enum: ['registration', 'authentication', 'mfa'] }).notNull(),
  origin: text('origin').notNull(),
  userId: text('user_id').references(() => users.id),
  sessionId: text('session_id').references(() => sessions.id),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  expiresAt: timestamptz('expires_at').notNull(),
  consumedAt: timestamptz('consumed_at'),
}, table => [
  check('passkey_challenges_challenge_hash_check', sql`${table.challengeHash} ~ '^[0-9a-f]{64}$'`),
  check('passkey_challenges_purpose_check', sql`${table.purpose} IN ('registration', 'authentication', 'mfa')`),
  check('passkey_challenges_origin_check', sql`length(${table.origin}) BETWEEN 1 AND 2048`),
  check('passkey_challenges_scope_check', sql`
    (${table.purpose} = 'authentication' AND ${table.userId} IS NULL AND ${table.sessionId} IS NULL) OR
    (${table.purpose} <> 'authentication' AND ${table.userId} IS NOT NULL AND ${table.sessionId} IS NOT NULL)
  `),
  check('passkey_challenges_window_check', sql`${table.expiresAt} > ${table.createdAt} AND
    (${table.consumedAt} IS NULL OR (${table.consumedAt} >= ${table.createdAt} AND ${table.consumedAt} < ${table.expiresAt}))`),
])

export const passkeyCredentials = core.table('passkey_credentials', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  rpId: text('rp_id').notNull(),
  credentialId: text('credential_id').notNull(),
  publicKey: bytea('public_key').notNull(),
  counter: bigint('counter', { mode: 'number' }).notNull(),
  label: text('label').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  lastUsedAt: timestamptz('last_used_at'),
  revokedAt: timestamptz('revoked_at'),
}, table => [
  check('passkey_credentials_id_check', sql`${table.id} ~ '^pky_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('passkey_credentials_rp_id_check', sql`length(${table.rpId}) BETWEEN 1 AND 253`),
  check('passkey_credentials_credential_id_check', sql`length(${table.credentialId}) BETWEEN 1 AND 1368 AND ${table.credentialId} ~ '^[A-Za-z0-9_-]+$'`),
  check('passkey_credentials_public_key_check', sql`octet_length(${table.publicKey}) BETWEEN 1 AND 8192`),
  check('passkey_credentials_counter_check', sql`${table.counter} BETWEEN 0 AND 4294967295`),
  check('passkey_credentials_label_check', sql`length(${table.label}) BETWEEN 1 AND 80`),
  unique('passkey_credentials_rp_credential_key').on(table.rpId, table.credentialId),
  index('passkey_credentials_live_owner_idx').on(table.userId, table.rpId, table.createdAt, table.id).where(sql`${table.revokedAt} IS NULL`),
])

export const passwordRecoveryChallenges = core.table('password_recovery_challenges', {
  challengeHash: text('challenge_hash').primaryKey(),
  browserHash: text('browser_hash').notNull(),
  accountHash: bytea('account_hash').notNull(),
  userId: text('user_id').notNull().references(() => users.id),
  origin: text('origin').notNull(),
  method: text('method', { enum: ['email', 'passkey'] }).notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  expiresAt: timestamptz('expires_at').notNull(),
  consumedAt: timestamptz('consumed_at'),
}, table => [
  check('password_recovery_challenges_challenge_hash_check', sql`${table.challengeHash} ~ '^[0-9a-f]{64}$'`),
  check('password_recovery_challenges_browser_hash_check', sql`${table.browserHash} ~ '^[0-9a-f]{64}$'`),
  check('password_recovery_challenges_account_hash_check', sql`octet_length(${table.accountHash}) = 32`),
  check('password_recovery_challenges_origin_check', sql`length(${table.origin}) BETWEEN 1 AND 2048`),
  check('password_recovery_challenges_method_check', sql`${table.method} IN ('email', 'passkey')`),
  check('password_recovery_window_check', sql`${table.expiresAt} > ${table.createdAt} AND
    (${table.consumedAt} IS NULL OR (${table.consumedAt} >= ${table.createdAt} AND ${table.consumedAt} < ${table.expiresAt}))`),
])

export const oidcLoginStates = core.table('oidc_login_states', {
  stateHash: text('state_hash').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  providerId: text('provider_id').notNull(),
  providerRevision: bigint('provider_revision', { mode: 'bigint' }).notNull(),
  browserHash: text('browser_hash').notNull(),
  nonce: text('nonce').notNull(),
  verifier: bytea('verifier').notNull(),
  keyVersion: integer('key_version').notNull(),
  returnTo: text('return_to').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  expiresAt: timestamptz('expires_at').notNull(),
  consumedAt: timestamptz('consumed_at'),
  reauthentication: jsonObject('reauthentication'),
}, table => [
  check('oidc_login_states_state_hash_check', sql`${table.stateHash} ~ '^[0-9a-f]{64}$'`),
  check('oidc_login_states_provider_id_check', sql`${table.providerId} ~ '^oid_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('oidc_login_states_provider_revision_check', sql`${table.providerRevision} > 0`),
  check('oidc_login_states_browser_hash_check', sql`${table.browserHash} ~ '^[0-9a-f]{64}$'`),
  check('oidc_login_states_nonce_check', sql`${table.nonce} ~ '^[A-Za-z0-9_-]{43}$'`),
  check('oidc_login_states_verifier_check', sql`octet_length(${table.verifier}) > 0`),
  check('oidc_login_states_key_version_check', sql`${table.keyVersion} > 0`),
  check('oidc_login_states_return_to_check', sql`length(${table.returnTo}) BETWEEN 1 AND 2048`),
  check('oidc_login_states_window_check', sql`${table.expiresAt} > ${table.createdAt} AND
    (${table.consumedAt} IS NULL OR (${table.consumedAt} >= ${table.createdAt} AND ${table.consumedAt} < ${table.expiresAt}))`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const oidcProviders = core.table('oidc_providers', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  name: text('name').notNull(),
  issuer: text('issuer').notNull(),
  clientId: text('client_id').notNull(),
  scopes: text('scopes').array().notNull(),
  trustedOrigins: text('trusted_origins').array().notNull(),
  claimMapping: jsonObject('claim_mapping').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  updatedAt: timestamptz('updated_at').notNull().default(sql`statement_timestamp()`),
}, table => [
  check('oidc_providers_id_check', sql`${table.id} ~ '^oid_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('oidc_providers_name_check', sql`length(${table.name}) BETWEEN 1 AND 120`),
  check('oidc_providers_issuer_check', sql`${table.issuer} LIKE 'https://%'`),
  check('oidc_providers_client_id_check', sql`length(${table.clientId}) BETWEEN 1 AND 512`),
  check('oidc_providers_claim_mapping_check', sql`jsonb_typeof(${table.claimMapping}) = 'object'`),
  check('oidc_providers_revision_check', sql`${table.revision} > 0`),
  unique('oidc_providers_client_key').on(table.tenantId, table.issuer, table.clientId),
  index('oidc_providers_tenant_idx').on(table.tenantId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const samlProviders = core.table('saml_providers', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  name: text('name').notNull(),
  idpEntityId: text('idp_entity_id').notNull(),
  entryPoint: text('entry_point').notNull(),
  certificates: text('certificates').array().notNull(),
  emailAttribute: text('email_attribute').notNull(),
  nameAttribute: text('name_attribute'),
  claimMapping: jsonObject('claim_mapping').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  updatedAt: timestamptz('updated_at').notNull().default(sql`statement_timestamp()`),
  portalLoginEnabled: boolean('portal_login_enabled').notNull().default(false),
}, table => [
  check('saml_providers_id_check', sql`${table.id} ~ '^sam_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('saml_providers_name_check', sql`length(${table.name}) BETWEEN 1 AND 120`),
  check('saml_providers_idp_entity_id_check', sql`length(${table.idpEntityId}) BETWEEN 1 AND 1024`),
  check('saml_providers_entry_point_check', sql`${table.entryPoint} LIKE 'https://%'`),
  check('saml_providers_certificates_check', sql`cardinality(${table.certificates}) BETWEEN 1 AND 5 AND array_position(${table.certificates}, NULL) IS NULL`),
  check('saml_providers_email_attribute_check', sql`length(${table.emailAttribute}) BETWEEN 1 AND 1024`),
  check('saml_providers_name_attribute_check', sql`length(${table.nameAttribute}) BETWEEN 1 AND 1024`),
  check('saml_providers_claim_mapping_check', sql`jsonb_typeof(${table.claimMapping}) = 'object'`),
  check('saml_providers_revision_check', sql`${table.revision} > 0`),
  unique('saml_providers_tenant_id_key').on(table.tenantId, table.id),
  unique('saml_providers_entity_key').on(table.tenantId, table.idpEntityId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const samlLoginStates = core.table('saml_login_states', {
  stateHash: text('state_hash').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  providerId: text('provider_id').notNull(),
  providerRevision: bigint('provider_revision', { mode: 'bigint' }).notNull(),
  browserHash: text('browser_hash').notNull(),
  requestId: text('request_id').notNull(),
  returnTo: text('return_to').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  expiresAt: timestamptz('expires_at').notNull(),
  consumedAt: timestamptz('consumed_at'),
  reauthentication: jsonObject('reauthentication'),
}, table => [
  check('saml_login_states_state_hash_check', sql`${table.stateHash} ~ '^[0-9a-f]{64}$'`),
  check('saml_login_states_provider_revision_check', sql`${table.providerRevision} > 0`),
  check('saml_login_states_browser_hash_check', sql`${table.browserHash} ~ '^[0-9a-f]{64}$'`),
  check('saml_login_states_request_id_check', sql`${table.requestId} ~ '^_wf_[A-Za-z0-9_-]{32}$'`),
  check('saml_login_states_return_to_check', sql`length(${table.returnTo}) BETWEEN 1 AND 2048`),
  check('saml_login_states_window_check', sql`${table.expiresAt} > ${table.createdAt} AND
    (${table.consumedAt} IS NULL OR (${table.consumedAt} >= ${table.createdAt} AND ${table.consumedAt} < ${table.expiresAt}))`),
  foreignKey({ name: 'saml_login_states_provider_fkey', columns: [table.tenantId, table.providerId], foreignColumns: [samlProviders.tenantId, samlProviders.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()
