import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { runCoreMigrations, runMigrations } from './migrate.js'
import type { PluginMigrationSource } from './migrate.js'
import type { DatabasePool, SqlExecutor } from './pools.js'

const paths: string[] = []

async function migrationDirectory(files: Readonly<Record<string, string>>) {
  const path = await mkdtemp(join(tmpdir(), 'wrongform-migrations-'))
  paths.push(path)
  await Promise.all(Object.entries(files).map(([name, sql]) => writeFile(join(path, name), sql)))
  return path
}

async function pluginSource(id: string, body?: string, dependsOn: Record<string, string> = {}): Promise<PluginMigrationSource> {
  const packageDirectory = await migrationDirectory({})
  if (body !== undefined) {
    const folder = join(packageDirectory, 'migrations')
    await mkdir(folder)
    await writeFile(join(folder, '0001_init.sql'), body)
  }
  return { packageDirectory, manifest: { id, version: '1.0.0', dependsOn } }
}

function fixture(isolated = true) {
  let hasLedger = false
  let ledger = new Map<string, string>()
  const commands: string[] = []
  const pool: DatabasePool = {
    async query() { throw new Error('Expected a transaction') },
    async close() {},
    async transaction(run) {
      let present = hasLedger
      const pendingLedger = new Map(ledger)
      const sql: SqlExecutor = {
        async query(statement, values = []) {
          commands.push(statement)
          if (statement.includes('to_regclass')) return [{ present }]
          if (statement.startsWith('SELECT name, checksum')) {
            const [owner] = values
            return [...pendingLedger]
              .filter(([key]) => key.startsWith(`${owner}/`))
              .map(([key, checksum]) => ({ name: key.split('/')[1], checksum }))
          }
          if (statement.startsWith('INSERT INTO core.schema_migrations')) {
            const [owner, name, checksum] = values
            if (typeof owner !== 'string' || typeof name !== 'string' || typeof checksum !== 'string' || !present) {
              throw new Error('Invalid migration ledger write')
            }
            pendingLedger.set(`${owner}/${name}`, checksum)
          }
          if (statement.includes('CREATE TABLE core.schema_migrations')) present = true
          if (statement.includes('AS isolated')) return [{ isolated }]
          if (statement === 'broken sql' || values[0] === 'broken sql') throw new Error('Invalid SQL')
          return []
        },
      }
      const result = await run(sql)
      ledger = pendingLedger
      hasLedger = present
      return result
    },
  }
  return { pool, commands, getLedger: () => ledger }
}

