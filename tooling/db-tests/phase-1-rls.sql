DO $$
DECLARE
  invalid_relation text;
BEGIN
  IF to_regclass('core.schema_migrations') IS NULL OR to_regclass('core.event_consumptions') IS NULL THEN
    RAISE EXCEPTION 'Core ledger or event-consumption table missing';
  END IF;
  IF has_schema_privilege('wrongform_app', 'core', 'CREATE') THEN
    RAISE EXCEPTION 'Tenant connection can create objects in core';
  END IF;
  SELECT format('%I.%I', n.nspname, c.relname) INTO invalid_relation
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN LATERAL (VALUES (CASE c.relname
    WHEN 'tenants' THEN 'id'
    WHEN 'audit_seq' THEN 'tenant_key'
    ELSE 'tenant_id'
  END)) AS scope(column_name)
  CROSS JOIN LATERAL (VALUES (CASE c.relname
    WHEN 'audit_chain_checks' THEN 'false'
    ELSE format('(%I = NULLIF(current_setting(''app.tenant_id''::text, true), ''''::text))', scope.column_name)
  END)) AS expected(predicate)
  WHERE n.nspname = 'core' AND c.relkind IN ('r', 'p')
    AND (c.relname IN ('tenants', 'audit_seq', 'audit_chain_checks') OR EXISTS (
      SELECT FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    ))
    AND NOT (
      c.relrowsecurity AND c.relforcerowsecurity
      AND EXISTS (
        SELECT FROM pg_catalog.pg_policy p
        WHERE p.polrelid = c.oid AND p.polname = 'tenant_isolation'
          AND p.polcmd = '*' AND p.polpermissive AND p.polroles = ARRAY[0::oid]
          AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) = expected.predicate
          AND pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) = expected.predicate
      )
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_policy p
        WHERE p.polrelid = c.oid AND p.polname <> 'tenant_isolation'
          AND NOT (
            c.relname = 'templates' AND p.polname = 'system_template_reads'
            AND p.polcmd = 'r' AND p.polpermissive AND p.polroles = ARRAY[0::oid]
            AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) IS NOT DISTINCT FROM '(tenant_id IS NULL)'
            AND p.polwithcheck IS NULL
          )
      )
    )
  ORDER BY c.relname
  LIMIT 1;
  IF invalid_relation IS NOT NULL THEN
    RAISE EXCEPTION 'Table % is missing its required tenant isolation or has an unexpected policy', invalid_relation;
  END IF;
  IF ARRAY(SELECT tablename::text FROM pg_catalog.pg_tables
           WHERE schemaname = 'core' ORDER BY tablename::text COLLATE "C")
     IS DISTINCT FROM string_to_array(current_setting('wrongform.test_core_tables'), ',') THEN
    RAISE EXCEPTION 'The core tables do not match the migration declarations';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.document_template_versions', 'UPDATE,DELETE') OR
     has_table_privilege('wrongform_app', 'core.documents', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.documents', 'file_id', 'UPDATE') OR
     NOT has_column_privilege('wrongform_app', 'core.documents', 'revoked_at', 'UPDATE') THEN
    RAISE EXCEPTION 'Document sources and template versions must be immutable for the application role';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.submission_events', 'UPDATE,DELETE') OR
     has_table_privilege('wrongform_app', 'core.submissions', 'UPDATE,DELETE') OR
     has_column_privilege('wrongform_app', 'core.submissions', 'tenant_id', 'UPDATE') OR
     NOT has_column_privilege('wrongform_app', 'core.submissions', 'deleted_at', 'UPDATE') OR
     NOT has_table_privilege('wrongform_app', 'core.saved_views', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.saved_views', 'tenant_id', 'UPDATE') OR
     has_column_privilege('wrongform_app', 'core.form_submission_counters', 'tenant_id', 'UPDATE') OR
     NOT has_column_privilege('wrongform_app', 'core.form_submission_counters', 'last_number', 'UPDATE') THEN
    RAISE EXCEPTION 'Tenant connection may hide responses and remove saved views within tenant scope';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.gdpr_erase_targets', 'UPDATE') OR
     has_column_privilege('wrongform_app', 'core.gdpr_requests', 'erase_applied_at', 'UPDATE') OR
     has_column_privilege('wrongform_app', 'core.submission_events', 'data', 'UPDATE') OR
     NOT has_function_privilege('wrongform_app', 'core.apply_privacy_erasure(text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Privacy erasure must use the scoped erasure operation';
  END IF;
  IF NOT has_table_privilege('wrongform_app', 'core.submission_retention_runs', 'SELECT') OR
     has_table_privilege('wrongform_app', 'core.submission_retention_runs', 'INSERT,UPDATE,DELETE') OR
     has_function_privilege('wrongform_app', 'core.lock_submissions_for_redaction(text,text[])', 'EXECUTE') OR
     has_function_privilege('wrongform_app', 'core.redact_submissions(text,text[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'Only the platform may apply response retention';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.gdpr_requests', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.gdpr_requests', 'subject_email_hash', 'UPDATE') OR
     NOT has_column_privilege('wrongform_app', 'core.gdpr_requests', 'status', 'UPDATE') OR
     NOT has_table_privilege('wrongform_app', 'core.gdpr_requests', 'INSERT') THEN
    RAISE EXCEPTION 'Tenant connection may record privacy requests for controlled processing';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.submission_correction_requests', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.submission_correction_requests', 'note', 'UPDATE') OR
     has_column_privilege('wrongform_app', 'core.submission_correction_requests', 'token_digest', 'UPDATE') OR
     NOT has_column_privilege('wrongform_app', 'core.submission_correction_requests', 'completed_at', 'UPDATE') THEN
    RAISE EXCEPTION 'Tenant connection may complete a correction without changing its authorization';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.exports', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.exports', 'query', 'UPDATE') OR
     has_column_privilege('wrongform_app', 'core.exports', 'requested_by', 'UPDATE') OR
     NOT has_column_privilege('wrongform_app', 'core.exports', 'status', 'UPDATE') THEN
    RAISE EXCEPTION 'Tenant connection should only update export execution columns';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.export_schedules', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.export_schedules', 'form_id', 'UPDATE') OR
     has_column_privilege('wrongform_app', 'core.export_schedules', 'created_by', 'UPDATE') OR
     NOT has_column_privilege('wrongform_app', 'core.export_schedules', 'next_at', 'UPDATE') THEN
    RAISE EXCEPTION 'Tenant connection can advance export schedules but cannot change ownership';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.form_version_media', 'UPDATE,DELETE') OR
     NOT has_table_privilege('wrongform_app', 'core.form_version_media', 'SELECT') OR
     NOT has_table_privilege('wrongform_app', 'core.form_version_media', 'INSERT') THEN
    RAISE EXCEPTION 'Tenant connection must read and append published media associations';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.access_links', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.access_links', 'token_hash', 'UPDATE') THEN
    RAISE EXCEPTION 'Tenant connection can delete links or rewrite their digests';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.respondent_sessions', 'DELETE') OR
     has_table_privilege('wrongform_app', 'core.respondent_drafts', 'DELETE') OR
     has_table_privilege('wrongform_app', 'core.respondent_verifications', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.respondent_verifications', 'tenant_id', 'UPDATE') OR
     has_column_privilege('wrongform_app', 'core.respondent_sessions', 'initial_values', 'UPDATE') OR
     has_column_privilege('wrongform_app', 'core.respondent_sessions', 'link_context', 'UPDATE') THEN
    RAISE EXCEPTION 'Tenant connection can delete respondent records or rewrite their initial values';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.form_ops', 'DELETE') OR
     has_table_privilege('wrongform_app', 'core.form_pruned_op_ids', 'INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Tenant connection can change draft history retention records';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.ai_usage', 'DELETE') OR
     has_column_privilege('wrongform_app', 'core.ai_usage', 'reserved_input_tokens', 'UPDATE') THEN
    RAISE EXCEPTION 'Tenant connection can rewrite AI reservations';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.ai_pricing', 'SELECT,INSERT,UPDATE,DELETE') OR
     has_column_privilege('wrongform_app', 'core.ai_pricing', 'revision', 'SELECT') OR
     has_column_privilege('wrongform_app', 'core.ai_pricing', 'overrides', 'UPDATE') OR
     NOT has_column_privilege('wrongform_app', 'core.ai_pricing', 'overrides', 'SELECT') THEN
    RAISE EXCEPTION 'Tenant connection can only read the active model rate data';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.platform_creation_requests', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Tenant connection can access platform creation requests';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.users', 'SELECT') OR
     has_table_privilege('wrongform_app', 'core.tenant_member_directory', 'INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Tenant connection has broad identity privileges';
  END IF;
  IF has_table_privilege('wrongform_app', 'core.installation_settings', 'SELECT,INSERT,UPDATE,DELETE') OR
     has_column_privilege('wrongform_app', 'core.installation_settings', 'singleton', 'SELECT') OR
     NOT has_column_privilege('wrongform_app', 'core.installation_settings', 'public_url', 'SELECT') THEN
    RAISE EXCEPTION 'Tenant connection must have read access to the public URL column only';
  END IF;
END
$$;

INSERT INTO core.plans (id, name, limits) VALUES ('pln_dev', 'Development', '{}');
INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
  VALUES ('test-plugin', '1.0.0', 'platform', '{}', 'installed');

DO $$
DECLARE
  suffix text;
  tenant text;
  dataset text;
  form text;
  publication text;
  export_id text;
  output_file text;
  submission text;
  template text;
  document text;
  pdf_file text;
BEGIN
  FOREACH suffix IN ARRAY ARRAY['a', 'b'] LOOP
    tenant := 'tnt_' || suffix;
    INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES (tenant, 'tenant-' || suffix, suffix, 'active', 'pln_dev');
    INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash)
      VALUES ('dom_' || repeat(upper(suffix), 26), tenant, suffix || '.example.test', repeat(suffix, 64));
    dataset := 'ds_' || repeat(upper(suffix), 26);
    INSERT INTO core.datasets (id, tenant_id, key, name, columns, row_key_column, active_version, row_count)
      VALUES (dataset, tenant, 'fixture', 'Dataset fixture', '[{"key":"title","type":"string"}]', 'title', 1, 1);
    INSERT INTO core.dataset_versions (tenant_id, dataset_id, version, row_count) VALUES (tenant, dataset, 1, 1);
    INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data)
      VALUES (tenant, dataset, 1, 'fixture', jsonb_build_object('title', suffix));
    INSERT INTO core.dataset_search (tenant_id, dataset_id, version, column_key, row_key, search_text)
      VALUES (tenant, dataset, 1, 'title', 'fixture', suffix);
    INSERT INTO core.users (id, email, name) VALUES ('usr_' || suffix, suffix || '@example.test', suffix);
    INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ('rol_' || suffix, tenant, 'owner', 'Owner', '{}');
    INSERT INTO core.tenant_creation_requests (tenant_id, actor_id, operation, key_hash, request_hash, expires_at)
      VALUES (tenant, 'usr_' || suffix, 'role.create', 'fixture-key', 'fixture-request', now() + interval '1 day');
    INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
      VALUES ('mem_' || suffix, tenant, 'usr_' || suffix, 'rol_' || suffix, 'active');
    INSERT INTO core.workspaces (id, tenant_id, name) VALUES ('ws_' || suffix, tenant, 'Workspace');
    form := 'frm_' || repeat(upper(suffix), 26);
    publication := 'fv_' || repeat(upper(suffix), 26);
    export_id := 'exp_' || repeat(upper(suffix), 26);
    output_file := 'fil_' || repeat(upper(suffix), 26);
    INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      VALUES (form, tenant, 'ws_' || suffix, 'Form fixture', 'export-fixture', 'published', '{}', 'usr_' || suffix);
    INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES (publication, tenant, form, 1, '{}', 'fixture', '{}', 0, 'usr_' || suffix);
    submission := 'sub_' || repeat(upper(suffix), 26);
    template := 'dt_' || repeat(upper(suffix), 26);
    document := 'doc_' || repeat(upper(suffix), 26);
    pdf_file := 'fil_' || repeat(upper(suffix), 25) || '0';
    INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
      VALUES (submission, tenant, form, publication, 1, '{}', '{}');
    INSERT INTO core.document_templates (id,tenant_id,form_id,name,kind,current_version)
      VALUES (template, tenant, form, 'Fixture template', 'auto', 1);
    INSERT INTO core.document_template_versions (tenant_id,template_id,version,definition)
      VALUES (tenant, template, 1, '{}');
    INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,status,owner_type,owner_id,sha256)
      VALUES (pdf_file, tenant, 'local', 't/' || tenant || '/2026/12/' || pdf_file,
        'fixture.pdf','application/pdf',1,'clean','document',document,repeat(suffix,64));
    INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code)
      VALUES (document, tenant, submission, template, 1, pdf_file, repeat(suffix,64), repeat(upper(suffix),10));
    INSERT INTO core.document_render_jobs (id,tenant_id,submission_id,workspace_id,revision,template_id,template_version,file_id,
      requested_by,requested_by_kind,locale,status,requested_at,completed_at)
      VALUES (document,tenant,submission,'ws_' || suffix,'1',template,1,pdf_file,'usr_' || suffix,'user','en','ready',now(),now());
    INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, status, owner_type, owner_id)
      VALUES (output_file, tenant, 'local', 't/' || tenant || '/2026/12/' || output_file,
        'fixture.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 1, 'clean', 'export', export_id);
    INSERT INTO core.exports (id, tenant_id, form_id, form_version_id, format, locale, query, latest_number, requested_by, requested_by_kind)
      VALUES (export_id, tenant, form, publication, 'exports-core/xlsx', 'en', '{}', 1, 'usr_' || suffix, 'user');
    INSERT INTO core.export_schedules (id, tenant_id, form_id, created_by, name, cron, time_zone, format, query, recipient_ids, next_at)
      VALUES ('esc_' || repeat(upper(suffix), 26), tenant, form, 'usr_' || suffix, 'Weekly fixture', '0 9 * * 1',
        'Europe/Tallinn', 'xlsx', '{}', ARRAY['usr_' || suffix], now() + interval '1 day');

    INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      VALUES ('grant_' || suffix, tenant, 'ws_' || suffix, 'role', 'rol_' || suffix, '{}');
    INSERT INTO core.api_keys (id, tenant_id, name, prefix, token_hash, scopes, created_by)
      VALUES ('key_' || suffix, tenant, 'API', suffix, 'hash-' || suffix, '{}', 'usr_' || suffix);
    INSERT INTO core.tenant_plugins (tenant_id, plugin_id) VALUES (tenant, 'test-plugin');
    INSERT INTO core.secrets (id, tenant_id, owner, name, ciphertext, key_version)
      VALUES ('scr_' || suffix, tenant, 'test-plugin', 'secret', decode('aa', 'hex'), 1);
    INSERT INTO core.outbox (id, tenant_id, type, version, payload) VALUES ('evt_' || suffix, tenant, 'tenant.test', 1, '{}');
    INSERT INTO core.event_consumptions (consumer, event_id, tenant_id) VALUES ('test-plugin.handle', 'evt_' || suffix, tenant);
    INSERT INTO core.event_deliveries (id, tenant_id, consumer, event_id, generation, attempt, status)
      VALUES ('job_' || suffix, tenant, 'test-plugin.handle', 'evt_' || suffix, 0, 1, 'finished');
    INSERT INTO core.audit_seq (tenant_key, last_seq) VALUES (tenant, 1);
    INSERT INTO core.audit_log (id, tenant_id, seq, occurred_at, actor, action, subject_type)
      VALUES ('aud_' || suffix, tenant, 1, now(), '{}', 'tenant.test', 'tenant');
  END LOOP;
END
$$;

INSERT INTO core.secrets (id, owner, name, ciphertext, key_version)
  VALUES ('scr_platform', 'core', 'platform', decode('aa', 'hex'), 1);
INSERT INTO core.outbox (id, type, version, payload) VALUES ('evt_platform', 'platform.test', 1, '{}');
INSERT INTO core.event_consumptions (consumer, event_id) VALUES ('test-plugin.handle', 'evt_platform');
INSERT INTO core.event_deliveries (id, consumer, event_id, generation, attempt, status)
  VALUES ('job_platform', 'test-plugin.handle', 'evt_platform', 0, 1, 'finished');
INSERT INTO core.audit_seq (tenant_key, last_seq) VALUES ('', 1);
INSERT INTO core.audit_log (id, seq, occurred_at, actor, action, subject_type)
  VALUES ('aud_platform', 1, now(), '{}', 'platform.test', 'platform');

SET LOCAL ROLE wrongform_app;

DO $$
BEGIN
  IF EXISTS (SELECT FROM core.tenant_member_directory) THEN
    RAISE EXCEPTION 'Member directory has rows without a tenant';
  END IF;
  PERFORM set_config('app.tenant_id', 'tnt_a', true);
  IF (SELECT array_agg(email ORDER BY email) FROM core.tenant_member_directory) IS DISTINCT FROM ARRAY['a@example.test']::text[] THEN
    RAISE EXCEPTION 'Member directory does not restrict profiles to the current tenant';
  END IF;
  IF core.resolve_invitee('tnt_b', 'user', 'usr_b', 'outside@example.test', 'usr_fixture') IS NOT NULL OR
     core.resolve_invitee('tnt_a', 'user', 'usr_a', 'forbidden@example.test', 'usr_fixture') IS NOT NULL THEN
    RAISE EXCEPTION 'Invitee lookup requires matching tenant and member management permission';
  END IF;
  PERFORM set_config('app.tenant_id', '', true);
END
$$;

DO $$
DECLARE
  scoped record;
  tenant text;
  other_tenant text;
  visible bigint;
  updated bigint;
BEGIN
  FOR scoped IN SELECT * FROM (VALUES
    ('tenants', 'id'), ('roles', 'tenant_id'), ('memberships', 'tenant_id'),
    ('workspaces', 'tenant_id'), ('workspace_grants', 'tenant_id'), ('api_keys', 'tenant_id'),
    ('tenant_plugins', 'tenant_id'), ('secrets', 'tenant_id'), ('outbox', 'tenant_id'),
    ('audit_seq', 'tenant_key'), ('audit_log', 'tenant_id'), ('event_consumptions', 'tenant_id'), ('event_deliveries', 'tenant_id'),
    ('tenant_creation_requests', 'tenant_id'), ('tenant_domains', 'tenant_id'), ('datasets', 'tenant_id'),
    ('dataset_versions', 'tenant_id'), ('dataset_rows', 'tenant_id'), ('dataset_search', 'tenant_id'), ('exports', 'tenant_id'), ('export_schedules', 'tenant_id'),
    ('document_templates', 'tenant_id'), ('document_template_versions', 'tenant_id'), ('documents', 'tenant_id'), ('document_render_jobs', 'tenant_id')
  ) AS tenant_tables(table_name, scope_column) LOOP
    EXECUTE format('SELECT count(*) FROM core.%I', scoped.table_name) INTO visible;
    IF visible <> 0 THEN RAISE EXCEPTION 'Rows visible without tenant in %', scoped.table_name; END IF;
    FOREACH tenant IN ARRAY ARRAY['tnt_a', 'tnt_b'] LOOP
      other_tenant := CASE WHEN tenant = 'tnt_a' THEN 'tnt_b' ELSE 'tnt_a' END;
      PERFORM set_config('app.tenant_id', tenant, true);
      EXECUTE format('SELECT count(*) FROM core.%I', scoped.table_name) INTO visible;
      IF visible <> 1 THEN RAISE EXCEPTION 'Expected one tenant row in %', scoped.table_name; END IF;
      EXECUTE format('SELECT count(*) FROM core.%I WHERE %I = $1', scoped.table_name, scoped.scope_column)
        INTO visible USING other_tenant;
      IF visible <> 0 THEN RAISE EXCEPTION 'Cross-tenant row visible in %', scoped.table_name; END IF;
      BEGIN
        EXECUTE format('UPDATE core.%I SET %I = $1 WHERE %I = $1', scoped.table_name, scoped.scope_column, scoped.scope_column)
          USING other_tenant;
        GET DIAGNOSTICS updated = ROW_COUNT;
        IF updated <> 0 THEN RAISE EXCEPTION 'Cross-tenant update in %', scoped.table_name; END IF;
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      BEGIN
        EXECUTE format('UPDATE core.%I SET %I = $1 WHERE %I = $2', scoped.table_name, scoped.scope_column, scoped.scope_column)
          USING other_tenant, tenant;
        RAISE EXCEPTION 'Cross-tenant reassignment succeeded in %', scoped.table_name;
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      WHEN foreign_key_violation THEN
        IF scoped.table_name NOT IN ('memberships', 'workspaces', 'workspace_grants') THEN RAISE; END IF;
      END;
    END LOOP;
    PERFORM set_config('app.tenant_id', '', true);
  END LOOP;
  IF has_table_privilege(current_user, 'core.users', 'SELECT') THEN
    RAISE EXCEPTION 'Tenant connection can read global identities';
  END IF;
  IF has_table_privilege(current_user, 'core.magic_login_tokens', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'Tenant connection can access magic login tokens';
  END IF;

  PERFORM set_config('app.tenant_id', 'tnt_a', true);
  BEGIN
    INSERT INTO core.dataset_search (tenant_id, dataset_id, version, column_key, row_key, search_text)
      VALUES ('tnt_b', 'ds_' || repeat('B', 26), 1, 'other_title', 'fixture', 'hidden');
    RAISE EXCEPTION 'Cross-tenant dataset search insert succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO core.event_consumptions (consumer, event_id, tenant_id) VALUES ('test-plugin.handle', 'evt_denied', 'tnt_b');
    RAISE EXCEPTION 'Cross-tenant event consumption succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO core.exports (id, tenant_id, form_id, form_version_id, format, locale, query, latest_number, requested_by, requested_by_kind)
      VALUES ('exp_' || repeat('C', 26), 'tnt_b', 'frm_' || repeat('B', 26), 'fv_' || repeat('B', 26),
        'exports-core/xlsx', 'en', '{}', 1, 'usr_b', 'user');
    RAISE EXCEPTION 'Cross-tenant export insert succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO core.exports (id, tenant_id, form_id, form_version_id, format, locale, query, latest_number, requested_by, requested_by_kind)
      VALUES ('exp_' || repeat('C', 26), 'tnt_a', 'frm_' || repeat('A', 26), 'fv_' || repeat('B', 26),
        'exports-core/xlsx', 'en', '{}', 1, 'usr_a', 'user');
    RAISE EXCEPTION 'Cross-tenant export publication reference succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO core.export_schedules (id, tenant_id, form_id, created_by, name, cron, time_zone, format, query, recipient_ids, next_at)
      VALUES ('esc_' || repeat('C', 26), 'tnt_a', 'frm_' || repeat('B', 26), 'usr_a', 'Foreign form', '0 9 * * 1',
        'UTC', 'csv', '{}', ARRAY['usr_a'], now() + interval '1 day');
    RAISE EXCEPTION 'Cross-tenant export schedule form reference succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    UPDATE core.export_schedules SET recipient_ids = ARRAY['usr_a', 'usr_a'] WHERE tenant_id = 'tnt_a';
    RAISE EXCEPTION 'An export schedule accepted duplicate recipients';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE core.export_schedules SET enabled = false WHERE tenant_id = 'tnt_a';
    RAISE EXCEPTION 'A paused export schedule kept an execution time';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE core.exports SET status = 'running', attempt_id = 'fixture-attempt', processed_count = 1
    WHERE tenant_id = 'tnt_a' AND id = 'exp_' || repeat('A', 26);
  IF NOT FOUND THEN RAISE EXCEPTION 'Tenant role could not claim its export'; END IF;
  BEGIN
    UPDATE core.exports SET status = 'ready', attempt_id = NULL, row_count = 1, completed_at = now()
      WHERE tenant_id = 'tnt_a' AND id = 'exp_' || repeat('A', 26);
    RAISE EXCEPTION 'Export became ready without its output file';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE core.exports SET status = 'ready', attempt_id = NULL, row_count = 1, completed_at = now(), file_id = 'fil_' || repeat('B', 26)
      WHERE tenant_id = 'tnt_a' AND id = 'exp_' || repeat('A', 26);
    RAISE EXCEPTION 'Cross-tenant export file reference succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  UPDATE core.exports SET status = 'ready', attempt_id = NULL, row_count = 1, completed_at = now(), file_id = 'fil_' || repeat('A', 26)
    WHERE tenant_id = 'tnt_a' AND id = 'exp_' || repeat('A', 26);
  IF NOT FOUND THEN RAISE EXCEPTION 'Tenant role could not finish its export'; END IF;
  BEGIN
    UPDATE core.event_deliveries SET generation = 1 WHERE id = 'job_a';
    RAISE EXCEPTION 'Tenant role changed a delivery generation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE core.event_deliveries SET status = 'finished' WHERE id = 'job_b';
  IF FOUND THEN RAISE EXCEPTION 'Tenant role updated another tenant''s delivery'; END IF;
  BEGIN
    UPDATE core.memberships SET role_id = 'rol_b' WHERE id = 'mem_a';
    RAISE EXCEPTION 'Cross-tenant role assignment succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    UPDATE core.workspaces SET parent_id = 'ws_b' WHERE id = 'ws_a';
    RAISE EXCEPTION 'Cross-tenant workspace parent assignment succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    UPDATE core.workspace_grants SET workspace_id = 'ws_b' WHERE id = 'grant_a';
    RAISE EXCEPTION 'Cross-tenant workspace grant assignment succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END
$$;

SET LOCAL ROLE wrongform_platform;

DO $$
DECLARE
  template text := 'dt_' || repeat('A',26);
  submission text := 'sub_' || repeat('A',26);
  pdf_file text := 'fil_' || repeat('A',25) || '0';
BEGIN
  BEGIN
    UPDATE core.document_templates SET current_version = 2 WHERE id = template;
    SET CONSTRAINTS core.document_templates_current_version_fkey IMMEDIATE;
    RAISE EXCEPTION 'A missing template version was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO core.document_template_versions (tenant_id,template_id,version,definition,base_file_id)
      VALUES ('tnt_a', template, 2, '{}', 'fil_' || repeat('B',25) || '0');
    RAISE EXCEPTION 'A cross-tenant base PDF was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code)
      VALUES ('doc_' || repeat('C',26),'tnt_a',submission,template,1,pdf_file,repeat('a',64),repeat('C',10));
    RAISE EXCEPTION 'A PDF belonging to another document was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE core.submissions SET deleted_at = now() WHERE id = submission;
    INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code)
      VALUES ('doc_' || repeat('D',26),'tnt_a',submission,template,1,pdf_file,repeat('a',64),repeat('D',10));
    RAISE EXCEPTION 'A document for a deleted submission was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END
$$;

DO $$
BEGIN
  IF (SELECT count(*) FROM core.audit_log) <> 3 THEN
    RAISE EXCEPTION 'Platform connection cannot read the full audit log';
  END IF;
  IF (SELECT count(*) FROM core.event_consumptions) <> 3 THEN
    RAISE EXCEPTION 'Platform connection cannot read the full consumption ledger';
  END IF;
  IF (SELECT count(*) FROM core.event_deliveries) <> 3 THEN
    RAISE EXCEPTION 'Platform connection cannot read all event deliveries';
  END IF;
  BEGIN
    INSERT INTO core.secrets (id, owner, name, ciphertext, key_version)
      VALUES ('scr_duplicate', 'core', 'platform', decode('ab', 'hex'), 1);
    RAISE EXCEPTION 'Duplicate platform secret succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO core.audit_log (id, seq, occurred_at, actor, action, subject_type)
      VALUES ('aud_duplicate', 1, now(), '{}', 'platform.test', 'platform');
    RAISE EXCEPTION 'Duplicate platform audit sequence succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE core.audit_log SET action = 'changed';
    RAISE EXCEPTION 'Audit update succeeded';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
  BEGIN
    DELETE FROM core.audit_log;
    RAISE EXCEPTION 'Audit delete succeeded';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
  BEGIN
    TRUNCATE core.audit_log;
    RAISE EXCEPTION 'Audit truncate succeeded';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
END
$$;
