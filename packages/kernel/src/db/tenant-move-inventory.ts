import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import type { SqlExecutor } from './pools.js'

const tenantTables = new Set([
  'access_links', 'ai_digitize_image_pages', 'ai_digitize_jobs', 'ai_threads',
  'block_versions', 'blocks', 'comments', 'dataset_rows', 'dataset_search', 'dataset_versions', 'datasets',
  'document_bulk_jobs', 'document_render_jobs', 'document_template_versions', 'document_templates', 'documents',
  'event_consumptions', 'event_deliveries', 'export_schedules', 'exports', 'file_key_references', 'file_storage_usage', 'files', 'form_ops', 'form_pruned_op_ids',
  'form_submission_counters', 'form_transactions', 'form_version_media', 'form_versions', 'forms',
  'gdpr_erase_targets', 'gdpr_requests', 'legal_holds', 'notifications', 'outbox', 'outbox_event_keys',
  'payment_intents', 'payment_provider_events', 'payment_refunds', 'respondent_drafts', 'respondent_sessions', 'respondent_verifications', 'saved_views',
  'submission_correction_requests', 'submission_event_keys', 'submission_events', 'submission_insights',
  'submission_keys', 'submission_monthly_usage', 'submission_retention_runs', 'submissions', 'templates', 'tenant_creation_requests', 'tenant_script_versions',
  'tenant_scripts', 'tenant_user_references', 'themes', 'uploads', 'webhook_deliveries', 'webhook_delivery_attempts', 'webhook_delivery_keys',
  'webhooks', 'workflow_classification_requests', 'workflow_email_digest_items', 'workflow_email_digests',
  'workflow_run_inputs', 'workflow_runs', 'workflow_tasks', 'workflow_versions', 'workflow_waits',
  'workflow_webhook_requests', 'workflows', 'workspaces',
])

const primaryTables = new Set([
  'access_link_locations',
  'ai_jobs', 'ai_pricing', 'ai_usage', 'api_keys', 'audit_chain', 'audit_chain_check_runs', 'audit_chain_checks', 'audit_log',
  'audit_log_event_keys', 'audit_seq', 'auth_identities', 'dedicated_database_owner', 'document_verification_locations', 'encryption_keys',
  'google_sheets_form_mappings', 'google_sheets_oauth_states', 'google_sheets_row_reservations', 'installation_settings', 'magic_login_tokens', 'memberships', 'oidc_login_states', 'oidc_providers',
  'passkey_challenges', 'passkey_credentials', 'password_recovery_challenges', 'plans', 'platform_creation_requests', 'plugin_installations',
  'rate_limit_buckets', 'respondent_session_locations', 'roles', 'saml_login_states', 'saml_portal_approvals', 'saml_providers', 'schema_migrations',
  'response_edit_locations', 'response_tracking_locations',
  'scim_credentials', 'scim_group_members', 'scim_groups', 'scim_role_mappings', 'scim_users', 'secrets',
  'sessions', 'tenant_domains', 'tenant_plugins', 'tenant_session_activity', 'tenants',
  'usage_counters', 'users', 'workflow_action_locations', 'workspace_grants',
])

const maintenanceTables = new Set([
  'audit_log_next', 'audit_log_next_other', 'audit_log_previous', 'audit_partition_state',
  'document_preview_jobs', 'outbox_next', 'outbox_next_other', 'outbox_partition_state', 'outbox_previous',
  'submission_event_partition_state', 'submission_events_next', 'submission_events_next_other', 'submission_events_previous',
  'submission_partition_state', 'submissions_next', 'submissions_next_other', 'submissions_previous',
  'webhook_deliveries_next', 'webhook_deliveries_next_other', 'webhook_deliveries_previous', 'webhook_partition_state',
])

const catalogRows = v.array(v.strictObject({
  schema: v.string(),
  name: v.string(),
  tenantPolicy: v.boolean(),
  foreignKeys: v.array(v.string()),
}))

type RelationScope = 'tenant' | 'primary' | 'maintenance'
export interface TenantMoveRelation {
  readonly schema: string
  readonly name: string
  readonly scope: RelationScope
  readonly foreignKeys: readonly string[]
}

function relationScope(schema: string, name: string): RelationScope {
  if (schema !== 'core' || tenantTables.has(name)) return 'tenant'
  if (primaryTables.has(name)) return 'primary'
  if (maintenanceTables.has(name)) return 'maintenance'
  throw new WfError('db.tenant_move_unknown_relation', 'A core table is missing from the tenant move catalog')
}

export async function readTenantMoveInventory(sql: SqlExecutor): Promise<readonly TenantMoveRelation[]> {
  const rows = catalogRows.parse(await sql.query(`
    SELECT namespace.nspname::text AS schema, relation.relname::text AS name,
           (relation.relrowsecurity AND relation.relforcerowsecurity AND EXISTS (
              SELECT 1 FROM pg_catalog.pg_attribute AS attribute
              WHERE attribute.attrelid = relation.oid AND attribute.attname = 'tenant_id'
                AND attribute.attnum > 0 AND NOT attribute.attisdropped AND attribute.atttypid = 'pg_catalog.text'::regtype
           ) AND EXISTS (
              SELECT 1 FROM pg_catalog.pg_policy AS policy
              WHERE policy.polrelid = relation.oid AND policy.polname = 'tenant_isolation'
           )) AS "tenantPolicy",
           ARRAY(SELECT DISTINCT pg_catalog.format('%I.%I', referenced_namespace.nspname, referenced.relname)
             FROM pg_catalog.pg_constraint AS dependency
             JOIN pg_catalog.pg_class AS referenced ON referenced.oid = dependency.confrelid
             JOIN pg_catalog.pg_namespace AS referenced_namespace ON referenced_namespace.oid = referenced.relnamespace
             WHERE dependency.conrelid = relation.oid AND dependency.contype = 'f' AND dependency.conparentid = 0
           ) AS "foreignKeys"
    FROM pg_catalog.pg_class AS relation
    JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE (namespace.nspname = 'core' OR namespace.nspname ~ '^plugin_')
      AND relation.relkind IN ('r', 'p', 'f') AND NOT relation.relispartition
    ORDER BY namespace.nspname COLLATE "C", relation.relname COLLATE "C"
  `))
  return rows.map(({ schema, name, tenantPolicy, foreignKeys }) => {
    const scope = relationScope(schema, name)
    if (scope === 'tenant' && !tenantPolicy) {
      throw new WfError('db.tenant_move_relation_unscoped', 'A tenant table is missing its text tenant key or enforced tenant isolation policy')
    }
    return { schema, name, scope, foreignKeys: foreignKeys.toSorted() }
  })
}

export function compareTenantMoveInventories(source: readonly TenantMoveRelation[], target: readonly TenantMoveRelation[]) {
  const liveSource = source.filter(relation => relation.scope === 'tenant')
  const liveTarget = target.filter(relation => relation.scope === 'tenant')
  const targets = new Map(liveTarget.map(relation => [JSON.stringify([relation.schema, relation.name]), relation.foreignKeys]))
  if (liveSource.length !== liveTarget.length || liveSource.some(relation => {
    const foreignKeys = targets.get(JSON.stringify([relation.schema, relation.name]))
    return !foreignKeys || foreignKeys.length !== relation.foreignKeys.length ||
      foreignKeys.some((key, index) => key !== relation.foreignKeys[index])
  })) {
    throw new WfError('db.tenant_move_inventory_mismatch', 'Source and target tenant tables and foreign key targets must match')
  }
}