afterEach(async () => {
  await Promise.all(paths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

const coreFiles = [
  '0001_core.sql', '0002_pgboss.sql', '0003_event_consumptions.sql', '0004_event_deliveries.sql', '0005_identity_lookup.sql',
  '0006_magic_login_tokens.sql', '0007_identity_memberships.sql', '0008_workspace_grants_lookup.sql',
  '0009_platform_creation_requests.sql',
  '0010_platform_resource_revisions.sql',
  '0011_tenant_role_management.sql',
  '0012_workspace_management.sql',
  '0013_tenant_membership_management.sql',
  '0014_tenant_invitations.sql',
  '0015_plugin_installation_approvals.sql',
  '0016_tenant_plugin_catalog.sql',
  '0017_audit_source_events.sql',
  '0018_installation_settings.sql',
  '0019_forms.sql',
  '0020_form_transactions.sql',
  '0021_builder_catalog.sql',
  '0022_draft_history_retention.sql',
  '0023_form_publication.sql',
  '0024_form_comments.sql',
  '0025_block_library.sql',
  '0026_ai_usage.sql',
  '0027_ai_pricing.sql',
  '0028_access_links.sql',
  '0029_respondent_sessions.sql',
  '0030_respondent_link_context.sql',
  '0031_respondent_verifications.sql',
  '0032_respondent_locale.sql',
  '0033_respondent_retention.sql',
  '0034_upload_storage.sql',
  '0035_upload_termination.sql',
  '0036_upload_completion.sql',
  '0037_upload_staging_cleanup.sql',
  '0038_form_media.sql',
  '0039_form_version_media.sql',
  '0040_file_scan.sql',
  '0041_submissions.sql',
  '0042_submission_write.sql',
  '0043_submitted_respondent_draft.sql',
  '0044_submissions_inbox_indexes.sql',
  '0045_saved_submission_views.sql',
  '0046_submission_metadata_updates.sql',
  '0047_submission_notification_lookup.sql',
  '0048_webhook_endpoints.sql',
  '0049_webhook_delivery_plans.sql',
  '0050_theme_management.sql',
  '0051_webhook_delivery_attempts.sql',
  '0052_webhook_redelivery.sql',
  '0053_webhook_dead_streak.sql',
  '0054_theme_media_grants.sql',
  '0055_tenant_domains.sql',
  '0056_datasets.sql',
  '0057_dataset_import.sql',
  '0058_dataset_search.sql',
  '0059_response_exports.sql',
  '0060_export_schedules.sql',
  '0061_submission_revisions.sql',
  '0062_submission_value_updates.sql',
  '0063_export_output_expiry_index.sql',
  '0064_submission_correction_requests.sql',
  '0065_privacy_requests.sql',
  '0066_privacy_matching_indexes.sql',
  '0067_privacy_export_jobs.sql',
  '0068_inbox_removal.sql',
  '0069_privacy_erasure.sql',
  '0070_submission_retention.sql',
  '0071_document_storage.sql',
  '0072_document_render_jobs.sql',
  '0073_document_template_archive.sql',
  '0074_document_archive_policy.sql',
  '0075_respondent_receipt_document_jobs.sql',
  '0076_receipt_document_delivery_scope.sql',
  '0077_document_bulk_jobs.sql',
  '0078_ai_threads.sql',
  '0079_ai_quota_exempt.sql',
  '0080_ai_cost_counters.sql',
  '0081_ai_provider_attempts.sql',
  '0082_ai_digitize_jobs.sql',
  '0083_ai_digitize_applied_form.sql',
  '0084_ai_digitize_overlay_file.sql',
  '0085_ai_digitize_image_pages.sql',
  '0086_ai_digitize_docx.sql',
  '0087_submission_insights.sql',
  '0088_submission_insight_revision.sql',
  '0089_submission_insight_file.sql',
  '0090_submission_insight_digest.sql',
  '0091_submission_content_revision.sql',
  '0092_workflow_storage.sql',
  '0093_workflow_notifications.sql',
  '0094_submission_tracking_token.sql',
  '0095_workflow_review_corrections.sql',
  '0096_workflow_document_jobs.sql',
  '0097_workflow_notification_preferences.sql',
  '0098_workflow_action_links.sql',
  '0099_workflow_run_failure_notices.sql',
  '0100_workflow_escalation_notices.sql',
  '0101_response_note_mentions.sql',
  '0102_workflow_member_email_preferences.sql',
  '0103_workflow_webhook_requests.sql',
  '0104_workflow_daily_digests.sql',
  '0105_workflow_step_notices.sql',
  '0106_workflow_webhook_content_revision.sql',
  '0107_workflow_classification_requests.sql',
  '0108_workflow_step_email_digests.sql',
  '0109_audit_chain.sql',
  '0110_audit_chain_ranges.sql',
  '0111_audit_chain_payload.sql',
  '0112_audit_chain_checks.sql',
  '0113_response_encryption_keys.sql',
  '0114_passkey_challenges.sql',
  '0115_passkey_credentials.sql',
  '0116_session_primary_method.sql',
  '0117_oidc_login_states.sql',
  '0118_oidc_provider_configurations.sql',
  '0119_protected_submission_value_updates.sql',
  '0120_tenant_bound_oidc_sessions.sql',
  '0121_oidc_workspace_grants.sql',
  '0122_protected_receipt_recipients.sql',
  '0123_protected_response_email_matching.sql',
  '0124_protected_privacy_archive_scope.sql',
  '0125_protected_response_contact_updates.sql',
  '0126_protected_file_content.sql',
  '0127_response_envelope_revisions.sql',
  '0128_saml_provider_login_states.sql',
  '0129_tenant_bound_saml_sessions.sql',
  '0130_scim_credentials.sql',
  '0131_seal_legacy_sensitive_responses.sql',
  '0132_scim_directory_users.sql',
  '0133_scim_directory_groups.sql',
  '0134_tenant_security_policy.sql',
  '0135_scim_role_mappings.sql',
  '0136_scim_membership_role_sync.sql',
  '0137_scim_workspace_grants.sql',
  '0138_tenant_script_versions.sql',
  '0139_session_second_factor_method.sql',
  '0140_active_tenant_script_version.sql',
  '0141_organization_legal_holds.sql',
  '0142_saml_portal_approvals.sql',
  '0143_tenant_session_activity.sql',
  '0144_encrypted_respondent_drafts.sql',
  '0145_submission_event_keys.sql',
  '0146_submission_event_partition_state.sql',
  '0147_tenant_response_retention_floor.sql',
  '0148_submission_event_switch_functions.sql',
  '0149_outbox_event_keys.sql',
  '0150_outbox_partition_state.sql',
  '0151_audit_log_event_keys.sql',
  '0152_outbox_partition_switch.sql',
  '0153_submission_partition_keys.sql',
  '0154_webhook_delivery_partition_keys.sql',
  '0155_audit_partition_state.sql',
  '0156_submission_partition_state.sql',
  '0157_webhook_partition_state.sql',
  '0158_audit_record_writer.sql',
  '0159_webhook_delivery_plan_writer.sql',
  '0160_audit_partition_cutover.sql',
  '0161_workflow_condition_script_lock.sql',
  '0162_webhook_partition_cutover.sql',
  '0163_submission_partition_cutover.sql', '0164_magic_login_destination.sql',
  '0165_tenant_database_target.sql',
  '0166_dedicated_database_owner.sql',
  '0167_workflow_move_version_constraint.sql',
  '0168_script_move_version_constraint.sql',
  '0169_retention_move_history.sql',
  '0170_file_key_references.sql',
  '0171_file_key_reference_truncate_guard.sql',
  '0172_restore_staged_revoked_documents.sql',
  '0173_dedicated_recipient_references.sql',
  '0174_respondent_session_locations.sql',
  '0175_respondent_resume_locations.sql',
  '0176_dedicated_file_keys.sql',
  '0177_response_tracking_locations.sql',
  '0178_access_link_locations.sql',
  '0179_document_verification_locations.sql',
  '0180_response_edit_locations.sql',
  '0181_assigned_privacy_erasure.sql',
  '0182_workflow_action_locations.sql',
  '0183_assigned_builder_thread_references.sql',
  '0184_assigned_workflow_notice_references.sql',
  '0185_assigned_workflow_digest_references.sql',
  '0186_magic_link_issued_at.sql',
  '0187_respondent_resume_authorization.sql',
  '0188_correction_authorization.sql',
  '0189_workflow_action_authorization.sql',
  '0190_revoke_disabled_account_sessions.sql',
  '0191_federated_session_reauthentication.sql',
  '0192_monthly_submission_usage.sql',
  '0193_file_storage_usage.sql',
  '0194_upload_tenant_expiry_index.sql',
  '0195_password_recovery_challenges.sql',
  '0196_workflow_step_timing.sql',
  '0197_payment_intents.sql',
  '0198_payment_provider_events.sql',
  '0199_payment_refunds.sql',
  '0200_payment_inbox_index.sql',
  '0201_document_signing_policy.sql',
  '0202_payment_creation_retry_policy.sql',
  '0203_payment_checkout_data_binding.sql',
  '0204_google_sheets_oauth_states.sql',
  '0205_google_sheets_form_mappings.sql',
  '0206_google_sheets_row_reservations.sql',
  '0207_exports_pending_tenant_index.sql',
  '0208_ai_reserved_tenant_index.sql',
  '0209_magic_login_return_to.sql',
  '0210_document_signing_failure_code.sql',
  '0211_document_preview_jobs.sql',
  '0212_respondent_page_clock.sql',
]

test('uses the installed core baseline and records exact file checksums', async () => {
  const { pool, commands, getLedger } = fixture()
  await expect(runCoreMigrations(pool)).resolves.toEqual({ applied: coreFiles, skipped: [] })
  expect(commands[0]).toMatch(/ISOLATION LEVEL READ COMMITTED/)
  expect(commands[1]).toMatch(/pg_advisory_xact_lock/)
  const baseline = commands.find(statement => statement.includes('CREATE TABLE core.schema_migrations'))
  expect(getLedger().get('core/0001_core.sql')).toBe(createHash('sha256').update(baseline ?? '').digest('hex'))
  await expect(runCoreMigrations(pool)).resolves.toEqual({ applied: [], skipped: coreFiles })
})

test('sorts files and rejects changes to a migration already recorded in the ledger', async () => {
  const { pool, commands } = fixture()
  const path = await migrationDirectory({
    '0003_third.sql': 'SELECT 3', '0001_core.sql': 'CREATE TABLE core.schema_migrations (id text)',
    'README.md': 'Instructions', '0002_second.sql': 'SELECT 2',
  })
  await expect(runCoreMigrations(pool, path)).resolves.toEqual({
    applied: ['0001_core.sql', '0002_second.sql', '0003_third.sql'], skipped: [],
  })
  expect(commands.indexOf('SELECT 2')).toBeLessThan(commands.indexOf('SELECT 3'))
  await writeFile(join(path, '0002_second.sql'), 'SELECT 22')
  await writeFile(join(path, '0004_fourth.sql'), 'SELECT 4')
  await expect(runCoreMigrations(pool, path)).rejects.toMatchObject({ code: 'db.migration_checksum_mismatch' })
  expect(commands).not.toContain('SELECT 4')
})

test('rejects malformed file names and missing baselines before opening a transaction', async () => {
  const { pool, commands } = fixture()
  await expect(runCoreMigrations(pool, await migrationDirectory({ 'custom.sql': 'SELECT 1' }))).rejects.toMatchObject({
    code: 'db.migration_name_invalid',
  })
  await expect(runCoreMigrations(pool, await migrationDirectory({ '0002_valid.sql': 'SELECT 2' }))).rejects.toMatchObject({
    code: 'db.migration_baseline_missing',
  })
  expect(commands).toEqual([])
})

test('preserves the SQL error and rolls the applied ledger back on failure', async () => {
  const { pool, getLedger } = fixture()
  const path = await migrationDirectory({
    '0001_core.sql': 'CREATE TABLE core.schema_migrations (id text)',
    '0002_invalid.sql': 'broken sql',
  })
  await expect(runCoreMigrations(pool, path)).rejects.toMatchObject({
    code: 'db.migration_failed', cause: expect.objectContaining({ message: 'Invalid SQL' }),
  })
  expect(getLedger().size).toBe(0)
})

test('migrates verified plugin packages in dependency order and maintains an owner-scoped ledger', async () => {
  const { pool, commands, getLedger } = fixture()
  const plugins = await Promise.all([
    pluginSource('consumer', 'CREATE TABLE consumer_table (id integer)', { provider: '^1.0.0' }),
    pluginSource('provider', 'CREATE TABLE provider_table (id integer)'),
    pluginSource('client-only'),
  ])
  const result = await runMigrations(pool, { plugins })
  expect(result).toMatchObject({
    core: { applied: coreFiles },
    plugins: {
      provider: { applied: ['0001_init.sql'] }, consumer: { applied: ['0001_init.sql'] },
      'client-only': { applied: [] },
    },
  })
  const runs = commands.filter(statement => statement.startsWith('SELECT "plugin_'))
  expect(runs).toEqual([
    'SELECT "plugin_provider"."__wrongform_apply_migration"($1)',
    'SELECT "plugin_consumer"."__wrongform_apply_migration"($1)',
  ])
  expect(getLedger().size).toBe(coreFiles.length + 2)
  expect((await runMigrations(pool, { plugins })).plugins.consumer).toEqual({ applied: [], skipped: ['0001_init.sql'] })
  expect(commands.filter(statement => statement.startsWith('SELECT "plugin_'))).toEqual(runs)
})

test('provisions a reserved KV table for approved storage without requiring a plugin migration', async () => {
  const { pool, commands, getLedger } = fixture()
  const plugin = await pluginSource('storage-plugin')
  const storage = { ...plugin, manifest: { ...plugin.manifest, permissions: ['storage:own'] } }
  expect((await runMigrations(pool, { plugins: [storage] })).plugins[storage.manifest.id])
    .toEqual({ applied: ['kernel:kv-v1'], skipped: [] })
  const statement = commands.find(sql => sql.includes('CREATE TABLE "plugin_storage_plugin".kv'))
  expect(statement).toContain('FORCE ROW LEVEL SECURITY')
  expect(getLedger().get('storage-plugin/kernel:kv-v1')).toBe(createHash('sha256').update(statement ?? '').digest('hex'))
  expect((await runMigrations(pool, { plugins: [storage] })).plugins[storage.manifest.id])
    .toEqual({ applied: [], skipped: ['kernel:kv-v1'] })
  expect(commands.filter(sql => sql.includes('CREATE TABLE "plugin_storage_plugin".kv'))).toHaveLength(1)
})

test('rejects a non-isolated migration role and rolls back the complete run', async () => {
  const { pool, commands, getLedger } = fixture(false)
  const plugin = await pluginSource('example-plugin', 'CREATE TABLE example (id integer)')
  await expect(runMigrations(pool, { plugins: [plugin] })).rejects.toMatchObject({
    code: 'db.migration_role_unsafe',
  })
  expect(commands.some(statement => statement.startsWith('SELECT "plugin_'))).toBe(false)
  expect(getLedger().size).toBe(0)
})

test('rejects a reserved migration owner and rolls back SQL failures', async () => {
  const { pool, commands, getLedger } = fixture()
  await expect(runMigrations(pool, { plugins: [await pluginSource('core')] })).rejects.toMatchObject({
    code: 'db.migration_owner_invalid',
  })
  expect(commands).toEqual([])
  await expect(runMigrations(pool, { plugins: [await pluginSource('broken-plugin', 'broken sql')] })).rejects.toMatchObject({
    code: 'db.migration_failed', cause: expect.objectContaining({ message: 'Invalid SQL' }),
  })
  expect(getLedger().size).toBe(0)
})
