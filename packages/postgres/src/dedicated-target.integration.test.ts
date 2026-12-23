import { createHash, randomBytes } from 'node:crypto'
import { createTenantSettingsRoutes, createTenantWorkspaceRoutes } from '@wrongform/server'
import { createFormCommentRoutes } from '@wrongform/server'
import { createBlockRoutes, createBuilderAiRoutes } from '@wrongform/server'
import { createTemplateRoutes, seedSystemTemplates } from '@wrongform/server'
import { createDatasetRoutes, createDatasetRowRoutes } from '@wrongform/server'
import { createSavedViewRoutes, createSubmissionAssigneesRoute, createSubmissionNoteMentionsRoute, createSubmissionNoteRoute, startConfiguredServer } from '@wrongform/server'
import { createFormMediaRoutes } from '@wrongform/server'
import { createTenantScriptRoutes } from '@wrongform/server'
import { createSubmissionEditContextRoute, createSubmissionEditOptionsRoute, createSubmissionMetadataRoute } from '@wrongform/server'
import { createAdminDraftScriptPreview, createAdminSubmissionScriptEdit, createBuilderCatalogRoutes, loadAdminSpa } from '@wrongform/server'
import { createFormLinkRoutes } from '@wrongform/server'
import { assignWorkflowTask, createWorkflowCatalogueRoute, createWorkflowDefinitionRoutes, createWorkflowDelegationRoutes, createWorkflowMemberRoute, createWorkflowSimulationRoute, createWorkflowTaskListRoute } from '@wrongform/server'
import { createFormEmailRenderer, createWorkflowDigestDispatcher, registerWorkflowDigestDelivery, registerWorkflowMemberEmail, registerWorkflowNotifications, notifyWorkflowMembers, createWorkflowNotificationRoutes, createWorkflowBatchApprovalRoute, createWorkflowTaskDecisionRoute, createResponseWorkflowRoutes, createSubmissionNotificationsRoute, createWorkflowTrackingRoute, createWorkflowRuntime, registerWorkflowCoreTriggers } from '@wrongform/server'
import { copyFile, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { choicePropsSchema, copyTenantPluginStorage, copyTenantWorkflows, createDatabasePools, createIdentitySessions, EventCatalog, EventConsumers, EventProcessor, Outbox, createRateLimiter, createTenantContentReader, createWrongformKernel, emptySchema, inspectTenantDatabaseTarget, newId, ResponseKeyRing, runCoreMigrations, runMigrations, SecretKeyRing, TenantResponseKeyStore, withDedicatedDatabaseTarget } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools, WrongformConfig } from '@wrongform/kernel'
import { createDraftRoutes, createFileAccessRoutes, createFormPublicationRoutes, createFormRoutes, createHttpApp, createLocalStorage, createProtectedFileContent, createProtectedResponseValues, createRespondentDataSourceRoute, createRespondentDatasetRoute, createRespondentDraftRoute, createRespondentEditRoutes, createRespondentMediaRoute, createRespondentReadRoute, createRespondentRemoteValidatorRoute, createRespondentResumeRoutes, createRespondentStartRoute, createRespondentSubmitRoute, createRespondentUploadRoutes, createRespondentVerificationRoutes, createRuntimeLinkRoutes, createRuntimeResumeRoutes, createSessionAuthenticator, createSubmissionDetailRoute, createSubmissionListRoute, createUploadStagingCleanup, loadRuntimeSpa, readPublishedTenantScripts, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './pg-boss.js'
import { postgresDriver } from './runtime.js'
import { withTestDatabase } from './test-database.js'

const migrations = fileURLToPath(new URL('../../kernel/migrations/', import.meta.url))
const targetMigration = '0165_tenant_database_target.sql'
const copiedBlock = 'blk_00000000000000000000000001'

async function seedFormCopy(source: DatabasePool, tenant: string, other: string, scriptLock: Readonly<Record<string, unknown>>) {
  await source.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES
    ('move-root',$1,'Parent'),('move-other',$2,'Other tenant')`, [tenant, other])
  await source.query(`INSERT INTO core.workspaces (id, tenant_id, parent_id, name)
    SELECT 'move-child-' || id, $1, 'move-root', 'Child' FROM generate_series(1, 100) AS id`, [tenant])
  await source.query(`INSERT INTO core.workspaces (id, tenant_id, parent_id, name)
    VALUES ('move-leaf',$1,'move-child-1','Leaf')`, [tenant])
  await source.query(`INSERT INTO core.themes (id, tenant_id, name, tokens, created_at)
    VALUES ('move-theme',$1,'Theme','{"large":9007199254740993,"noValue":null}','2026-12-08 19:45:00.123456+00')`, [tenant])
  await source.query(`INSERT INTO core.blocks (id,tenant_id,name,description,current_version)
    VALUES ($2,$1,'Block','Two revisions',2)`, [tenant, copiedBlock])
  await source.query(`INSERT INTO core.block_versions (block_id,version,tenant_id,fragment) VALUES
    ($2,1,$1,'{"rootIds":[],"nodes":{},"variables":[{"name":"revision","value":"1"}]}'),
    ($2,2,$1,'{"rootIds":[],"nodes":{},"variables":[{"name":"revision","value":"2"}]}')`, [tenant, copiedBlock])
  await source.query(`INSERT INTO core.forms
    (id, tenant_id, workspace_id, slug, title, status, draft_schema, draft_rev, current_version_id, theme_id, created_by)
    VALUES ('move-form',$1,'move-leaf','copy-fixture','Form','published','{"draft":true}',1,'move-version','move-theme','fixture-actor')`, [tenant])
  await source.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by,script_lock)
    VALUES ('move-version',$1,'move-form',1,'{"published":true}','fixture-hash','{}',1,'fixture-actor',$2::text::jsonb)`, [tenant, JSON.stringify(scriptLock)])
  await source.query(`INSERT INTO core.form_transactions (tenant_id,form_id,tx_id,actor_kind,actor_id,request_hash,response)
    VALUES ($1,'move-form','tx','user','fixture-actor','request','{}')`, [tenant])
  await source.query(`INSERT INTO core.form_ops (form_id,rev,tenant_id,op_id,tx_id,source,kind,payload,inverse)
    VALUES ('move-form',1,$1,'op','tx','user','set','{"draft":true}','{}')`, [tenant])
  await source.query(`INSERT INTO core.form_pruned_op_ids (tenant_id,form_id,op_id) VALUES ($1,'move-form','old-op')`, [tenant])
  await source.query(`UPDATE core.access_links SET status = 'paused', prefill = '{"known":"preserved"}',
    locked_keys = ARRAY['known'], updated_at = '2026-12-08 19:45:00.789123+00'
    WHERE tenant_id = $1 AND form_id = 'move-form' AND kind = 'public'`, [tenant])
  await source.query(`INSERT INTO core.access_links (id,tenant_id,form_id,kind,token_hash,max_submissions,created_by)
    VALUES ('move-single',$1,'move-form','single_use',repeat('a',64),1,'fixture-actor')`, [tenant])
}

async function seedResponseCopy(source: DatabasePool, tenant: string, other: string) {
  const session = newId('rs')
  const otherSession = newId('rs')
  await source.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
    VALUES ('move-other-form',$1,'move-other','other-source','Other form','published','{}','fixture-actor')`, [other])
  await source.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ('move-other-version',$1,'move-other-form',1,'{}','other-hash','{}',0,'fixture-actor')`, [other])
  await source.query(`INSERT INTO core.respondent_sessions
    (id,tenant_id,form_id,form_version_id,link_id,token_hash,now_anchor,locale,expires_at) VALUES
    ($2,$1,'move-form','move-version','lnk_public_move-form',repeat('c',64),now(),'en',now()+interval '1 day'),
    ($4,$3,'move-other-form','move-other-version','lnk_public_move-other-form',repeat('d',64),now(),'en',now()+interval '1 day')`,
  [tenant, session, other, otherSession])
  await source.query(`INSERT INTO core.respondent_drafts (session_id,tenant_id,values,encrypted_values,key_version,expires_at)
    VALUES ($2,$1,'{}',decode('005cff','hex'),1,now()+interval '1 day')`, [tenant, session])
  await source.query(`INSERT INTO core.respondent_verifications
    (tenant_id,session_id,channel,nonce,code_hash,recipient_ciphertext,key_version,issued_at,expires_at)
    VALUES ($1,$2,'email',repeat('v',43),repeat('e',64),decode(repeat('00ff',16),'hex'),1,now(),now()+interval '5 minutes')`,
  [tenant, session])
  await source.query(`INSERT INTO core.form_submission_counters (form_id,tenant_id,last_number)
    VALUES ('move-form',$1,102)`, [tenant])
  await source.query(`INSERT INTO core.submission_monthly_usage (tenant_id,period,accepted_count)
    VALUES ($1,'2026-12',107)`, [tenant])
  await source.query(`INSERT INTO core.submissions
    (id,tenant_id,form_id,form_version_id,number,link_id,session_id,"values",encrypted_values,key_version,meta,created_at)
    SELECT 'sub_' || lpad(item::text,26,'0'), $1, 'move-form','move-version',item,'lnk_public_move-form',$2,
      '{}',decode('00ff5c','hex'),1,'{"quote":"a,b","large":9007199254740993}', '2026-12-08 19:45:00.123456+00'
    FROM generate_series(1,102) AS item`, [tenant, session])
  await source.query(`INSERT INTO core.submission_events (id,tenant_id,submission_id,type,actor,data,created_at)
    VALUES ($2,$1,'sub_00000000000000000000000001','submission.created','{"kind":"system"}','{"field":null}',
      '2026-12-08 19:45:01.123456+00')`, [tenant, newId('evt')])
  await source.query(`INSERT INTO core.submission_insights (id,tenant_id,submission_id,kind,data,model,job_id)
    VALUES ('move-insight',$1,'sub_00000000000000000000000001','summary','{"note":"fixture"}','fixture-model','fixture-job')`, [tenant])
}

async function seedWorkflowCopy(source: DatabasePool, tenant: string, other: string) {
  await expect(source.query(`INSERT INTO core.workflows (id,tenant_id,form_id,name,status,current_version,draft)
    VALUES ('invalid-workflow',$1,'move-form','Invalid','published',1,'{}')`, [tenant])).rejects.toMatchObject({ code: '23503' })
  await source.query(`INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES
    ('move-workflow',$1,'move-form','Workflow','{"draft":true}'),('other-workflow',$2,'move-other-form','Other','{}')`, [tenant, other])
  await source.query(`INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by) VALUES
    ($1,'move-workflow',1,'{"revision":1}','fixture-actor'),($1,'move-workflow',2,'{"revision":2}','fixture-actor')`, [tenant])
  await source.query(`UPDATE core.workflows SET status = 'published', current_version = 2 WHERE tenant_id = $1 AND id = 'move-workflow'`, [tenant])
  await source.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
    VALUES ('move-run',$1,'move-workflow',2,'sub_00000000000000000000000001','fixture','waiting','{"cursor":null}')`, [tenant])
  await source.query(`INSERT INTO core.workflow_tasks
    (id,tenant_id,run_id,token_id,step_id,kind,assignee_type,assignee_id,status,spec,due_at)
    VALUES ('move-task',$1,'move-run','token','review','review','user','fixture-actor','open','{}','2026-12-08 19:45:00.123456+00')`, [tenant])
  await source.query(`INSERT INTO core.workflow_waits (id,tenant_id,run_id,token_id,event_type,subject_id)
    VALUES ('move-wait',$1,'move-run','token','response.updated','sub_00000000000000000000000001')`, [tenant])
  await source.query(`INSERT INTO core.workflow_run_inputs (ordinal,tenant_id,run_id,input_key,input,processed_at) OVERRIDING SYSTEM VALUE VALUES
    (9007199254740991,$1,'move-run','later-key','{"event":1}',now()),(9007199254740993,$1,'move-run','earlier-key','{"event":null}',NULL)`, [tenant])
  await source.query(`INSERT INTO core.workflow_webhook_requests (id,tenant_id,run_id,token_id,webhook_id,target_hash)
    VALUES ('move-webhook',$1,'move-run','hook-token','fixture-webhook',repeat('c',64))`, [tenant])
  await source.query(`INSERT INTO core.workflow_classification_requests (id,tenant_id,run_id,token_id,content_revision)
    VALUES ('move-classification',$1,'move-run','classification-token',1)`, [tenant])
  await source.query(`INSERT INTO core.submission_correction_requests
    (id,tenant_id,submission_id,note,token_digest,created_at,expires_at,workflow_task_id)
    VALUES ($2,$1,'sub_00000000000000000000000001','Review correction',repeat('f',64),now(),now()+interval '1 day','move-task')`,
  [tenant, newId('cor')])
}

async function seedEventCopy(source: DatabasePool, tenant: string, other: string) {
  const [session] = await source.query("SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND form_id = 'move-form'", [tenant])
  const occurredAt = '2026-12-08T19:45:00.123456Z'
  const deliveryStates = ['queued', 'retry_wait', 'dead', 'finished'] as const
  for (const [position, scope] of [tenant, tenant, tenant, tenant, tenant, other, null].entries()) {
    const id = newId('evt')
    const event = {
      id, tenantId: scope, occurredAt, type: 'submission.created', version: 1,
      actor: { type: 'respondent', id: session?.id },
      subject: { type: 'submission', id: 'sub_00000000000000000000000001' },
      data: { formId: 'move-form', versionId: 'move-version', number: 1, values: { field: null }, meta: {} },
      correlationId: 'fixture-event',
    }
    const status = deliveryStates[position - 1]
    await source.query(`INSERT INTO core.outbox (id,tenant_id,type,version,payload,occurred_at,dispatched_at)
      VALUES ($1,$2,'submission.created',1,$3::text::jsonb,$4,$5)`, [
      id, scope, JSON.stringify(event), occurredAt, status ? occurredAt : null,
    ])
    if (status) {
      await source.query(`INSERT INTO core.event_deliveries
        (id,tenant_id,consumer,event_id,generation,attempt,status,next_attempt_at,event)
        VALUES ($1,$2,'fixture.consumer',$3,2,$4,$5,$6,$7::text::jsonb)`, [
        newId('job'), scope, id, position + 1, status, status === 'retry_wait' ? '2026-12-08T19:48:00.654321Z' : null,
        status === 'finished' ? null : JSON.stringify(event),
      ])
    }
    if (status === 'finished' || scope !== tenant) {
      await source.query(`INSERT INTO core.event_consumptions (tenant_id,consumer,event_id,processed_at)
        VALUES ($1,'fixture.consumer',$2,$3)`, [scope, id, occurredAt])
    }
  }
}

async function seedWebhookCopy(source: DatabasePool, tenant: string, other: string) {
  const [webhook, otherWebhook] = [newId('whk'), newId('whk')]
  const root = 'dlv_0000000000000000000000000Z'
  const replay = 'dlv_00000000000000000000000001'
  await source.query(`INSERT INTO core.webhooks (id,tenant_id,name,url,events,status) VALUES
    ($2,$1,'Copy test','https://fixture.example.test/webhooks',ARRAY['submission.created'],'active'),
    ($4,$3,'Other organization','https://fixture.example.test/other',ARRAY['submission.created'],'paused')`,
  [tenant, webhook, other, otherWebhook])
  await source.query(`INSERT INTO core.webhook_deliveries
    (id,tenant_id,webhook_id,event_id,event_type,target_hash,payload,status,next_attempt_at,created_at)
    VALUES ($2,$1,$3,$4,'submission.created',repeat('a',64),'{}','succeeded',NULL,clock_timestamp()),
           ($6,$5,$7,$8,'submission.created',repeat('b',64),'{}','cancelled',NULL,clock_timestamp())`,
  [tenant, root, webhook, newId('evt'), other, newId('dlv'), otherWebhook, newId('evt')])
  await source.query(`INSERT INTO core.webhook_deliveries
    (id,tenant_id,webhook_id,event_id,event_type,target_hash,payload,replay_of,created_at)
    SELECT 'dlv_' || lpad(replay_number::text, 26, '0'), parent.tenant_id, parent.webhook_id,
      parent.event_id, parent.event_type, parent.target_hash, parent.payload, parent.id, parent.created_at
    FROM core.webhook_deliveries AS parent CROSS JOIN generate_series(1, 101) AS replay_number
    WHERE parent.tenant_id = $1 AND parent.id = $2`, [tenant, root])
  await source.query(`UPDATE core.webhook_deliveries SET status = 'failed', attempt_count = 1,
    prepared_payload = '{"fixture":true}', next_attempt_at = '2026-12-08T19:48:00.654321Z', enqueued_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2`, [tenant, replay])
  await source.query(`INSERT INTO core.webhook_delivery_attempts
    (tenant_id,delivery_id,attempt,outcome,status_code,elapsed_ms,started_at)
    VALUES ($1,$2,1,'succeeded',204,12,clock_timestamp()), ($1,$3,1,'http_error',503,75,clock_timestamp())`,
  [tenant, root, replay])
  return root
}

async function seedDatasetCopy(source: DatabasePool, tenant: string, other: string) {
  const [active, archived, unrelated] = [newId('ds'), newId('ds'), newId('ds')]
  await source.query(`INSERT INTO core.datasets (id,tenant_id,key,name,columns,row_key_column,active_version,row_count,revision,archived_at)
    VALUES ($2,$1,'locations','Locations',$6::text::jsonb,'label',2,102,7,NULL),
           ($3,$1,'archived','Historical locations',$6::text::jsonb,'label',0,0,2,'2026-12-01T10:00:00.123456Z'),
           ($5,$4,'locations','Other organization',$6::text::jsonb,'label',0,0,1,NULL)`,
  [tenant, active, archived, other, unrelated, JSON.stringify([{ key: 'label', label: 'Location', type: 'string' }])])
  await source.query(`INSERT INTO core.dataset_versions (tenant_id,dataset_id,version,row_count) VALUES ($1,$2,1,1),($1,$2,2,102)`, [tenant, active])
  await source.query(`INSERT INTO core.dataset_rows (tenant_id,dataset_id,version,row_key,data)
    VALUES ($1,$2,1,'legacy','{"label":"Legacy","precision":9007199254740993}')`, [tenant, active])
  await source.query(`INSERT INTO core.dataset_rows (tenant_id,dataset_id,version,row_key,data)
    SELECT $1,$2,2,'row-' || n,jsonb_build_object('label','İzmir ' || n,'optional',NULL)
    FROM generate_series(1,102) AS n`, [tenant, active])
  await source.query(`INSERT INTO core.dataset_search (tenant_id,dataset_id,version,column_key,row_key,search_text)
    SELECT tenant_id,dataset_id,version,'label',row_key,lower(data->>'label')
    FROM core.dataset_rows WHERE tenant_id = $1 AND dataset_id = $2`, [tenant, active])
  return active
}

async function seedScriptCopy(source: DatabasePool, tenant: string, other: string) {
  const [active, draft, archived, unrelated] = [newId('tsc'), newId('tsc'), newId('tsc'), newId('tsc')]
  const actor = newId('usr')
  const previous = 'export default function () { return "İzmir" }\r\n'
  await source.query(`INSERT INTO core.tenant_scripts (id,tenant_id,name,kind,status,created_by) VALUES
    ($2,$1,'region','function','draft',$6), ($3,$1,'draft_check','validator','draft',$6),
    ($4,$1,'old_check','condition','archived',$6), ($5,$7,'region','function','draft',$6)`,
  [tenant, active, draft, archived, unrelated, actor, other])
  await source.query(`INSERT INTO core.tenant_script_versions (tenant_id,script_id,version,source,source_hash,created_by)
    SELECT $1,id,version,code,encode(sha256(convert_to(code,'UTF8')),'hex'),$6 FROM (VALUES
      ($2::text,1,$5::text), ($2,2,'export default function () { return "Tallinn" }'),
      ($3,1,'export default function () { return true }'), ($4,1,'export default function () { return false }')
    ) AS versions(id,version,code)`, [tenant, active, draft, archived, previous, actor])
  await source.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenant, active])
  return { active, previous, lock: { 'tenant.region': { id: active, version: 1, sourceHash: createHash('sha256').update(previous).digest('hex') } } }
}

async function seedCollaborationCopy(source: DatabasePool, tenant: string, other: string) {
  const author = newId('usr')
  await source.query(`INSERT INTO core.comments (id,tenant_id,subject_type,subject_id,anchor,body,author_id,resolved_at) VALUES
    ('move-thread',$1,'form','move-form','{"page":1}','Review the form',$3,'2026-12-01T10:00:00.123456Z'),
    ('move-submission-note',$1,'submission','sub_00000000000000000000000001',NULL,'Reviewed',$3,NULL),
    ('other-note',$2,'form','move-other',NULL,'Other organization',$3,NULL)`, [tenant, other, author])
  await source.query(`INSERT INTO core.comments (id,tenant_id,subject_type,subject_id,parent_id,body,author_id)
    SELECT 'move-reply-' || n,$1,'form','move-form','move-thread','Reply ' || n,$2 FROM generate_series(1,101) AS n`, [tenant, author])
  await source.query(`INSERT INTO core.saved_views (id,tenant_id,form_id,owner_id,name,query,revision)
    VALUES ($2,$1,'move-form',NULL,'Shared view','{"filters":[]}',3),
           ($3,$1,'move-form',$4,'Personal view','{"columns":["number"]}',5)`, [tenant, newId('svw'), newId('svw'), author])
  await source.query(`INSERT INTO core.templates (id,tenant_id,name,category,locale,schema) VALUES
    ('move-tenant-template',$1,'Organization template','forms','tr','{"label":"İzmir"}'),
    ('other-template',$2,'Other organization','forms','en','{}'),
    ('source-system-template',NULL,'Source catalog','forms','en','{}')`, [tenant, other])
}

async function seedRetentionCopy(source: DatabasePool, tenant: string, other: string) {
  const [active, released, unstaged, actor] = [newId('lhd'), newId('lhd'), newId('lhd'), newId('usr')]
  await source.transaction(async tx => {
    await tx.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by) VALUES
      ('move-departed-form',$1,'move-root','departed-form','Historical form','draft','{}',$2),
      ('move-unstaged-form',$1,'move-root','unstaged-form','Unstaged form','draft','{}',$2)`, [tenant, actor])
    await tx.query(`INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,reason,created_by) VALUES
      ($2,$1,'form','move-form','Keep the current form',$5),
      ($3,$1,'form','move-departed-form','Keep the historical form',$5),
      ($4,$1,'form','move-unstaged-form','Keep the unstaged form',$5)`, [tenant, active, released, unstaged, actor])
    await tx.query('UPDATE core.legal_holds SET released_at = statement_timestamp(), released_by = $3 WHERE tenant_id = $1 AND id = $2',
      [tenant, released, actor])
    await tx.query("DELETE FROM core.access_links WHERE tenant_id = $1 AND form_id = 'move-departed-form'", [tenant])
    await tx.query("DELETE FROM core.forms WHERE tenant_id = $1 AND id = 'move-departed-form'", [tenant])
    await tx.query(`INSERT INTO core.submission_retention_runs (tenant_id,submission_id,form_id,publication_id,action,after_days,file_cursor,completed_at)
      VALUES ($1,'kept-for-anonymize','move-form','move-version','anonymize',9007199254740991,$3,NULL),
             ($1,'deleted-in-the-past','move-form','move-version','delete',30,NULL,clock_timestamp()),
             ($2,'other-record','other-form','other-version','delete',30,NULL,clock_timestamp())`, [tenant, other, newId('fil')])
  })
  return { unstaged, actor }
}

async function seedFileCopy(source: DatabasePool, tenant: string, other: string) {
  const [protectedFile, stagedUpload, media, otherFile] = [newId('fil'), newId('fil'), newId('fil'), newId('fil')]
  const upload = newId('upl')
  const [session] = await source.query(`SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND form_id = 'move-form'`, [tenant])
  const sessionId = typeof session?.id === 'string' ? session.id : expect.unreachable('Missing respondent session')
  await source.query(`INSERT INTO core.encryption_keys (tenant_id,version,wrapped_dek,kek_ref,created_at,retired_at) VALUES
    ($1,1,decode('cafe','hex'),'master:v1','2026-12-01T10:00:00Z','2026-12-02T10:00:00Z'),
    ($1,2,decode('babe','hex'),'master:v1','2026-12-02T10:00:00Z',NULL),
    ($2,1,decode('aaaa','hex'),'master:v1','2026-12-01T10:00:00Z',NULL)`, [tenant, other])
  await source.query(`INSERT INTO core.files
    (id,tenant_id,adapter,storage_key,name,mime,size,sha256,content_key_version,status,owner_type,owner_id,respondent_session_id,media_workspace_id)
    SELECT id,tenant_id,'storage-local','t/' || tenant_id || '/2026/12/' || id,name,'application/octet-stream',size,hash,key_version,
      status,owner_type,owner_id,session_id,workspace_id FROM (VALUES
      ($2::text,$1::text,'Private fixture',1024,repeat('b',64),1,'clean','submission','sub_00000000000000000000000001',NULL::text,NULL::text),
      ($3,$1,'Partial fixture',1024,NULL,NULL,'uploading','respondent_session',$6,$6,NULL),
      ($4,$1,'Form artwork',2048,repeat('c',64),NULL,'clean','form_media','move-root',NULL,'move-root'),
      ($7,$5,'Other fixture',512,repeat('d',64),1,'clean','theme','other-theme',NULL,NULL)
    ) AS fixture(id,tenant_id,name,size,hash,key_version,status,owner_type,owner_id,session_id,workspace_id)`,
  [tenant, protectedFile, stagedUpload, media, other, sessionId, otherFile])
  await source.query(`INSERT INTO core.uploads (id,tenant_id,file_id,length,offset_bytes,owner_session_id,metadata,expires_at)
    VALUES ($2,$1,$3,1024,321,$4,'{"filename":"İzmir fixture"}',clock_timestamp()+interval '1 day')`, [tenant, upload, stagedUpload, sessionId])
  await source.query(`INSERT INTO core.form_version_media (tenant_id,form_id,version_id,file_id)
    VALUES ($1,'move-form','move-version',$2)`, [tenant, media])
  return { protectedFile, upload }
}

async function seedArchiveCopy(source: DatabasePool, tenant: string, other: string) {
  const [activeDoc, revokedDoc, job] = [newId('doc'), newId('doc'), newId('doc')]
  const [activePdf, revokedPdf, workbook, privateZip, jobFile, bulkFile] = [
    newId('fil'), newId('fil'), newId('fil'), newId('fil'), newId('fil'), newId('fil'),
  ]
  const [template, bulk, exported, schedule] = [newId('dt'), newId('dbt'), newId('exp'), newId('esc')]
  const [privacyExport, privacyErase, otherPrivacy, actor] = [newId('gdr'), newId('gdr'), newId('gdr'), newId('usr')]
  const first = 'sub_00000000000000000000000001'
  const second = 'sub_00000000000000000000000002'
  await source.transaction(async tx => {
    await tx.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
      SELECT id,$1,'storage-local','t/' || $1 || '/2026/12/' || id,'Archive fixture',mime,100,repeat(hash,64),'clean',owner_type,owner_id
      FROM (VALUES ($2::text,'application/pdf','a','document',$3::text),($4,'application/pdf','b','document',$5),
        ($6,'text/csv','c','export',$7),($8,'application/zip','d','gdpr',$9)) AS fixture(id,mime,hash,owner_type,owner_id)`,
    [tenant, activePdf, activeDoc, revokedPdf, revokedDoc, workbook, exported, privateZip, privacyExport])
    await tx.query(`INSERT INTO core.document_templates (id,tenant_id,form_id,name,kind,current_version)
      VALUES ($2,$1,'move-form','Archive fixture','designed',2)`, [tenant, template])
    await tx.query(`INSERT INTO core.document_template_versions (tenant_id,template_id,version,definition)
      VALUES ($1,$2,1,'{"revision":1}'),($1,$2,2,'{"revision":2}')`, [tenant, template])
    await tx.query(`INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code)
      VALUES ($2,$1,$3,$4,2,$5,repeat('a',64),'0000000001'),($6,$1,$7,$4,1,$8,repeat('b',64),'0000000002')`,
    [tenant, activeDoc, first, template, activePdf, revokedDoc, second, revokedPdf])
    await tx.query('UPDATE core.submissions SET deleted_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenant, second])
    await tx.query("UPDATE core.files SET status = 'deleted', name = 'document', sha256 = NULL WHERE tenant_id = $1 AND id = $2", [tenant, revokedPdf])
    await tx.query('UPDATE core.documents SET revoked_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenant, revokedDoc])
    await tx.query(`INSERT INTO core.document_bulk_jobs (id,tenant_id,form_id,workspace_id,requested_by,requested_by_kind,requested_at,merge,total,file_id)
      VALUES ($2,$1,'move-form','move-root',$3,'user',clock_timestamp(),false,1,$4)`, [tenant, bulk, actor, bulkFile])
    await tx.query(`INSERT INTO core.document_render_jobs (id,tenant_id,submission_id,workspace_id,revision,template_id,template_version,file_id,requested_by,requested_by_kind,locale,requested_at,bulk_id,bulk_position)
      VALUES ($2,$1,$3,'move-root','1',$4,2,$5,$6,'user','en',clock_timestamp(),$7,1)`, [tenant, job, first, template, jobFile, actor, bulk])
    await tx.query(`INSERT INTO core.export_schedules (id,tenant_id,form_id,created_by,name,cron,time_zone,format,query,recipient_ids,next_at)
      VALUES ($2,$1,'move-form',$3,'Scheduled archive','0 8 * * 1','Europe/Tallinn','csv','{}',ARRAY[$3::text],clock_timestamp()+interval '1 day')`,
    [tenant, schedule, actor])
    await tx.query(`INSERT INTO core.exports (id,tenant_id,form_id,form_version_id,format,locale,query,latest_number,requested_by,requested_by_kind,status,file_id,row_count,completed_at)
      VALUES ($2,$1,'move-form','move-version','csv','en','{}',102,$3,'user','ready',$4,2,clock_timestamp())`, [tenant, exported, actor, workbook])
    await tx.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,status,result_file_id,requested_by,requested_by_kind,completed_at,erase_event_id)
      VALUES ($2,$1,'export',repeat('a',64),'completed',$3,$4,'user',clock_timestamp(),NULL),
        ($5,$1,'erase',repeat('b',64),'processing',NULL,$4,'user',NULL,$6),
        ($8,$7,'export',repeat('c',64),'recorded',NULL,$4,'user',NULL,NULL)`,
    [tenant, privacyExport, privateZip, actor, privacyErase, newId('evt'), other, otherPrivacy])
    await tx.query('INSERT INTO core.gdpr_erase_targets (tenant_id,request_id,submission_id,revision) VALUES ($1,$2,$3,1)', [tenant, privacyErase, first])
  })
  return { job, privacyErase, template, second, revokedPdf }
}

async function seedDigitizationCopy(source: DatabasePool, tenant: string, other: string) {
  const [images, pdf, providerJob, actor] = [newId('aij'), newId('aij'), newId('aij'), newId('usr')]
  const [first, second, original, overlay] = [newId('fil'), newId('fil'), newId('fil'), newId('fil')]
  await source.transaction(async tx => {
    await tx.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
      SELECT id,$1,'storage-local','t/' || $1 || '/2026/12/' || id,'Digitization fixture',mime,100,repeat(hash,64),'clean',owner_type,owner_id
      FROM (VALUES ($2::text,'image/png','a','ai','move-root'),($3,'image/jpeg','b','ai','move-root'),
        ($4,'application/pdf','c','ai','move-root'),($5,'application/pdf','d','template','move-form')) AS fixture(id,mime,hash,owner_type,owner_id)`,
    [tenant, first, second, original, overlay])
    await tx.query(`INSERT INTO core.ai_digitize_jobs (id,tenant_id,workspace_id,file_id,requested_by,requested_by_kind,locale,mode,created_at,source_kind,
      status,revision,processed_pages,total_pages,result,completed_at,applied_form_id,overlay_file_id)
      VALUES ($2,$1,'move-root',$3,$4,'user','en','single',clock_timestamp(),'images','queued',1,0,NULL,NULL,NULL,NULL,NULL),
        ($5,$1,'move-root',$6,$4,'user','en','wizard',clock_timestamp(),'pdf','ready',5,1,1,'{"draft":true}',clock_timestamp(),'move-form',$7)`,
    [tenant, images, first, actor, pdf, original, overlay])
    await tx.query(`INSERT INTO core.ai_digitize_image_pages (tenant_id,job_id,position,file_id)
      VALUES ($1,$2,1,$3),($1,$2,2,$4)`, [tenant, images, first, second])
    await tx.query(`INSERT INTO core.ai_jobs (id,tenant_id,feature,request_id,provider,model)
      VALUES ($2,$1,'digitize',$3,'ai-test/fixture','fixture'),($5,$4,'digitize','other-request','ai-test/fixture','fixture')`,
    [tenant, providerJob, pdf, other, newId('aij')])
    await tx.query(`INSERT INTO core.ai_usage (id,tenant_id,job_id,feature,provider,model,request_id,period,reserved_input_tokens,reserved_output_tokens)
      VALUES ($2,$1,$3,'digitize','ai-test/fixture','fixture',$4,'2026-12',75,25)`, [tenant, newId('aiu'), providerJob, pdf])
    await tx.query("INSERT INTO core.usage_counters (tenant_id,period,metric,value) VALUES ($1,'2026-12','ai_tokens',100)", [tenant])
  })
  return { images, pdf, first, second, providerJob }
}

async function seedRecipientCopy(source: DatabasePool, tenant: string, other: string) {
  const [owner, member, outsider] = [newId('usr'), newId('usr'), newId('usr')]
  const [thread, digest, digestItem] = [newId('ath'), newId('dg'), newId('evt')]
  await source.transaction(async tx => {
    await tx.query(`INSERT INTO core.users (id,email,name) VALUES
      ($1,'move-owner@example.test','Owner'),($2,'move-member@example.test','Member'),($3,'move-outsider@example.test','Outsider')`,
    [owner, member, outsider])
    await tx.query(`INSERT INTO core.ai_threads (id,tenant_id,user_id,subject_type,subject_id,feature,messages,revision) VALUES
      ($2,$1,$3,'form','move-form','builder.generate','[{"role":"assistant","content":"Saved draft"}]',4),
      ($5,$4,$6,'form','move-other-form','builder.generate','[]',1)`, [tenant, thread, owner, other, newId('ath'), outsider])
    await tx.query(`INSERT INTO core.notifications (id,tenant_id,user_id,kind,source_event_id,data,read_at) VALUES
      ($2,$1,$3,'task_assigned',$4,'{"taskId":"move-task"}',statement_timestamp()),
      ($5,$1,$6,'task_reminded',$7,'{"taskId":"move-task"}',NULL)`,
    [tenant, newId('ntf'), owner, newId('evt'), newId('ntf'), member, newId('evt')])
    await tx.query(`INSERT INTO core.workflow_email_digests (id,tenant_id,user_id,due_at)
      VALUES ($2,$1,$3,statement_timestamp()+interval '1 day')`, [tenant, digest, member])
    await tx.query(`INSERT INTO core.workflow_email_digest_items (source_event_id,tenant_id,digest_id,notice,subject_id)
      VALUES ($2,$1,$3,'task_assigned','move-task'),($4,$1,$3,'task_reminded','move-task')`, [tenant, digestItem, digest, newId('evt')])
  })
  return { owner, member, thread, digestItem }
}

async function exerciseRoutedFormReads(primary: DatabasePools, source: DatabasePool, target: DatabasePool, tenant: string, shared: string,
  targets: WrongformConfig['databaseTargets']) {
  const [actor, role, sharedRole, form, sharedForm] = [newId('usr'), newId('rol'), newId('rol'), newId('frm'), newId('frm')]
  const [workspace, sharedWorkspace] = [newId('ws'), newId('ws')]
  const insertForm = async (database: DatabasePool, tenantId: string, workspaceId: string, formId: string, title: string) => {
    await database.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($2,$1,$3)', [tenantId, workspaceId, title])
    await database.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($2,$1,$3,'routing-fixture',$4,'draft',$5::jsonb,$6)`, [tenantId, formId, workspaceId, title, emptySchema('en'), actor])
  }
  await source.query("INSERT INTO core.users (id,email,name) VALUES ($1,'routed-form-reader@example.test','Route reader')", [actor])
  await source.query(`INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES
    ($2,$1,'route-reader','Route reader',ARRAY['tenant:read','forms:read','forms:edit','forms:publish','forms:create','submissions:read','ai:use']),
    ($4,$3,'route-reader','Route reader',ARRAY['forms:read','forms:edit','submissions:read'])`, [tenant, role, shared, sharedRole])
  await source.query(`INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES
    ($2,$1,$3,$4,'active'),($6,$5,$3,$7,'active')`, [tenant, newId('mem'), actor, role, shared, newId('mem'), sharedRole])
  await insertForm(source, tenant, workspace, form, 'Routing fixture source')
  await insertForm(source, shared, sharedWorkspace, sharedForm, 'Routing fixture shared')
  await insertForm(target, tenant, workspace, form, 'Routing fixture dedicated')
  const [organization] = await source.query('SELECT slug FROM core.tenants WHERE id = $1', [tenant])
  const [sharedOrganization] = await source.query('SELECT slug FROM core.tenants WHERE id = $1', [shared])
  const publicPath = `/f/${String(organization?.slug)}/routing-fixture`
  const linkToken = randomBytes(32).toString('base64url')
  const legacyTokenPath = '/l/' + linkToken
  const legacyLink = newId('lnk')
  const tokenHash = createHash('sha256').update(linkToken).digest('hex')
  for (const pool of [source, target]) {
    await pool.query(`INSERT INTO core.access_links (id,tenant_id,form_id,kind,token_hash,max_submissions,created_by)
      VALUES ($2,$1,$3,'single_use',$4,1,$5)`, [tenant, legacyLink, form, tokenHash, actor])
  }
  const [firstVersion, secondVersion] = [newId('fv'), newId('fv')]
  const blank = emptySchema('en')
  const field = { id: newId('nd'), key: 'request', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 }, sensitive: true }
  const baseDraft = {
    ...blank, settings: { ...blank.settings, saveAndResume: { ...blank.settings.saveAndResume, enabled: true, emailLink: true } },
    nodes: { [field.id]: field }, pages: blank.pages.map(page => ({ ...page, children: [field.id] })),
  }
  const updatedDraft = { ...baseDraft, print: { ...baseDraft.print, showQr: true } }
  const operation = { kind: 'form.set', path: ['print', 'showQr'], value: true }
  const operationId = newId('op')
  await target.query(`UPDATE core.forms SET draft_rev = 1, draft_schema = $3::jsonb,
    status = 'published', current_version_id = $4 WHERE tenant_id = $1 AND id = $2`, [tenant, form, updatedDraft, secondVersion])
  await target.query(`INSERT INTO core.form_ops (form_id,rev,tenant_id,op_id,tx_id,source,kind,payload,inverse)
    VALUES ($2,1,$1,$3,$4,'user','form.set',$5::jsonb,$6::text::jsonb)`,
  [tenant, form, operationId, newId('tx'), operation, JSON.stringify([{ ...operation, value: false }])])
  await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
    VALUES ($3,$1,$2,1,$4::jsonb,repeat('a',64),'{}',0,$7), ($5,$1,$2,2,$6::jsonb,repeat('b',64),'{}',1,$7)`,
  [tenant, form, firstVersion, baseDraft, secondVersion, updatedDraft, actor])

  const kernel = await createWrongformKernel({ directory: process.cwd(), database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
  const fieldPlugin = 'route-fixture'
  const fieldCandidate = 'fixture-field-digest'
  await source.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
    VALUES ($1,'1.0.0','core','{}','installed',$2)`, [fieldPlugin, fieldCandidate])
  await source.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenant, fieldPlugin])
  const fieldDefinition = { name: 'text', kind: 'field', version: 1, exprType: 'string', propsSchema: v.strictObject({}), valueSchema: () => v.string() }
  kernel.registries.fields.registerForReload(fieldPlugin, fieldDefinition)
  const choiceDefinition = { ...fieldDefinition, name: 'choice', propsSchema: choicePropsSchema }
  kernel.registries.fields.registerForReload(fieldPlugin, choiceDefinition)
  const providerOption = { value: 'primary-provider', label: { en: 'Enabled provider' } }
  const provider = { name: 'locations', paramsSchema: v.strictObject({}), static: true, cacheTtlSeconds: 0,
    fetch: async () => [providerOption] }
  const validatorProvider = { name: 'check', paramsSchema: v.strictObject({}), timeoutMs: 200, cacheTtlSeconds: 0,
    run: async () => ({ valid: true, data: { checked: true } }) }
  kernel.registries.dataSources.registerForReload(fieldPlugin, provider)
  kernel.registries.remoteValidators.registerForReload(fieldPlugin, validatorProvider)
  const workflowPlugin = 'workflow-core-steps'
  const workflowCandidate = 'fixture-workflow-digest'
  await source.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
    VALUES ($1,'1.0.0','core','{}','installed',$2)`, [workflowPlugin, workflowCandidate])
  await source.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenant, workflowPlugin])
  const workflowStep = { name: 'fixture', category: 'automatic',
    label: { en: 'Fixture step' }, icon: 'check', defaultConfig: {}, configSchema: v.strictObject({}), outcomes: ['done'],
    enter: async () => ({ complete: { outcome: 'done' } }) }
  kernel.registries.workflowSteps.registerForReload(workflowPlugin, workflowStep)
  const submissionKernel = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) =>
    id === fieldPlugin && candidate === fieldCandidate || id === workflowPlugin && candidate === workflowCandidate }
  const reader = createTenantContentReader(primary, targets, postgresDriver)
  const missingTarget = createTenantContentReader(primary, {}, postgresDriver)
  const runtimeDirectory = await mkdtemp(join(tmpdir(), 'wrongform-routed-resume-'))
  try {
    await writeFile(join(runtimeDirectory, 'index.html'), '<html lang="en"><head><title>WrongForm</title><!-- wrongform:import-map --></head><body><div id="wf-root"></div></body></html>')
    const runtime = await loadRuntimeSpa(runtimeDirectory, { importMap: async () => ({ imports: {}, integrity: {} }) })
    const adminSpa = await loadAdminSpa(runtimeDirectory, { importMap: async () => ({ imports: {}, integrity: {} }), builtInPlugins: async () => [] })
    const deliveredLinks: URL[] = []
    let deliveryFails = false
    const delivery: NonNullable<Parameters<typeof createRespondentResumeRoutes>[0]['delivery']> = {
      ready: async () => true,
      notify: { async send(message) {
        deliveredLinks.push(new URL(v.object({ url: v.string() }).parse(message.data).url))
        if (deliveryFails) throw new Error('Synthetic send failure')
        return { providerId: 'dedicated-resume-fixture' }
      } },
    }
    const submissionMaster = randomBytes(32)
    const sessions = createIdentitySessions(primary, { masterKey: randomBytes(32) })
    const sessionCookie = async (tenantId: string) => {
      const session = await sessions.issue(actor, { mfaSatisfied: false })
      await sessions.switchTenant(session, tenantId)
      return sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
    }
    const [cookie, sharedCookie] = await Promise.all([sessionCookie(tenant), sessionCookie(shared)])
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected kernel authorization')
    const rateLimiter = createRateLimiter(primary, { secret: randomBytes(32) })
    const draftKeys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: randomBytes(32) }]))
    const storageRoot = join(runtimeDirectory, 'private')
    await mkdir(storageRoot, { mode: 0o700 })
    const storage = { name: 'local', driver: createLocalStorage(storageRoot) }
    const protectedFiles = createProtectedFileContent(draftKeys)
    const fileMaster = randomBytes(32)
    const fileOrigin = 'https://wrongform.example.test'
    const responseProtection = createProtectedResponseValues(draftKeys)
    const verificationMaster = randomBytes(32)
    const verificationSecret = new SecretKeyRing(1, [{ version: 1, key: verificationMaster }])
    const verificationCodes: string[] = []
    let verificationDeliveryFails = true
    const verificationDelivery = { email: {
      ready: async () => true,
      notify: { async send({ data }: { data: unknown }) {
        verificationCodes.push(v.object({ code: v.string().regex(/^[0-9]{6}$/u) }).parse(data).code)
        if (verificationDeliveryFails) throw new Error('Synthetic verification delivery failure')
        return { providerId: 'target-verification-fixture' }
      } },
    } }
    const invokeDecision: Parameters<typeof createWorkflowTaskDecisionRoute>[1] = async ({ response }) => {
      expect(response.values).not.toHaveProperty('request')
      return { complete: { outcome: 'approved' } }
    }
    let moveDuringBuilderChat = false
    const application = (contentReader: typeof reader, domainTenant?: string) => createHttpApp({
      version: '1.0.0', rateLimiter, readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      adminSpa: { ...adminSpa, async canRunTenantScripts(request) {
        return await createAdminDraftScriptPreview(kernel, contentReader).canRun(request) ||
          await createAdminSubmissionScriptEdit(kernel, contentReader).canRun(request)
      } },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }),
        ...(domainTenant && { customDomains: async (request: Request) => ({ request, customDomain: { origin: fileOrigin, tenantId: domainTenant } }) }) },
      routes: [...createBuilderAiRoutes(kernel, { async *chat() {
        if (moveDuringBuilderChat) await source.query("UPDATE core.tenants SET db_target = 'dedicated:moved' WHERE id = $1", [tenant])
        yield { type: 'text', delta: 'An answer for the assigned form.' }
        yield { type: 'done' }
      } }, contentReader), ...createWorkflowNotificationRoutes(kernel, contentReader), createWorkflowTrackingRoute(primary, submissionMaster, contentReader), createWorkflowTaskListRoute(kernel, contentReader), createSubmissionNotificationsRoute(kernel, contentReader), ...createResponseWorkflowRoutes(kernel, contentReader), ...createFormRoutes(kernel, contentReader), ...createDraftRoutes(kernel, contentReader),
        ...createTenantWorkspaceRoutes({ kernel, content: contentReader }),
        ...createTenantSettingsRoutes({ kernel, content: contentReader }),
        ...createBlockRoutes(kernel, contentReader),
        ...createFormCommentRoutes(kernel, contentReader),
        ...createTemplateRoutes(kernel, contentReader),
        ...createDatasetRoutes(kernel, contentReader), ...createDatasetRowRoutes(kernel, contentReader),
        createSubmissionAssigneesRoute(kernel, contentReader), createSubmissionNoteMentionsRoute(kernel, contentReader),
        createSubmissionNoteRoute(kernel, contentReader),
        ...createSavedViewRoutes(submissionKernel, contentReader),
        ...createFormMediaRoutes({ kernel, storage, masterKey: fileMaster, publicUrl: fileOrigin, content: contentReader }),
        ...createTenantScriptRoutes(kernel, contentReader),
        createSubmissionEditContextRoute(submissionKernel, responseProtection, contentReader),
        createSubmissionEditOptionsRoute(submissionKernel, responseProtection, contentReader),
        createSubmissionMetadataRoute(submissionKernel, primary, responseProtection, contentReader),
        createWorkflowTaskDecisionRoute(submissionKernel, invokeDecision, primary, responseProtection, contentReader),
        createWorkflowBatchApprovalRoute(submissionKernel, invokeDecision, contentReader),
        ...createBuilderCatalogRoutes(kernel, undefined, contentReader), createAdminDraftScriptPreview(kernel, contentReader).route,
        createAdminSubmissionScriptEdit(kernel, contentReader).route,
        ...createFormLinkRoutes(kernel, fileOrigin, undefined, contentReader),
        ...createWorkflowDefinitionRoutes(kernel, contentReader), createWorkflowCatalogueRoute(kernel, contentReader),
        createWorkflowMemberRoute(kernel, contentReader), createWorkflowSimulationRoute(submissionKernel, contentReader),
        ...createWorkflowDelegationRoutes(kernel, contentReader),
        ...createFormPublicationRoutes(kernel, undefined, contentReader),
        ...createRuntimeLinkRoutes({ database: primary, requests: kernel.requests, content: contentReader }),
        createRespondentStartRoute({ database: primary, kernel, content: contentReader }),
        ...createRespondentUploadRoutes({ database: primary, requests: kernel.requests, storage, completion: kernel, protection: protectedFiles,
          stagingCleanup: createUploadStagingCleanup({ withTenant: (tenantId, run) => primary.withTenant(tenantId,
            authority => contentReader.write(tenantId, authority, run)) }, storage), content: contentReader }),
        ...createFileAccessRoutes({ database: primary, kernel, storage, masterKey: fileMaster, publicUrl: fileOrigin, protection: protectedFiles,
          content: contentReader }),
        createRespondentMediaRoute({ database: primary, kernel, storage, masterKey: fileMaster, publicUrl: fileOrigin, content: contentReader }),
        createRespondentReadRoute({ database: primary, kernel, content: contentReader, draftKeys }),
        ...createRespondentEditRoutes(primary, submissionKernel, runtime, undefined, responseProtection, contentReader),
        createRespondentDraftRoute({ database: primary, requests: kernel.requests, content: contentReader, draftKeys }),
        ...createRuntimeResumeRoutes({ database: primary, requests: kernel.requests, runtime, content: contentReader }),
        ...createRespondentResumeRoutes({ database: primary, kernel, draftKeys, delivery, publicUrl: 'https://wrongform.example.test',
          content: contentReader }),
        createRespondentDatasetRoute({ database: primary, kernel: submissionKernel, content: contentReader }),
        createRespondentDataSourceRoute({ database: primary, kernel: submissionKernel, content: contentReader }),
        createRespondentRemoteValidatorRoute({ database: primary, kernel: submissionKernel, content: contentReader }),
        ...createRespondentVerificationRoutes({ database: primary, requests: kernel.requests, secretKeys: verificationSecret,
          masterKey: verificationMaster, contactKeys: draftKeys, delivery: verificationDelivery, content: contentReader }),
        createRespondentSubmitRoute({ database: primary, kernel: submissionKernel, masterKey: submissionMaster,
          publicUrl: new URL('https://wrongform.example.test'), protection: responseProtection, content: contentReader }),
        createSubmissionListRoute(submissionKernel, primary, contentReader),
        createSubmissionDetailRoute(submissionKernel, responseProtection, contentReader)],
    })
    const app = application(reader)
    const get = (path: string, session = cookie, server = app) => server.fetch(new Request('https://wrongform.example.test' + path, { headers: { cookie: session } }))
    const visit = (path: string, server = app) => server.fetch(new Request('https://wrongform.example.test' + path, {
      headers: { Accept: 'text/html' },
    }))
    const changeTitle = (path: string, title: string, etag: string, session = cookie, server = app) => {
      const csrf = session.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
      return server.fetch(new Request('https://wrongform.example.test' + path, {
        method: 'PATCH', headers: { cookie: session, 'x-wf-csrf': csrf, 'If-Match': etag, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      }))
    }
    const path = '/api/v1/forms/' + form
    const primaryRecord = await get(path)
    const sourceTag = primaryRecord.headers.get('etag') ?? expect.unreachable('Expected a source form revision')
    expect(await primaryRecord.json()).toMatchObject({ title: 'Routing fixture source' })
    expect(await (await get(path + '/draft')).json()).toMatchObject({ rev: 0 })
    expect(await (await get(path + '/versions')).json()).toEqual({ items: [], nextCursor: null })
    expect((await visit(publicPath)).status).toBe(410)
    expect((await visit(legacyTokenPath)).status).toBe(410)

    // Both databases are disposable. Live assignment is exercised here with an explicit fixture update.
    await source.query("UPDATE core.tenants SET db_target = 'dedicated:tenant-a' WHERE id = $1", [tenant])
    const staged = await get(path)
    expect(staged.status).toBe(503)
    expect(await staged.json()).toMatchObject({ code: 'db.tenant_target_unavailable' })
    expect((await get(path + '/draft')).status).toBe(503)
    expect((await visit(publicPath)).status).toBe(503)
    expect((await changeTitle(path, 'Unavailable target', sourceTag)).status).toBe(503)
    await target.query("UPDATE core.tenants SET status = 'active' WHERE id = $1", [tenant])
    expect(await (await get(path)).json()).toMatchObject({ title: 'Routing fixture dedicated' })
    const chatPath = path + '/ai/chat'
    const chatCsrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
    const createConversation = () => app.fetch(new Request('https://wrongform.example.test' + chatPath + '/threads', {
      method: 'POST', headers: { cookie, 'X-WF-CSRF': chatCsrf },
    }))
    const opened = await createConversation()
    expect(opened.status, await opened.clone().text()).toBe(200)
    const chatThread = v.object({ id: v.string() }).parse(await opened.json())
    expect(await (await createConversation()).json()).toMatchObject(chatThread)
    const transcripts = (database: DatabasePool) => database.query(`SELECT messages FROM core.ai_threads
      WHERE tenant_id = $1 AND user_id = $2 AND subject_id = $3 AND id = $4`, [tenant, actor, form, chatThread.id])
    expect(await transcripts(target)).toEqual([{ messages: [] }])
    expect(await transcripts(source)).toEqual([])
    expect(await target.query('SELECT id FROM core.users WHERE id = $1', [actor])).toEqual([])
    expect((await get(chatPath + '?thread=' + chatThread.id, sharedCookie)).status).toBe(403)
    const conversation = chatPath + '?thread=' + chatThread.id
    const chatReply = async (prompt: string) => {
      const current = await get(conversation)
      const etag = current.headers.get('etag') ?? expect.unreachable('Expected the conversation revision')
      return app.fetch(new Request('https://wrongform.example.test' + conversation, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': chatCsrf, 'If-Match': etag, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: prompt }),
      }))
    }
    const prompt = 'What does this form collect?'
    const transcript = [{ role: 'user', content: prompt }, { role: 'assistant', content: 'An answer for the assigned form.' }]
    expect(await (await chatReply(prompt)).text()).toContain('event: done')
    expect(await (await get(conversation)).json()).toEqual({ messages: transcript })
    moveDuringBuilderChat = true
    try {
      expect(await (await chatReply('Answer after a move.')).text()).toContain('conflict.stale')
    } finally {
      moveDuringBuilderChat = false
      await source.query("UPDATE core.tenants SET db_target = 'dedicated:tenant-a' WHERE id = $1", [tenant])
    }
    expect(await transcripts(target)).toEqual([{ messages: transcript }])
    expect(await transcripts(source)).toEqual([])
    await withDedicatedDatabaseTarget(primary, 'tenant-a', targets, postgresDriver, async (_installation, assigned) => {
      await expect(assigned.withTenant(tenant, tx => tx.query(`INSERT INTO core.ai_threads
        (id,tenant_id,user_id,subject_id,subject_type,feature) VALUES ($1,$2,$3,$4,'form','builder.chat')`,
      [newId('ath'), tenant, actor, form]))).rejects.toMatchObject({ code: '23503' })
    })

    const [retainedView, assignedView] = [newId('svw'), newId('svw')]
    for (const [pool, id, name] of [[source, retainedView, 'Retained view'], [target, assignedView, 'Assigned view']] as const) {
      await pool.query(`INSERT INTO core.saved_views (id,tenant_id,form_id,name,query)
        VALUES ($2,$1,$3,$4,'{}')`, [tenant, id, form, name])
    }
    const viewPath = path + '/views'
    const viewResponse = v.object({ id: v.string(), name: v.string(), revision: v.number() })
    const views = v.object({ items: v.array(viewResponse) })
    const csrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
    const changeView = (path: string, method: 'POST' | 'PATCH' | 'DELETE', headers: Record<string, string>, body?: object) => app.fetch(
      new Request('https://wrongform.example.test' + path, { method, headers: { cookie, 'X-WF-CSRF': csrf, ...headers,
        ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) }),
    )
    expect(views.parse(await (await get(viewPath)).json()).items.map(item => item.id)).toEqual([assignedView])
    expect((await get(viewPath + '/' + retainedView)).status).toBe(404)
    expect((await get(viewPath + '/' + assignedView, sharedCookie)).status).toBe(404)
    const createView = (visibility: 'shared' | 'personal') => changeView(viewPath, 'POST', { 'Idempotency-Key': 'assigned-view' },
      { name: 'New view', visibility, query: { filter: { field: 'number', op: 'eq', value: 1 } } })
    expect((await createView('shared')).status).toBe(403)
    const createdView = await createView('personal')
    expect(createdView.status, await createdView.clone().text()).toBe(201)
    const personalView = viewResponse.parse(await createdView.json())
    expect(viewResponse.parse(await (await createView('personal')).json())).toEqual(personalView)
    const editViewPath = viewPath + '/' + personalView.id
    const previousView = { 'If-Match': createdView.headers.get('etag') ?? '' }
    const updatedView = await changeView(editViewPath, 'PATCH', previousView, { name: 'Reviewed view' })
    expect(viewResponse.parse(await updatedView.json())).toMatchObject({ name: 'Reviewed view', revision: 2 })
    expect((await changeView(editViewPath, 'DELETE', previousView)).status).toBe(409)
    expect((await get(`${path}/submissions?view=${personalView.id}`)).status).toBe(200)
    const latestView = { 'If-Match': updatedView.headers.get('etag') ?? '' }
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await changeView(editViewPath, 'DELETE', latestView)).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await changeView(editViewPath, 'DELETE', latestView)).status).toBe(204)
    expect((await get(editViewPath)).status).toBe(404)
    const removed = await target.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'saved_view.deleted'", [tenant])
    expect(removed).toHaveLength(1)
    expect(await source.query(`SELECT source_event_id AS id FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2
      AND action = 'saved_view.deleted'`, [tenant, personalView.id])).toEqual(removed)
    expect(await source.query('SELECT id FROM core.saved_views WHERE tenant_id = $1 AND form_id = $2', [tenant, form])).toEqual([{ id: retainedView }])
    const assignedTemplate = newId('tpl')
    const templateSchema = emptySchema('en')
    await primary.withPlatform('tenancy', seedSystemTemplates)
    for (const [pool, title] of [[source, 'Retained template'], [target, 'Assigned template']] as const) {
      await pool.query(`INSERT INTO core.templates (id,tenant_id,name,category,locale,schema)
        VALUES ($2,$1,$3,'operations','en',$4::text::jsonb)`, [tenant, assignedTemplate, title, JSON.stringify(templateSchema)])
    }
    const templatePath = '/api/v1/templates'
    const gallery = templatePath + '?locale=tr&workspaceId=' + workspace
    const firstTemplatePage = await get(gallery + '&limit=2')
    expect(firstTemplatePage.status).toBe(200)
    const templatePage = v.object({ items: v.array(v.object({ id: v.string(), name: v.string(), source: v.string(), locale: v.string() })),
      nextCursor: v.string().nullable() })
    const firstTemplates = templatePage.parse(await firstTemplatePage.json())
    expect(firstTemplates.items.map(row => row.id)).toEqual(['move-tenant-template', assignedTemplate])
    expect(firstTemplates.items.at(-1)).toMatchObject({ id: assignedTemplate, name: 'Assigned template', source: 'tenant', locale: 'en' })
    const nextTemplatePage = await get(gallery + '&cursor=' + encodeURIComponent(firstTemplates.nextCursor ?? expect.unreachable('Expected a template cursor')))
    expect(nextTemplatePage.status).toBe(200)
    const nextTemplates = templatePage.parse(await nextTemplatePage.json())
    expect(nextTemplates.items).toHaveLength(10)
    expect(nextTemplates.items.every(row => row.source === 'system' && row.locale === 'tr')).toBe(true)
    const assignedDetail = templatePath + '/' + assignedTemplate
    expect(await (await get(assignedDetail)).json()).toMatchObject({ name: 'Assigned template', schema: templateSchema })
    const systemGalleryTemplate = 'tpl_system_expense-report_en'
    expect(await (await get(templatePath + '/' + systemGalleryTemplate)).json()).toMatchObject({ id: systemGalleryTemplate, source: 'system', locale: 'en' })
    expect((await get(assignedDetail, sharedCookie)).status).toBe(404)
    expect((await get(assignedDetail, cookie, application(missingTarget))).status).toBe(503)
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await get(gallery)).status).toBe(404)
    expect((await get('/api/v1/forms?workspaceId=' + workspace)).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    const publishedLink = await visit(publicPath)
    expect(publishedLink.status).toBe(200)
    expect(await publishedLink.text()).toContain('<title>Routing fixture dedicated</title>')
    expect((await visit(legacyTokenPath)).status).toBe(200)
    expect((await visit(publicPath, application(missingTarget))).status).toBe(503)
    await target.query("UPDATE core.access_links SET token_hash = repeat('e',64) WHERE tenant_id = $1 AND id = $2", [tenant, legacyLink])
    expect((await visit(legacyTokenPath)).status).toBe(404)
    await target.query("UPDATE core.forms SET slug = 'target-only-link' WHERE tenant_id = $1 AND id = $2", [tenant, form])
    const targetPath = `/f/${String(organization?.slug)}/target-only-link`
    expect((await visit(publicPath)).status).toBe(404)
    expect((await visit(targetPath)).status).toBe(200)
    const publicSessions = 'https://wrongform.example.test/api/public/v1/sessions'
    const started = await app.fetch(new Request(publicSessions, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WF-Form-Version': secondVersion },
      body: JSON.stringify({ link: { tenantSlug: organization?.slug, slug: 'target-only-link' } }),
    }))
    expect(started.status).toBe(201)
    const { sessionToken, bootstrap } = await started.json() as { sessionToken: string; bootstrap: { session: { id: string }; form: { versionId: string } } }
    expect(bootstrap.form.versionId).toBe(secondVersion)
    const sessionId = bootstrap.session.id
    const reopen = (id: string, token: string) => app.fetch(new Request(publicSessions + '/' + id, { headers: { Authorization: 'Bearer ' + token } }))
    expect(await (await reopen(sessionId, sessionToken)).json()).toMatchObject({ session: { id: sessionId }, form: { versionId: secondVersion } })
    const pageId = updatedDraft.pages[0]?.id ?? expect.unreachable('Expected the published page')
    const save = () => app.fetch(new Request(publicSessions + '/' + sessionId + '/draft', {
      method: 'PUT', headers: { Authorization: 'Bearer ' + sessionToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: { request: 'Synthetic protected draft content' }, pageId }),
    }))
    await source.query('UPDATE core.encryption_keys SET retired_at = now() WHERE tenant_id = $1 AND retired_at IS NULL', [tenant])
    expect(await (await save()).json()).toMatchObject({ code: 'encryption.key_unavailable' })
    expect(await target.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenant, sessionId])).toEqual([])
    const keyVersion = await primary.withTenant(tenant, async sql => {
      const { key, version } = await draftKeys.current(sql, tenant)
      key.fill(0)
      return version
    })
    expect((await save()).status).toBe(204)
    expect(await (await reopen(sessionId, sessionToken)).json()).toMatchObject({ draft: { values: { request: 'Synthetic protected draft content' }, pageId } })
    expect(await target.query(`SELECT values, encrypted_values, key_version FROM core.respondent_drafts
      WHERE tenant_id = $1 AND session_id = $2`, [tenant, sessionId]))
      .toEqual([{ values: {}, encrypted_values: expect.any(Uint8Array), key_version: keyVersion }])
    expect(await target.query('SELECT tenant_id FROM core.encryption_keys WHERE tenant_id = $1', [tenant])).toEqual([])
    expect(await source.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenant, sessionId])).toEqual([])
    expect((await reopen(sessionId, sessionId + '.' + randomBytes(32).toString('base64url'))).status).toBe(401)
    expect(await source.query('SELECT tenant_id, session_id FROM core.respondent_session_locations WHERE tenant_id = $1 AND session_id = $2', [tenant, sessionId]))
      .toEqual([{ tenant_id: tenant, session_id: sessionId }])
    expect(await source.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenant, sessionId])).toEqual([])
    expect(await target.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenant, sessionId])).toEqual([{ id: sessionId }])
    expect(await primary.withTenant(shared, sql => sql.query('SELECT session_id FROM core.respondent_session_locations WHERE session_id = $1', [sessionId])))
      .toEqual([])
    const sendResume = (id: string, token: string) => app.fetch(new Request(publicSessions + '/' + id + '/resume-link', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'resume-fixture@example.test' }),
    }))
    const redeem = (url: URL) => app.fetch(new Request(publicSessions + '/resume', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: url.hash.slice(1) || url.pathname.slice(3) }),
    }))
    const resumeSent = await sendResume(sessionId, sessionToken)
    expect(await resumeSent.json().catch(() => undefined) ?? resumeSent.status).toBe(204)
    const resumeUrl = deliveredLinks[0] ?? expect.unreachable('Expected the dedicated resume email')
    expect(resumeUrl.pathname).toBe('/r/review')
    const resumeProof = resumeUrl.hash.slice(1)
    const prepareResume = (origin = resumeUrl.origin) => app.fetch(new Request(new URL('/r/continue', resumeUrl), {
      method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ proof: resumeProof }),
    }))
    const resumePreview = await visit(resumeUrl.pathname)
    expect(resumePreview.status).toBe(200)
    expect(await resumePreview.text()).not.toContain(secondVersion)
    expect((await prepareResume('https://unrelated.example.test')).status).toBe(404)
    const preparedResume = await prepareResume()
    expect(preparedResume.status).toBe(200)
    expect(await preparedResume.text()).toContain(secondVersion)
    expect((await reopen(sessionId, sessionToken)).status).toBe(200)
    const recoveryLocator = resumeProof.split('.')[0] ?? expect.unreachable('Expected a recovery locator')
    await target.query(`UPDATE core.respondent_sessions SET resume_expires_at = clock_timestamp() - interval '1 second'
      WHERE tenant_id = $1 AND id = $2`, [tenant, sessionId])
    expect((await redeem(resumeUrl)).status).toBe(401)
    const recoveryPage = await prepareResume()
    expect(recoveryPage.status).toBe(200)
    const recoveryHtml = await recoveryPage.text()
    expect(recoveryHtml).toContain('wrongform-resume-recovery')
    expect(recoveryHtml).toContain(recoveryLocator)
    expect(recoveryHtml).not.toContain(resumeProof)
    expect(deliveredLinks).toHaveLength(1)
    const refresh = await app.fetch(new Request(publicSessions + '/resume/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locator: recoveryLocator }),
    }))
    expect(refresh.status).toBe(204)
    const renewedResume = deliveredLinks[1] ?? expect.unreachable('Expected the refreshed email')
    const redemptions = await Promise.all([redeem(renewedResume), redeem(renewedResume)])
    expect(redemptions.map(result => result.status).sort()).toEqual([200, 401])
    const redemption = redemptions.find(result => result.ok) ?? expect.unreachable('Expected exactly one resume exchange')
    const continued = await redemption.json() as { sessionToken: string; bootstrap: unknown }
    expect(continued.bootstrap).toMatchObject({ form: { versionId: secondVersion },
      draft: { values: { request: 'Synthetic protected draft content' }, pageId } })
    expect((await reopen(sessionId, sessionToken)).status).toBe(401)
    expect((await reopen(sessionId, continued.sessionToken)).status).toBe(200)
    expect((await visit(resumeUrl.pathname)).status).toBe(200)
    deliveryFails = true
    expect((await sendResume(sessionId, continued.sessionToken)).status).toBe(503)
    const failedResume = deliveredLinks[2] ?? expect.unreachable('Expected the failed dedicated email')
    expect((await redeem(failedResume)).status).toBe(401)
    expect(await target.query('SELECT resume_token_hash FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenant, sessionId]))
      .toEqual([{ resume_token_hash: null }])
    await target.query("UPDATE core.respondent_sessions SET started_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE tenant_id = $1 AND id = $2",
      [tenant, sessionId])
    expect((await reopen(sessionId, continued.sessionToken)).status).toBe(401)

    // A migrated session has an original row on the primary and a current expiry on the target.
    await source.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$4::jsonb,repeat('a',64),'{}',0,$5)`, [tenant, form, firstVersion, baseDraft, actor])
    const legacySession = newId('rs')
    const legacyCredential = legacySession + '.' + randomBytes(32).toString('base64url')
    const legacyResume = new URL('/r/' + randomBytes(32).toString('base64url'), 'https://wrongform.example.test')
    const legacyResumeHash = createHash('sha256').update(legacyResume.pathname.slice(3)).digest('hex')
    for (const [pool, live] of [[source, false], [target, true]] as const) {
      await pool.query(`INSERT INTO core.respondent_sessions (id,tenant_id,form_id,form_version_id,link_id,token_hash,locale,now_anchor,expires_at,started_at)
        VALUES ($2,$1,$3,$4,$5,$6,'en',now() - interval '2 hours',
          CASE WHEN $7 THEN now() + interval '1 hour' ELSE now() - interval '1 hour' END, now() - interval '2 hours')`,
      [tenant, legacySession, form, firstVersion, 'lnk_public_' + form, createHash('sha256').update(legacyCredential).digest('hex'), live])
    }
    expect(await (await reopen(legacySession, legacyCredential)).json()).toMatchObject({ form: { versionId: firstVersion } })
    for (const pool of [source, target]) {
      await pool.query('UPDATE core.respondent_sessions SET resume_token_hash = $3 WHERE tenant_id = $1 AND id = $2', [tenant, legacySession, legacyResumeHash])
    }
    const legacyDraft = { values: {}, pageId }
    expect((await app.fetch(new Request(publicSessions + '/' + legacySession + '/draft', {
      method: 'PUT', headers: { Authorization: 'Bearer ' + legacyCredential, 'Content-Type': 'application/json' },
      body: JSON.stringify(legacyDraft),
    }))).status).toBe(204)
    expect((await visit(legacyResume.pathname)).status).toBe(404)
    expect((await redeem(legacyResume)).status).toBe(401)
    expect((await reopen(legacySession, legacyCredential)).status).toBe(200)
    expect(await source.query('SELECT resume_token_hash FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenant, legacySession]))
      .toEqual([{ resume_token_hash: legacyResumeHash }])

    const [submissionForm, submissionVersion, validator] = [newId('frm'), newId('fv'), newId('tsc')]
    const submissionSchema = { ...baseDraft, submit: { ...baseDraft.submit, editWindowHours: 24 },
      settings: { ...baseDraft.settings, antiAbuse: { ...blank.settings.antiAbuse, honeypot: false } },
      nodes: { [field.id]: { ...field, type: fieldPlugin + '/text', validations: [{ id: 'tenant/eligibility', params: { prefix: 'Allowed ' } }] } } }
    const submissionPage = submissionSchema.pages[0]?.id ?? expect.unreachable('Expected the submission page')
    const validatorSource = 'export default ({ value, params }) => value.startsWith(params.prefix)'
    const sourceHash = createHash('sha256').update(validatorSource).digest('hex')
    const newerSource = 'export default () => false'
    const newerHash = createHash('sha256').update(newerSource).digest('hex')
    await target.query(`INSERT INTO core.tenant_scripts (id,tenant_id,kind,name,created_by)
      VALUES ($2,$1,'validator','eligibility',$3)`, [tenant, validator, actor])
    await target.query(`INSERT INTO core.tenant_script_versions (tenant_id,script_id,version,source,source_hash,created_by)
      VALUES ($1,$2,1,$3,$4,$7),($1,$2,2,$5,$6,$7)`, [tenant, validator, validatorSource, sourceHash, newerSource, newerHash, actor])
    await target.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenant, validator])
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by,current_version_id)
      VALUES ($2,$1,$3,'target-only-submission','Dedicated submission','published',$4::jsonb,$5,$6)`,
    [tenant, submissionForm, workspace, submissionSchema, actor, submissionVersion])
    await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by,script_lock)
      VALUES ($3,$1,$2,1,$4::jsonb,repeat('c',64),$6::jsonb,0,$5,$7::jsonb)`,
    [tenant, submissionForm, submissionVersion, submissionSchema, actor, { [fieldPlugin]: '1.0.0' },
      { 'tenant/eligibility': { id: validator, version: 1, sourceHash } }])
    const trackingWorkflow = newId('wfl')
    await target.query(`INSERT INTO core.workflows (id,tenant_id,form_id,name,draft)
      VALUES ($2,$1,$3,'Routing fixture workflow','{}')`, [tenant, trackingWorkflow, submissionForm])
    await target.query(`INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by)
      VALUES ($1,$2,1,'{"settings":{"tracking":{"enabled":true,"showSteps":"none"}}}',$3)`, [tenant, trackingWorkflow, actor])
    await target.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenant, trackingWorkflow])
    const submissionStart = await app.fetch(new Request(publicSessions, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WF-Form-Version': submissionVersion },
      body: JSON.stringify({ link: { tenantSlug: organization?.slug, slug: 'target-only-submission' } }),
    }))
    expect(submissionStart.status).toBe(201)
    const submitted = await submissionStart.json() as { sessionToken: string; bootstrap: { session: { id: string } } }
    const submitSession = submitted.bootstrap.session.id
    const submissionSessionUrl = publicSessions + '/' + submitSession
    const submissionHeaders = { Authorization: 'Bearer ' + submitted.sessionToken, 'Content-Type': 'application/json' }
    expect((await app.fetch(new Request(submissionSessionUrl + '/draft', {
      method: 'PUT', headers: submissionHeaders, body: JSON.stringify({ values: {}, pageId: submissionPage }),
    }))).status).toBe(204)
    expect(await target.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenant, submitSession]))
      .toEqual([{ session_id: submitSession }])
    const submit = (answer = 'Allowed synthetic response', server = app, key = 'dedicated-response-replay') => server.fetch(new Request(submissionSessionUrl + '/submit', {
      method: 'POST', headers: { ...submissionHeaders, 'Idempotency-Key': key },
      body: JSON.stringify({ values: { request: answer }, visitedPages: [submissionPage], clientDurationMs: 1 }),
    }))
    const rejected = await submit('Synthetic response rejected by the pinned validator')
    expect(rejected.status).toBe(422)
    expect(await rejected.json()).toMatchObject({ issues: [{ code: 'tenant.validator_invalid', path: ['request'] }] })
    expect(await target.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenant, submitSession]))
      .toEqual([{ session_id: submitSession }])
    const usagePath = '/api/v1/tenant/usage'
    const organizationUsage = v.object({ planId: v.string(), usage: v.object({ forms: v.number(), submissionsPerMonth: v.number() }) })
    const beforeUsage = organizationUsage.parse(await (await get(usagePath)).json())
    const usageQuery = "SELECT accepted_count::int AS count FROM core.submission_monthly_usage WHERE tenant_id = $1 AND period = to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM')"
    const sourceUsage = await source.query(usageQuery, [tenant])
    const [previousPlan] = await source.query('SELECT limits::text AS limits FROM core.plans WHERE id = $1', [beforeUsage.planId])
    const previousLimits = v.string().parse(previousPlan?.limits)
    const restorePlan = async () => {
      expect(await source.query('UPDATE core.plans SET limits = $2::text::jsonb WHERE id = $1 RETURNING limits::text AS limits',
        [beforeUsage.planId, previousLimits])).toEqual([{ limits: previousLimits }])
    }
    const limit = beforeUsage.usage.submissionsPerMonth + 1
    await source.query("UPDATE core.plans SET limits = limits || jsonb_build_object('submissionsPerMonth', $2::bigint) WHERE id = $1", [beforeUsage.planId, limit])
    const posted = await submit()
    const receipt = await posted.json() as { submissionId: string; number: number; trackingToken: string; editToken: string }
    expect({ status: posted.status, receipt }).toMatchObject({ status: 200, receipt: { submissionId: expect.any(String), number: 1 } })
    expect(await (await submit()).json()).toEqual(receipt)
    const overLimit = await submit(undefined, app, 'dedicated-new-response')
    expect(overLimit.status).toBe(402)
    expect(await overLimit.json()).toMatchObject({ code: 'quota.submissions' })
    expect(await (await get(usagePath)).json()).toMatchObject({ usage: { submissionsPerMonth: limit }, limits: { submissionsPerMonth: limit } })
    expect(await target.query(usageQuery, [tenant])).toEqual([{ count: limit }])
    expect(await source.query(usageQuery, [tenant])).toEqual(sourceUsage)
    await restorePlan()
    expect(receipt.trackingToken).toMatch(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/u)
    const withProof = (path: string, credential: string, server = app) => server.fetch(new Request(fileOrigin + path, {
      headers: { Authorization: 'Bearer ' + credential },
    }))
    const track = (server = app, credential = receipt.trackingToken) => withProof('/api/public/v1/response-status', credential, server)
    expect((await track()).status).toBe(200)
    expect(await (await track()).json()).toMatchObject({ number: 1, status: { en: 'New' } })
    expect((await track(application(missingTarget))).status).toBe(503)
    expect((await track(application(reader, shared))).status).toBe(404)
    const trackingLocator = receipt.trackingToken.slice(0, 43)
    const trackingHash = createHash('sha256').update(trackingLocator).digest('hex')
    const trackingRoute = createHash('sha256').update('wrongform.response.tracking-route.v1:' + trackingLocator).digest('hex')
    expect(await source.query('SELECT route_digest FROM core.response_tracking_locations WHERE tenant_id = $1', [tenant]))
      .toEqual([{ route_digest: trackingRoute }])
    expect(await target.query('SELECT route_digest FROM core.response_tracking_locations WHERE tenant_id = $1', [tenant])).toEqual([])
    await source.query('DELETE FROM core.response_tracking_locations WHERE tenant_id = $1 AND route_digest = $2', [tenant, trackingRoute])
    expect((await track()).status).toBe(404)
    expect(await (await submit()).json()).toEqual(receipt)
    expect((await track()).status).toBe(200)
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await track()).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    await target.query("UPDATE core.submissions SET status = 'closed' WHERE tenant_id = $1 AND id = $2", [tenant, receipt.submissionId])
    expect(await (await track()).json()).toMatchObject({ number: 1, status: { en: 'Closed' } })
    await target.query('UPDATE core.submissions SET anonymized_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, receipt.submissionId])
    expect((await track()).status).toBe(404)
    await target.query("UPDATE core.submissions SET status = 'new', anonymized_at = NULL WHERE tenant_id = $1 AND id = $2", [tenant, receipt.submissionId])
    const legacyTrackingToken = randomBytes(32).toString('base64url')
    const legacyTrackingHash = createHash('sha256').update(legacyTrackingToken).digest('hex')
    await source.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, link_id, session_id, values, meta, tracking_token_hash)
      VALUES ($2,$1,$3,$4,1,$5,$6,'{}','{}',$7)`, [tenant, receipt.submissionId, form, firstVersion, 'lnk_public_' + form, legacySession, legacyTrackingHash])
    expect((await track(app, legacyTrackingToken)).status).toBe(404)
    await target.query('UPDATE core.submissions SET tracking_token_hash = $3 WHERE tenant_id = $1 AND id = $2', [tenant, receipt.submissionId, legacyTrackingHash])
    expect((await track()).status).toBe(404)
    expect(await (await track(app, legacyTrackingToken)).json()).toMatchObject({ number: 1, status: { en: 'New' } })
    await target.query('UPDATE core.submissions SET tracking_token_hash = $3 WHERE tenant_id = $1 AND id = $2', [tenant, receipt.submissionId, trackingHash])
    expect((await submit('Allowed different response')).status).toBe(409)
    expect((await submit(undefined, application(missingTarget))).status).toBe(503)
    const findSubmissions = (pool: DatabasePool) => pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1 AND session_id = $2',
      [tenant, submitSession])
    expect(await findSubmissions(source)).toEqual([])
    expect(await findSubmissions(target)).toEqual([{ id: receipt.submissionId }])
    const events = (pool: DatabasePool) => pool.query(`SELECT type, payload #> '{data,values}' AS values FROM core.outbox
      WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2`, [tenant, receipt.submissionId])
    expect(await events(source)).toEqual([])
    expect(await events(target)).toEqual([{ type: 'submission.created', values: { request: '[encrypted]' } }])
    expect(await target.query('SELECT values, encrypted_values, key_version FROM core.submissions WHERE tenant_id = $1 AND id = $2',
      [tenant, receipt.submissionId])).toEqual([{ values: {}, encrypted_values: expect.any(Uint8Array), key_version: keyVersion }])
    expect(await target.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenant, submitSession]))
      .toEqual([])

    const inboxPath = '/api/v1/forms/' + submissionForm + '/submissions'
    const inbox = await get(inboxPath)
    const inboxItems: unknown = await inbox.json()
    expect({ status: inbox.status, payload: inboxItems }).toMatchObject({
      status: 200, payload: { form: { id: submissionForm, title: 'Dedicated submission' }, items: [{ id: receipt.submissionId, number: 1 }] },
    })
    const detailPath = '/api/v1/submissions/' + receipt.submissionId
    const masked = await get(detailPath)
    expect(masked.status).toBe(200)
    expect(await masked.json()).toMatchObject({ id: receipt.submissionId, values: { request: '••••' }, sensitiveValuesHidden: true,
      publication: { id: submissionVersion }, files: [], events: [{ type: 'created' }] })
    expect((await get(inboxPath, sharedCookie)).status).toBe(404)
    expect((await get(detailPath, sharedCookie)).status).toBe(404)
    expect((await get(detailPath, cookie, application(missingTarget))).status).toBe(503)
    const reads = (pool: DatabasePool) => pool.query(`SELECT action FROM core.audit_log
      WHERE tenant_id = $1 AND subject_id = $2 AND action = 'submission.sensitive_read'`, [tenant, receipt.submissionId])
    expect(await reads(source)).toEqual([])
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read_sensitive') WHERE tenant_id = $1 AND id = $2",
      [tenant, role])
    const protectedDetail = await get(detailPath)
    expect(protectedDetail.status).toBe(200)
    expect(await protectedDetail.json()).toMatchObject({ values: { request: 'Allowed synthetic response' }, sensitiveValuesHidden: false })
    expect(await reads(source)).toEqual([{ action: 'submission.sensitive_read' }])
    expect(await reads(target)).toEqual([])

    expect(receipt.editToken).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    const editPath = '/api/public/v1/response-edit'
    const openEdit = (server = app, credential = receipt.editToken) => withProof(editPath, credential, server)
    const editContext = await openEdit()
    expect(editContext.status).toBe(200)
    expect(await editContext.json()).toMatchObject({ form: { versionId: submissionVersion }, values: { request: 'Allowed synthetic response' } })
    const editRevision = editContext.headers.get('etag') ?? expect.unreachable('Expected an edit revision')
    expect((await openEdit(application(missingTarget))).status).toBe(503)
    expect((await openEdit(application(reader, shared))).status).toBe(401)
    const editDigest = createHash('sha256').update('wrongform.response.edit-route.v1:' + receipt.editToken).digest('hex')
    expect(await source.query('SELECT route_digest FROM core.response_edit_locations WHERE tenant_id = $1', [tenant]))
      .toEqual([{ route_digest: editDigest }])
    expect(await target.query('SELECT route_digest FROM core.response_edit_locations WHERE tenant_id = $1', [tenant])).toEqual([])
    await source.query('DELETE FROM core.response_edit_locations WHERE tenant_id = $1 AND route_digest = $2', [tenant, editDigest])
    expect((await openEdit()).status).toBe(401)
    expect(await (await submit()).json()).toEqual(receipt)
    const page = await app.fetch(new Request(fileOrigin + '/e/editor', {
      method: 'POST', headers: { Origin: fileOrigin }, body: new URLSearchParams({ proof: receipt.editToken }),
    }))
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain("'wasm-unsafe-eval'")
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await openEdit()).status).toBe(401)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    const updateResponse = (request: string, revision = editRevision) => app.fetch(new Request(fileOrigin + editPath, {
      method: 'PUT', headers: { Authorization: 'Bearer ' + receipt.editToken, 'Content-Type': 'application/json', 'If-Match': revision },
      body: JSON.stringify({ values: { request } }),
    }))
    expect((await updateResponse('Rejected by the pinned validator')).status).toBe(422)
    expect((await updateResponse('Allowed edited synthetic response')).status).toBe(200)
    expect((await updateResponse('Allowed stale update')).status).toBe(409)
    expect(await (await openEdit()).json()).toMatchObject({ values: { request: 'Allowed edited synthetic response' } })
    expect(await source.query(`SELECT id FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2 AND type = 'edited'`,
      [tenant, receipt.submissionId])).toEqual([])
    expect(await target.query(`SELECT id FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2 AND type = 'edited'`,
      [tenant, receipt.submissionId])).toHaveLength(1)
    const legacyEdit = randomBytes(32).toString('base64url')
    const legacyEditDigest = createHash('sha256').update(legacyEdit).digest('hex')
    const originalEditDigest = createHash('sha256').update(receipt.editToken).digest('hex')
    for (const pool of [source, target]) {
      await pool.query(`UPDATE core.submissions SET edit_token_hash = $3, edit_token_expires_at = now() + interval '1 hour'
        WHERE tenant_id = $1 AND id = $2`, [tenant, receipt.submissionId, legacyEditDigest])
    }
    expect(await (await openEdit(app, legacyEdit)).json()).toMatchObject({ values: { request: 'Allowed edited synthetic response' } })
    await target.query("UPDATE core.submissions SET edit_token_expires_at = now() - interval '1 minute' WHERE tenant_id = $1 AND id = $2",
      [tenant, receipt.submissionId])
    expect((await openEdit(app, legacyEdit)).status).toBe(401)
    await target.query(`UPDATE core.submissions SET edit_token_hash = $3, edit_token_expires_at = now() + interval '1 hour'
      WHERE tenant_id = $1 AND id = $2`, [tenant, receipt.submissionId, originalEditDigest])

    const builderForm = '/api/v1/forms/' + submissionForm
    const previewFunctions = builderForm + '/draft/preview-functions?rev=0'
    const preview = await get(previewFunctions)
    expect(preview.status).toBe(200)
    expect(await preview.json()).toMatchObject({ rev: 0, scripts: [], validatorScripts: [{ name: 'eligibility', source: newerSource }] })
    expect((await get(builderForm + '/draft/preview-functions?rev=1')).status).toBe(409)
    expect((await get(previewFunctions, sharedCookie)).status).toBe(404)
    expect((await get(previewFunctions, cookie, application(missingTarget))).status).toBe(503)
    expect((await app.fetch(new Request(fileOrigin + previewFunctions, { headers: { cookie, 'Sec-Fetch-Site': 'cross-site' } }))).status).toBe(403)
    const previewDocument = '/admin/forms/' + submissionForm + '/builder/preview'
    const readDocument = (path: string, server = app) => server.fetch(new Request(fileOrigin + path, { headers: { cookie, Accept: 'text/html' } }))
    const previewHtml = await readDocument(previewDocument)
    expect(previewHtml.headers.get('content-security-policy')).toContain("'wasm-unsafe-eval'")
    expect(await previewHtml.text()).not.toContain(newerSource)
    expect((await readDocument(previewDocument, application(missingTarget))).headers.get('content-security-policy')).not.toContain('wasm-unsafe-eval')
    const registry = await get('/api/v1/registry?workspaceId=' + workspace)
    const catalogue: unknown = await registry.json()
    expect(catalogue).toMatchObject({ validators: expect.arrayContaining([expect.objectContaining({ id: 'tenant/eligibility', source: 'tenant' })]),
      blocks: expect.arrayContaining([expect.objectContaining({ id: copiedBlock, source: 'tenant', version: 2 })]) })
    expect(JSON.stringify(catalogue)).not.toContain(newerSource)
    const builderCsrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
    const formDiscussion = builderForm + '/comments'
    expect(await (await get(formDiscussion + '/counts')).json()).toEqual({ total: 0, nodes: {} })
    const commentRequest = (path: string, method: string, body: object, key?: string) =>
      app.fetch(new Request(fileOrigin + path, { method, headers: { cookie, 'x-wf-csrf': builderCsrf,
        'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) }, body: JSON.stringify(body) }))
    const openThread = () => commentRequest(formDiscussion, 'POST', { body: 'Review the assigned draft' }, 'assigned-form-comment')
    expect((await openThread()).status).toBe(403)
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'forms:comment') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    const thread = await openThread()
    expect(thread.status).toBe(201)
    const threadItem = v.object({ id: v.string(), authorName: v.string(), parentId: v.string().nullable() })
    const comment = threadItem.parse(await thread.json())
    expect(comment).toMatchObject({ authorName: 'Route reader', parentId: null })
    expect(threadItem.parse(await (await openThread()).json())).toEqual(comment)
    const reply = await commentRequest(formDiscussion, 'POST', { body: 'Reviewed', parentId: comment.id })
    expect(reply.status).toBe(201)
    const child = threadItem.parse(await reply.json())
    expect(child).toMatchObject({ authorName: 'Route reader', parentId: comment.id })
    expect(await (await get(formDiscussion)).json()).toMatchObject({ items: [comment] })
    expect(await (await get(formDiscussion + '?parentId=' + comment.id)).json()).toMatchObject({ items: [child] })
    expect(await (await get(formDiscussion + '/counts')).json()).toEqual({ total: 1, nodes: {} })
    const closeThread = () => commentRequest(formDiscussion + '/' + comment.id, 'PATCH', { resolved: true })
    expect(await (await closeThread()).json()).toMatchObject({ id: comment.id, resolvedAt: expect.any(String) })
    expect((await closeThread()).status).toBe(200)
    expect(await (await get(formDiscussion + '/counts')).json()).toEqual({ total: 0, nodes: {} })
    expect((await get(formDiscussion, sharedCookie)).status).toBe(404)
    expect((await get(formDiscussion, cookie, application(missingTarget))).status).toBe(503)
    const changeEvents = (pool: DatabasePool) => pool.query(`SELECT count(*)::int AS count FROM core.outbox
      WHERE tenant_id = $1 AND type = 'form.comment_changed' AND payload #>> '{subject,id}' = $2`, [tenant, submissionForm])
    expect(await changeEvents(source)).toEqual([{ count: 0 }])
    expect(await changeEvents(target)).toEqual([{ count: 3 }])
    expect(await source.query('SELECT id FROM core.comments WHERE tenant_id = $1 AND subject_id = $2', [tenant, submissionForm])).toEqual([])
    const blocksPath = '/api/v1/blocks'
    expect((await get(blocksPath)).status).toBe(403)
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'blocks:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    await target.query("UPDATE core.blocks SET name = 'Assigned block' WHERE tenant_id = $1 AND id = $2", [tenant, copiedBlock])
    const library = await get(blocksPath)
    expect(library.status).toBe(200)
    expect(await library.json()).toMatchObject({ items: [expect.objectContaining({ id: copiedBlock, name: 'Assigned block', currentVersion: 2 })] })
    expect(await (await get(blocksPath + '/' + copiedBlock + '?version=1')).json())
      .toMatchObject({ version: 1, currentVersion: 2, fragment: { variables: [{ name: 'revision', value: '1' }] } })
    const blockField = newId('nd')
    const newBlock = { name: 'Fixture contact', fragment: { rootIds: [blockField], nodes: { [blockField]: {
      id: blockField, kind: 'field', type: 'core-fields/text', typeVersion: 1, key: 'name', label: { en: 'Name' }, layout: { span: 12 }, props: {},
    } } } }
    const writeBlock = (path: string, method: string, body?: object, headers?: Record<string, string>) =>
      app.fetch(new Request(fileOrigin + path, { method, headers: { cookie, 'x-wf-csrf': builderCsrf, ...headers,
        ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) }))
    const createBlock = () => writeBlock(blocksPath, 'POST', newBlock, { 'Idempotency-Key': 'assigned-block-create' })
    const createdBlock = await createBlock()
    expect(createdBlock.status).toBe(201)
    const blockId = v.object({ id: v.string() }).parse(await createdBlock.json()).id
    expect(await (await createBlock()).json()).toMatchObject({ id: blockId })
    const blockPath = blocksPath + '/' + blockId
    const blockTag = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected the block revision')
    const updateBlock = () => writeBlock(blockPath, 'PATCH', { name: 'Fixture contact revised' }, { 'If-Match': blockTag(createdBlock) })
    const updatedBlock = await updateBlock()
    expect(updatedBlock.status).toBe(200)
    expect(await updatedBlock.json()).toMatchObject({ currentVersion: 2 })
    expect((await updateBlock()).status).toBe(409)
    expect((await writeBlock(blockPath, 'DELETE', undefined, { 'If-Match': blockTag(updatedBlock) })).status).toBe(204)
    expect(await (await get(blockPath + '?version=1')).json()).toMatchObject({ currentVersion: 2, version: 1, archivedAt: expect.any(String), fragment: newBlock.fragment })
    expect((await get(blockPath, sharedCookie)).status).toBe(403)
    expect((await get(blockPath, cookie, application(missingTarget))).status).toBe(503)
    expect(await source.query('SELECT id FROM core.blocks WHERE tenant_id = $1 AND id = $2', [tenant, blockId])).toEqual([])
    expect(await target.query('SELECT version FROM core.block_versions WHERE tenant_id = $1 AND block_id = $2 ORDER BY version', [tenant, blockId]))
      .toEqual([{ version: 1 }, { version: 2 }])
    const checkedDraft = await app.fetch(new Request(fileOrigin + builderForm + '/check', { method: 'POST', headers: { cookie, 'x-wf-csrf': builderCsrf } }))
    expect(checkedDraft.status).toBe(200)
    expect(await checkedDraft.json()).toMatchObject({ rev: 0, issues: expect.any(Array) })
    const editFunctions = builderForm + '/submissions/' + receipt.submissionId + '/edit-functions?version=' + submissionVersion
    expect((await get(editFunctions)).status).toBe(403)
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:edit') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    const edit = await get(editFunctions)
    expect(edit.status).toBe(200)
    expect(await edit.json()).toMatchObject({ versionId: submissionVersion, scripts: [], validatorScripts: [{ name: 'eligibility', source: validatorSource }] })
    const editDocument = '/admin/forms/' + submissionForm + '/submissions/' + receipt.submissionId + '/edit'
    const editHtml = await readDocument(editDocument)
    expect(editHtml.headers.get('content-security-policy')).toContain("'wasm-unsafe-eval'")
    expect(await editHtml.text()).not.toContain(validatorSource)
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await get(previewFunctions)).status).toBe(404)
    expect((await get(editFunctions)).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])

    const scriptsPath = '/api/v1/tenant/scripts'
    expect((await get(scriptsPath)).status).toBe(403)
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'tenant:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    expect(await (await get(scriptsPath)).json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: validator, activeVersion: 2 })]) })
    expect(await (await get(scriptsPath + '/' + validator + '/versions/1')).json()).toMatchObject({ source: validatorSource })
    const writeScript = (path: string, body: object, headers?: Readonly<Record<string, string>>) => app.fetch(new Request(fileOrigin + path, {
      method: 'POST', headers: { cookie, 'x-wf-csrf': builderCsrf, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    }))
    const firstSource = 'export default () => 1'
    const createScript = () => writeScript(scriptsPath, { kind: 'function', name: 'routing_fixture', source: firstSource },
      { 'Idempotency-Key': 'assigned-script-create' })
    const createdScript = await createScript()
    expect(createdScript.status).toBe(201)
    const { id: assignedScript } = v.object({ id: v.string() }).parse(await createdScript.json())
    expect(await (await createScript()).json()).toMatchObject({ id: assignedScript })
    const scriptPath = scriptsPath + '/' + assignedScript
    const createdTag = createdScript.headers.get('etag') ?? expect.unreachable('Expected the script revision')
    const addScriptVersion = () => writeScript(scriptPath + '/versions', { source: 'export default () => 2' }, { 'If-Match': createdTag })
    const appended = await addScriptVersion()
    expect(appended.status).toBe(201)
    expect(await appended.json()).toMatchObject({ latestVersion: 2, activeVersion: null })
    expect((await addScriptVersion()).status).toBe(409)
    const activated = await writeScript(scriptPath + '/activation', { version: 1 },
      { 'If-Match': appended.headers.get('etag') ?? expect.unreachable('Expected the appended revision') })
    expect(activated.status).toBe(200)
    expect(await activated.json()).toMatchObject({ activeVersion: 1, latestVersion: 2 })
    expect(await (await get(scriptPath + '/versions')).json()).toMatchObject({ items: [{ version: 2 }, { version: 1 }] })
    expect((await get(scriptPath, sharedCookie)).status).toBe(403)
    expect((await get(scriptPath, cookie, application(missingTarget))).status).toBe(503)
    const scriptAudit = (pool: DatabasePool) => pool.query('SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY action',
      [tenant, assignedScript])
    expect(await scriptAudit(source)).toEqual([
      { action: 'tenant.script_activated', data: { kind: 'function', version: 1 } },
      { action: 'tenant.script_created', data: { kind: 'function', version: 1 } },
      { action: 'tenant.script_version_created', data: { kind: 'function', version: 2 } },
    ])
    expect(await scriptAudit(target)).toEqual([])
    expect(await source.query('SELECT id FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2', [tenant, assignedScript])).toEqual([])
    expect(await target.query('SELECT version FROM core.tenant_script_versions WHERE tenant_id = $1 AND script_id = $2 ORDER BY version',
      [tenant, assignedScript])).toEqual([{ version: 1 }, { version: 2 }])

    const managedContext = await get(detailPath + '/edit-context?scriptStatus=1')
    expect(managedContext.status).toBe(200)
    expect(await managedContext.json()).toMatchObject({ form: { versionId: submissionVersion }, usesTenantScripts: true,
      values: { request: 'Allowed edited synthetic response' } })
    const beforeEdit = managedContext.headers.get('etag') ?? expect.unreachable('Expected the response revision')
    const responseCsrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
    const patchResponse = (body: object, etag = beforeEdit) => app.fetch(new Request(fileOrigin + detailPath, {
      method: 'PATCH', headers: { cookie, 'x-wf-csrf': responseCsrf, 'If-Match': etag, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }))
    expect((await patchResponse({ values: { request: 'Blocked by original validator' } })).status).toBe(422)
    expect((await patchResponse({ assigneeId: newId('usr') })).status).toBe(422)
    const editedResponse = await patchResponse({ status: 'closed', tags: ['reviewed'], assigneeId: actor,
      values: { request: 'Allowed synthetic managed edit' } })
    expect(await editedResponse.clone().json()).toMatchObject({ status: 'closed', assigneeId: actor, tags: ['reviewed'] })
    expect(editedResponse.status).toBe(200)
    expect((await patchResponse({ tags: ['stale'] })).status).toBe(409)
    expect(await (await get(detailPath)).json()).toMatchObject({ values: { request: 'Allowed synthetic managed edit' }, status: 'closed' })
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:edit') WHERE tenant_id = $1 AND id = $2", [shared, sharedRole])
    expect((await get(detailPath + '/edit-context', sharedCookie)).status).toBe(404)
    expect((await get(detailPath + '/edit-context', cookie, application(missingTarget))).status).toBe(503)
    expect(await target.query('SELECT values, encrypted_values, key_version FROM core.submissions WHERE tenant_id = $1 AND id = $2',
      [tenant, receipt.submissionId])).toEqual([{ values: {}, encrypted_values: expect.any(Uint8Array), key_version: keyVersion }])
    expect(await source.query('SELECT values, status, assignee_id, tags FROM core.submissions WHERE tenant_id = $1 AND id = $2',
      [tenant, receipt.submissionId])).toEqual([{ values: {}, status: 'new', assignee_id: null, tags: [] }])
    const editEvents = await target.query("SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2 ORDER BY type", [tenant, receipt.submissionId])
    expect(editEvents).toEqual(['assigned', 'created', 'status_changed', 'tagged', 'updated', 'updated'].map(type => ({ type: 'submission.' + type })))
    expect(await reads(target)).toEqual([])

    const teammate = newId('usr')
    await source.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Routing Teammate','inbox-teammate@example.test')", [teammate])
    await source.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
      [newId('mem'), tenant, teammate, role])
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:comment') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    const assignees = builderForm + '/submissions/assignees?q=Routing%20Teammate'
    const assignedMembers = await get(assignees)
    expect(assignedMembers.status).toBe(200)
    expect(await assignedMembers.json()).toMatchObject({ items: [{ id: teammate, name: 'Routing Teammate' }] })
    const mentions = detailPath + '/notes/mentions'
    await source.query('UPDATE core.submissions SET deleted_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, receipt.submissionId])
    const mentionMembers = await get(mentions)
    expect(mentionMembers.status).toBe(200)
    expect(await mentionMembers.json()).toEqual({ items: [{ id: teammate, name: 'Routing Teammate' }] })
    await source.query('UPDATE core.submissions SET deleted_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, receipt.submissionId])
    expect((await get(mentions, sharedCookie)).status).toBe(404)
    expect((await get(mentions, cookie, application(missingTarget))).status).toBe(503)
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await get(assignees)).status).toBe(404)
    expect((await get(mentions)).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])

    const runWorkflow = newId('wfl')
    const run = newId('wfr')
    const runAt = '2026-12-09T00:00:00.000Z'
    const step = { id: 'st_check', name: { en: 'Published review step' }, type: 'workflow-core-steps/condition',
      config: {}, transitions: [{ on: 'done', to: '$end' }] }
    const originalWorkflow = { version: 1, start: step.id, trigger: { kind: 'manual' }, steps: { [step.id]: step },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
    const zone = 'Pacific/Kiritimati'
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    const nowForControl = Date.now()
    const days = new Set([day.format(nowForControl), day.format(nowForControl + 5 * 60_000)])
    const condition = [...days].map(date => `$today == "${date}"`).join(' || ')
    const latestWorkflow = { ...originalWorkflow, condition, steps: { [step.id]: { ...step, name: { en: 'Updated review step' } } } }
    await target.query(`INSERT INTO core.workflows (id,tenant_id,form_id,name,draft)
      VALUES ($1,$2,$3,'Assigned response review',$4::jsonb)`, [runWorkflow, tenant, submissionForm, latestWorkflow])
    await target.query(`INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by)
      VALUES ($1,$2,1,$3::jsonb,$5),($1,$2,2,$4::jsonb,$5)`, [tenant, runWorkflow, originalWorkflow, latestWorkflow, actor])
    await target.query("UPDATE core.workflows SET status = 'published', current_version = 2 WHERE tenant_id = $1 AND id = $2", [tenant, runWorkflow])
    await target.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
      VALUES ($1,$2,$3,1,$4,'assigned-review','completed',$5::jsonb)`, [run, tenant, runWorkflow, receipt.submissionId, {
      tokens: [], forks: [], vars: {}, entries: 1, history: [{ stepId: step.id, tokenId: 'tok_1', outcome: 'done', at: runAt, data: { privateValue: true } }],
    }])
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'workflows:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    const runListPath = detailPath + '/workflow-runs'
    const timelinePath = '/api/v1/workflow-runs/' + run
    const runList = await get(runListPath)
    expect(runList.status).toBe(200)
    expect(await runList.json()).toMatchObject({ runs: [{ id: run, workflowId: runWorkflow, version: 1, status: 'completed' }],
      available: [{ id: runWorkflow, name: 'Assigned response review' }] })
    const timeline = await get(timelinePath)
    expect(timeline.status).toBe(200)
    expect(await timeline.json()).toEqual({ history: [{ name: step.name, stepId: step.id, tokenId: 'tok_1', outcome: 'done', at: runAt }], active: [] })
    expect((await get(timelinePath, sharedCookie)).status).toBe(404)
    expect((await get(runListPath, cookie, application(missingTarget))).status).toBe(503)
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await get(runListPath)).status).toBe(404)
    expect((await get(timelinePath)).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    const runControl = (path: string, payload: object, key: string) => app.fetch(new Request(fileOrigin + path, {
      method: 'POST', headers: { cookie, 'x-wf-csrf': responseCsrf, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(payload),
    }))
    const startRun = () => runControl(runListPath, { workflowId: runWorkflow }, 'assigned-start')
    const setZone = async (storage: DatabasePool, timeZone: string) => {
      const [previous] = await storage.query('SELECT settings::text AS settings FROM core.tenants WHERE id = $1', [tenant])
      const settings = v.string().parse(previous?.settings)
      await storage.query("UPDATE core.tenants SET settings = jsonb_set(settings, '{timezone}', to_jsonb($2::text)) WHERE id = $1", [tenant, timeZone])
      return () => storage.query('UPDATE core.tenants SET settings = $2::text::jsonb WHERE id = $1', [tenant, settings])
    }
    const [restorePrimaryZone, restoreAssignedZone] = await Promise.all([setZone(source, zone), setZone(target, 'Etc/GMT+12')])
    const starts = await Promise.all([startRun(), startRun()])
    await Promise.all([restorePrimaryZone(), restoreAssignedZone()])
    expect(starts.map(response => response.status)).toEqual([202, 202])
    const [startReceipt, replay] = await Promise.all(starts.map(response => response.json()))
    expect(startReceipt).toMatchObject({ id: expect.any(String) })
    expect(replay).toEqual(startReceipt)
    const startedId = v.object({ id: v.string() }).parse(startReceipt).id
    const cancelPath = '/api/v1/workflow-runs/' + startedId + '/cancel'
    expect((await runControl(cancelPath, {}, 'assigned-cancel')).status).toBe(202)
    expect((await runControl(cancelPath, {}, 'assigned-cancel')).status).toBe(202)
    const failedRun = newId('wfr')
    await target.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
      VALUES ($1,$2,$3,1,$4,'assigned-retry','failed',$5::jsonb)`, [failedRun, tenant, runWorkflow, receipt.submissionId, {
      tokens: [], forks: [], vars: {}, entries: 1, history: [], failure: { code: 'workflow.step_failed', stepId: step.id, retryable: true },
    }])
    const retryPath = '/api/v1/workflow-runs/' + failedRun + '/retry'
    const retries = await Promise.all([runControl(retryPath, {}, 'assigned-retry'), runControl(retryPath, {}, 'assigned-retry')])
    expect(retries.map(response => response.status)).toEqual([202, 202])
    expect((await runControl(retryPath, {}, 'assigned-second-retry')).status).toBe(409)
    const runRecords = (storage: DatabasePool) => storage.query(`SELECT id, workflow_version AS version, status FROM core.workflow_runs
      WHERE tenant_id = $1 AND id = ANY($2::text[]) ORDER BY id`, [tenant, [startedId, failedRun]])
    expect(await runRecords(source)).toEqual([])
    expect(await runRecords(target)).toEqual(expect.arrayContaining([{ id: startedId, version: 2, status: 'running' },
      { id: failedRun, version: 1, status: 'running' }]))
    expect(await target.query(`SELECT input_key AS key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 ORDER BY input_key`,
      [tenant, startedId])).toEqual([{ key: 'cancel' }, { key: 'start' }])
    expect(await target.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2 ORDER BY type`,
      [tenant, failedRun])).toEqual([{ type: 'core.workflow.step_requested' }, { type: 'workflow.run.retried' }])
    await source.query("UPDATE core.roles SET permissions = array_remove(permissions, 'workflows:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    expect((await get(timelinePath)).status).toBe(403)
    expect((await startRun()).status).toBe(403)

    const completionStatus = async (storage: DatabasePool, outcome: 'sent' | 'skipped') => {
      const requestId = newId('evt')
      const deliveryId = newId('ntf')
      const occurredAt = new Date().toISOString()
      const context = { tenantId: tenant, version: 1, occurredAt, actor: { type: 'system' },
        subject: { type: 'submission', id: receipt.submissionId }, correlationId: 'assigned-delivery' }
      const requested = { ...context, id: requestId, type: 'core.notify_team_requested', data: { deliveryId, ciphertext: 'private', keyVersion: 1 } }
      const completed = { ...context, id: newId('evt'), type: 'core.notify_team_completed', causationId: requestId, data: { deliveryId, outcome } }
      await storage.query(`INSERT INTO core.outbox (id,tenant_id,type,version,payload,occurred_at,dispatched_at) VALUES
        ($1,$3,$4,1,$5::jsonb,$7,$7),($2,$3,$6,1,$8::jsonb,$7,$7)`,
      [requested.id, completed.id, tenant, requested.type, requested, completed.type, occurredAt, completed])
    }
    await completionStatus(source, 'skipped')
    await completionStatus(target, 'sent')
    const deliveryPath = detailPath + '/notifications'
    const deliveries = await get(deliveryPath)
    expect(deliveries.status).toBe(200)
    expect(await deliveries.json()).toEqual({ receipt: null, team: [{ status: 'sent', count: 1 }] })
    expect((await get(deliveryPath, sharedCookie)).status).toBe(404)
    expect((await get(deliveryPath, cookie, application(missingTarget))).status).toBe(503)
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await get(deliveryPath)).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])

    const notificationPath = '/api/v1/notifications'
    const [ownNotice, foreignNotice, sourceNotice] = [newId('ntf'), newId('ntf'), newId('ntf')]
    const [noticeEvent, foreignNoticeEvent, sourceNoticeEvent] = [newId('evt'), newId('evt'), newId('evt')]
    const targetNotice = { formId: submissionForm, submissionId: receipt.submissionId, taskId: newId('wft') }
    const foreignUser = newId('usr')
    await target.transaction(async tx => {
      // The physical fixture seeds a copied inbox without provisioning user accounts on the target.
      await tx.query("SET LOCAL session_replication_role = 'replica'")
      await tx.query(`INSERT INTO core.tenant_user_references (tenant_id, user_id) VALUES ($1,$2),($1,$3)
        ON CONFLICT DO NOTHING`, [tenant, actor, foreignUser])
      await tx.query(`INSERT INTO core.notifications (id, tenant_id, user_id, kind, source_event_id, data)
        VALUES ($2,$1,$3,'task_assigned',$4,$5::jsonb),($6,$1,$7,'task_reminded',$8,$5::jsonb)`,
      [tenant, ownNotice, actor, noticeEvent, targetNotice, foreignNotice, foreignUser, foreignNoticeEvent])
    })
    await source.query(`INSERT INTO core.notifications (id, tenant_id, user_id, kind, source_event_id, data)
      VALUES ($2,$1,$3,'task_assigned',$4,$5::jsonb)`, [tenant, sourceNotice, actor, sourceNoticeEvent, { ...targetNotice, formId: form }])
    const noticeList = () => get(notificationPath)
    const markNotice = (id: string, session = cookie) => {
      const csrf = session.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
      return app.fetch(new Request('https://wrongform.example.test' + notificationPath + '/' + id, {
        method: 'PATCH', headers: { cookie: session, 'x-wf-csrf': csrf, 'Content-Type': 'application/json' },
        body: JSON.stringify({ read: true }),
      }))
    }
    const initialNotifications = await noticeList()
    expect(initialNotifications.status).toBe(200)
    expect(await initialNotifications.json()).toMatchObject({ unread: 1, items: [{ id: ownNotice, readAt: null }] })
    expect((await markNotice(foreignNotice)).status).toBe(404)
    expect((await markNotice(ownNotice, sharedCookie)).status).toBe(404)
    const primaryNoticeUrl = process.env.WRONGFORM_TEST_PRIMARY_DATABASE ?? expect.unreachable('Expected the primary fixture URL')
    const refreshSignals: string[] = []
    const unsubscribeNotifications = await postgresRealtimeSubscriber(primaryNoticeUrl).notifications(
      payload => refreshSignals.push(payload), () => {},
    )
    try {
      expect((await markNotice(ownNotice)).status).toBe(204)
      await expect.poll(() => refreshSignals).toEqual([tenant + ':' + actor])
    } finally { await unsubscribeNotifications() }
    expect(await (await noticeList()).json()).toMatchObject({ unread: 0, items: [{ id: ownNotice, readAt: expect.any(String) }] })
    expect(await source.query('SELECT read_at FROM core.notifications WHERE tenant_id = $1 AND id = $2', [tenant, sourceNotice])).toEqual([{ read_at: null }])
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect(await (await noticeList()).json()).toEqual({ unread: 0, items: [] })
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])

    const notePath = detailPath + '/notes'
    const noteText = 'Coordinate the assigned response.'
    const addNote = (key: string, mentionUserIds: string[], session = cookie) => {
      const csrf = session.split('; ').find(part => part.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
      return app.fetch(new Request(fileOrigin + notePath, { method: 'POST', headers: {
        cookie: session, 'x-wf-csrf': csrf, 'Idempotency-Key': key, 'Content-Type': 'application/json',
      }, body: JSON.stringify({ text: noteText, mentionUserIds }) }))
    }
    const noteRows = (storage: DatabasePool) => storage.query(`SELECT id, data AS note FROM core.submission_events
      WHERE tenant_id = $1 AND submission_id = $2 AND type = 'note' AND data ->> 'text' = $3 ORDER BY id`,
    [tenant, receipt.submissionId, noteText])
    const noticeForNote = (storage: DatabasePool, id: string) => storage.query(`SELECT user_id AS recipient, kind, data FROM core.notifications
      WHERE tenant_id = $1 AND data ->> 'noteId' = $2`, [tenant, id])
    const noteUpdates: string[] = []
    const unsubscribeNotes = await postgresRealtimeSubscriber(primaryNoticeUrl).notifications(payload => noteUpdates.push(payload), () => {})
    try {
      const notes = await Promise.all([addNote('assigned-team-note', [teammate]), addNote('assigned-team-note', [teammate])])
      expect(notes.map(response => response.status)).toEqual([201, 201])
      const [savedNote, replayedNote] = await Promise.all(notes.map(response => response.json()))
      expect(replayedNote).toEqual(savedNote)
      const noteId = v.object({ id: v.string() }).parse(savedNote).id
      expect(await noteRows(target)).toEqual([{ id: noteId, note: { text: noteText } }])
      expect(await noteRows(source)).toEqual([])
      expect(await noticeForNote(target, noteId)).toEqual([{ recipient: teammate, kind: 'note_mentioned',
        data: { formId: submissionForm, submissionId: receipt.submissionId, noteId } }])
      expect(await noticeForNote(source, noteId)).toEqual([])
      expect(await target.query("SELECT payload -> 'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.note_added' AND payload #>> '{data,noteId}' = $2",
        [tenant, noteId])).toEqual([{ data: { noteId } }])
      await expect.poll(() => noteUpdates).toEqual([tenant + ':' + teammate])
      expect((await addNote('invalid-team-note', [newId('usr')])).status).toBe(422)
      expect((await addNote('other-team-note', [], sharedCookie)).status).toBe(403)
      await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
      try { expect((await addNote('archived-team-note', [])).status).toBe(404) } finally {
        await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
      }
      expect(await noteRows(target)).toHaveLength(1)
      expect((await addNote('assigned-plain-note', [])).status).toBe(201)
      expect(await noteRows(target)).toHaveLength(2)
      expect(await noteRows(source)).toEqual([])
      await target.query(`CREATE FUNCTION core.fixture_veto_note_notice() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'Synthetic notice write failed'; END; $$`)
      await target.query(`CREATE TRIGGER fixture_veto_note_notice BEFORE INSERT ON core.notifications FOR EACH ROW
        WHEN (NEW.kind = 'note_mentioned') EXECUTE FUNCTION core.fixture_veto_note_notice()`)
      try {
        expect((await addNote('rollback-team-note', [teammate])).status).toBe(500)
        expect(await noteRows(target)).toHaveLength(2)
      } finally {
        await target.query('DROP TRIGGER fixture_veto_note_notice ON core.notifications')
        await target.query('DROP FUNCTION core.fixture_veto_note_notice()')
      }
      expect((await addNote('rollback-team-note', [teammate])).status).toBe(201)
      expect(await noteRows(target)).toHaveLength(3)
    } finally { await unsubscribeNotes() }

    const taskWorkflow = newId('wfl')
    const taskRun = newId('wfr')
    const openTask = newId('wft')
    const completedTask = newId('wft')
    const spec = { title: { en: 'Review equipment' }, allowedDecisions: ['approved', 'rejected'], allowBulk: true, allowDelegate: true }
    const taskDefinition = { version: 1, start: 'st_review', trigger: { kind: 'manual' },
      steps: { st_review: { id: 'st_review', name: spec.title, type: 'workflow-core-steps/approval',
        config: { assignees: [{ kind: 'role', id: role }] }, transitions: [{ on: 'approved', to: '$end' }] } },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
    await target.query("INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES ($1,$2,$3,'Equipment review',$4::jsonb)",
      [taskWorkflow, tenant, submissionForm, taskDefinition])
    await target.query("INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by) VALUES ($1,$2,1,$3::jsonb,$4)",
      [tenant, taskWorkflow, taskDefinition, actor])
    await target.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
      VALUES ($1,$2,$3,1,$4,'assigned-task-inbox','waiting',$5::jsonb)`, [taskRun, tenant, taskWorkflow, receipt.submissionId, {
      tokens: [{ id: 'tok_2', stepId: 'st_review', status: 'waiting', enteredAt: new Date().toISOString() }], forks: [], vars: {}, entries: 2, history: [],
    }])
    await target.query(`INSERT INTO core.workflow_tasks (id,tenant_id,run_id,token_id,step_id,kind,assignee_type,assignee_id,status,spec,decision,completed_by,completed_at)
      VALUES ($1,$3,$4,'tok_2','st_review','approval','role',$5,'open',$6::jsonb,NULL,NULL,NULL),
             ($2,$3,$4,'tok_1','st_review','approval','role',$5,'completed',$6::jsonb,'approved',$7,now())`,
    [openTask, completedTask, tenant, taskRun, role, spec, actor])
    const taskList = '/api/v1/tasks?status=open'
    const filters = '&submissionId=' + receipt.submissionId + '&formId=' + submissionForm
    const openedTasks = await get(taskList)
    expect(openedTasks.status).toBe(200)
    expect(await openedTasks.json()).toMatchObject({ items: [{ id: openTask, formId: submissionForm, submissionId: receipt.submissionId,
      name: 'Equipment review', responseNumber: 1, canApproveInBatch: true }], forms: [{ id: submissionForm }] })
    expect(await (await get(taskList + filters)).json()).toMatchObject({ items: [{ id: openTask }] })
    expect(await (await get('/api/v1/tasks?status=completed' + filters)).json()).toMatchObject({ items: [{ id: completedTask,
      completion: { decision: 'approved' } }] })
    expect(await (await get(taskList, sharedCookie)).json()).toMatchObject({ items: [] })
    expect((await get(taskList, cookie, application(missingTarget))).status).toBe(503)
    const replacementRole = newId('rol')
    await source.query(`INSERT INTO core.roles (id,tenant_id,key,name,permissions)
      VALUES ($1,$2,'fixture-reader','Fixture reader',ARRAY['submissions:read'])`, [replacementRole, tenant])
    await source.query('UPDATE core.memberships SET role_id = $3 WHERE tenant_id = $1 AND user_id = $2', [tenant, actor, replacementRole])
    expect(await (await get(taskList)).json()).toEqual({ items: [], forms: [] })
    await source.query('UPDATE core.memberships SET role_id = $3 WHERE tenant_id = $1 AND user_id = $2', [tenant, actor, role])
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect(await (await get(taskList)).json()).toEqual({ items: [], forms: [] })
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])

    const decisionWorkflow = newId('wfl')
    const decisionSpec = { title: { en: 'Review protected request' }, allowedDecisions: ['approved', 'rejected'],
      allowBulk: true, form: { editableKeys: ['request'] } }
    const decisionDefinition = { version: 1, start: 'st_review', trigger: { kind: 'manual' },
      steps: { st_review: { id: 'st_review', name: decisionSpec.title, type: 'workflow-core-steps/approval',
        config: { assignees: [{ kind: 'role', id: role }] }, transitions: [{ on: 'approved', to: '$end' }] } },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
    await target.query("INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES ($1,$2,$3,'Protected review',$4::jsonb)",
      [decisionWorkflow, tenant, submissionForm, decisionDefinition])
    await target.query('INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by) VALUES ($1,$2,1,$3::jsonb,$4)',
      [tenant, decisionWorkflow, decisionDefinition, actor])
    const addDecision = async () => {
      const taskId = newId('wft')
      const runId = newId('wfr')
      const state = { tokens: [{ id: 'tok_1', stepId: 'st_review', status: 'waiting', enteredAt: new Date().toISOString() }],
        forks: [], vars: {}, entries: 1, history: [] }
      await target.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
        VALUES ($1,$2,$3,1,$4,$1,'waiting',$5::jsonb)`, [runId, tenant, decisionWorkflow, receipt.submissionId, state])
      await target.query(`INSERT INTO core.workflow_tasks (id,tenant_id,run_id,token_id,step_id,kind,assignee_type,assignee_id,spec)
        VALUES ($1,$2,$3,'tok_1','st_review','approval','role',$4,$5::jsonb)`, [taskId, tenant, runId, role, decisionSpec])
      return { taskId, runId }
    }
    const singleDecision = await addDecision()
    const batchDecision = await addDecision()
    const submitDecision = (path: string, payload: object, tag?: string, session = cookie) => {
      const csrf = session.split('; ').find(part => part.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
      return app.fetch(new Request(fileOrigin + path, { method: 'POST', headers: { cookie: session, 'x-wf-csrf': csrf,
        'Content-Type': 'application/json', ...(tag && { 'If-Match': tag }) }, body: JSON.stringify(payload) }))
    }
    const completePath = '/api/v1/tasks/' + singleDecision.taskId + '/complete'
    const batchPath = '/api/v1/tasks/approve-batch'
    const taskEditRevision = (await get(detailPath + '/edit-context')).headers.get('etag') ?? expect.unreachable('Expected the edit revision')
    expect((await submitDecision(completePath, { decision: 'approved' }, undefined, sharedCookie)).status).toBe(404)
    expect((await submitDecision(completePath, { decision: 'approved', values: { request: 'Allowed synthetic task edit' } }, beforeEdit)).status).toBe(409)
    expect((await submitDecision(completePath, { decision: 'approved', values: { request: 'Rejected by original validator' } }, taskEditRevision)).status).toBe(422)
    expect((await submitDecision(completePath, { decision: 'approved', values: { request: 'Allowed synthetic task edit' } }, taskEditRevision)).status).toBe(204)
    expect((await submitDecision(completePath, { decision: 'approved' })).status).toBe(409)
    expect((await submitDecision(batchPath, { taskIds: [batchDecision.taskId, newId('wft')] })).status).toBe(404)
    expect((await submitDecision(batchPath, { taskIds: [batchDecision.taskId] })).status).toBe(204)
    expect(await (await get(detailPath)).json()).toMatchObject({ values: { request: 'Allowed synthetic task edit' } })
    const taskDecisions = (storage: DatabasePool) => storage.query(`SELECT status, decision, completed_by FROM core.workflow_tasks
      WHERE tenant_id = $1 AND id = ANY($2::text[]) ORDER BY id`, [tenant, [singleDecision.taskId, batchDecision.taskId]])
    expect(await taskDecisions(source)).toEqual([])
    expect(await taskDecisions(target)).toEqual(Array.from({ length: 2 }, () => ({ status: 'completed', decision: 'approved', completed_by: actor })))
    expect(await target.query(`SELECT count(*)::int AS count FROM core.workflow_run_inputs WHERE tenant_id = $1
      AND run_id = ANY($2::text[]) AND input_key = 'task:tok_1'`, [tenant, [singleDecision.runId, batchDecision.runId]])).toEqual([{ count: 2 }])

    const guardWorkflow = newId('wfl')
    const guardRun = newId('wfr')
    const guardAt = new Date().toISOString()
    await source.query("INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES ($1,$2,$3,'Primary workflow copy',$4::jsonb)",
      [guardWorkflow, tenant, form, originalWorkflow])
    await source.query('INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by) VALUES ($1,$2,1,$3::jsonb,$4)',
      [tenant, guardWorkflow, originalWorkflow, actor])
    await source.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
      VALUES ($1,$2,$3,1,$4,'old-primary-work','running',$5::jsonb)`, [guardRun, tenant, guardWorkflow, receipt.submissionId, {
      tokens: [{ id: 'tok_1', stepId: step.id, status: 'active', enteredAt: guardAt }], forks: [], vars: {}, entries: 1, history: [],
    }])
    let afterGuard: (() => Promise<void>) | undefined
    const guardedRuntime = createWorkflowRuntime({ outbox: new Outbox(primary, new EventCatalog()), registries: kernel.registries,
      requiredAssignment: 'shared', assign: async () => [], async invoke() {
        await afterGuard?.()
        return { complete: { outcome: 'done' } }
      } })
    const processOldWork = () => guardedRuntime({ kind: 'step', tenantId: tenant, runId: guardRun, tokenId: 'tok_1', stepId: step.id,
      eventId: newId('evt'), occurredAt: guardAt }, AbortSignal.timeout(10_000))
    const guardInputs = () => source.query('SELECT input_key AS key FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 ORDER BY key',
      [tenant, guardRun])
    const guardEvents = () => source.query("SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2", [tenant, guardRun])
    await processOldWork()
    expect(await guardInputs()).toEqual([])
    expect(await guardEvents()).toEqual([])
    const [originalGuardPlacement] = await source.query('SELECT db_target AS assignment FROM core.tenants WHERE id = $1', [tenant])
    const guardPlacement = v.string().parse(originalGuardPlacement?.assignment)
    try {
      await source.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenant])
      let markEntered!: () => void
      let resume!: () => void
      const entered = new Promise<void>(resolve => { markEntered = resolve })
      const proceed = new Promise<void>(resolve => { resume = resolve })
      afterGuard = async () => { markEntered(); await proceed }
      const work = processOldWork()
      try {
        await Promise.race([entered, work.then(() => expect.unreachable('Expected the shared workflow step'))])
        await expect(source.query('SELECT id FROM core.tenants WHERE id = $1 FOR UPDATE NOWAIT', [tenant]))
          .rejects.toMatchObject({ code: '55P03' })
      } finally { resume(); await work }
      expect(await guardInputs()).toContainEqual({ key: 'enter:tok_1' })
      expect(await guardEvents()).toContainEqual({ type: 'core.workflow.advance_requested' })
    } finally { await source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenant, guardPlacement]) }

    const delegationPath = '/api/v1/tasks/' + openTask
    const delegationDirectory = delegationPath + '/assignees?q=Routing%20Teammate'
    const candidates = await get(delegationDirectory)
    expect(candidates.status).toBe(200)
    expect(await candidates.json()).toEqual({ items: [{ id: teammate, name: 'Routing Teammate' }] })
    expect((await get(delegationDirectory, sharedCookie)).status).toBe(404)
    expect((await get(delegationDirectory, cookie, application(missingTarget))).status).toBe(503)
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    try { expect((await get(delegationDirectory)).status).toBe(404) } finally {
      await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    }
    const transfer = (userId: string, session = cookie) => {
      const csrf = session.split('; ').find(part => part.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
      return app.fetch(new Request(fileOrigin + delegationPath + '/reassign', { method: 'POST', headers: { cookie: session,
        'x-wf-csrf': csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ userId }) }))
    }
    expect((await transfer(newId('usr'))).status).toBe(422)
    expect((await transfer(teammate)).status).toBe(204)
    expect((await get(delegationDirectory)).status).toBe(404)
    expect(await (await get(taskList + filters)).json()).toEqual({ items: [] })
    const recipientSession = await sessions.issue(teammate, { mfaSatisfied: false })
    await sessions.switchTenant(recipientSession, tenant)
    const recipientCookie = sessionCookies(recipientSession).map(value => value.split(';', 1)[0]).join('; ')
    expect(await (await get(taskList + filters, recipientCookie)).json()).toMatchObject({ items: [{ id: openTask }] })
    expect((await transfer(teammate, recipientCookie)).status).toBe(204)
    expect(await source.query('SELECT id FROM core.workflow_tasks WHERE tenant_id = $1 AND id = $2', [tenant, openTask])).toEqual([])
    expect(await target.query(`SELECT payload #>> '{data,userId}' AS recipient FROM core.outbox
      WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2 AND type = 'workflow.task.reassigned'`, [tenant, openTask]))
      .toEqual([{ recipient: teammate }])

    const automatedWorkflow = newId('wfl')
    const automaticAt = new Date('2026-12-08T12:30:00Z')
    const automaticDefinition = { ...originalWorkflow, trigger: { kind: 'submission.created' }, condition: '$today == "2026-12-09"' }
    await target.query("INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES ($1,$2,$3,'Automatic review',$4::jsonb)",
      [automatedWorkflow, tenant, submissionForm, automaticDefinition])
    await target.query(`INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by,published_at)
      VALUES ($1,$2,1,$3::jsonb,$4,'2026-12-08T12:00:00Z')`, [tenant, automatedWorkflow, automaticDefinition, actor])
    await target.query("UPDATE core.workflows SET status = 'published', current_version = 1 WHERE tenant_id = $1 AND id = $2", [tenant, automatedWorkflow])
    const automaticOutbox = kernel.events.outbox ?? expect.unreachable('Expected the workflow outbox')
    const automaticConsumers = new EventConsumers()
    registerWorkflowCoreTriggers(automaticConsumers, kernel.registries)
    const automaticProcessor = new EventProcessor(automaticOutbox, automaticConsumers, undefined, primary)
    const triggerAutomatic = () => primary.withTenant(tenant, authority => reader.write(tenant, authority, async tx => {
      const event = await automaticOutbox.bind(tx, { tenantId: tenant, actor: { kind: 'system' }, requestId: 'automatic-assignment', now: automaticAt })
        .emit('submission.created', { formId: submissionForm, versionId: submissionVersion, number: 1, values: {}, meta: {} },
          { subject: { type: 'submission', id: receipt.submissionId } })
      const signal = AbortSignal.timeout(10_000)
      expect(await automaticProcessor.consumeWithin('core.workflow-created', event, tx, signal)).toBe('consumed')
      expect(await automaticProcessor.consumeWithin('core.workflow-created', event, tx, signal)).toBe('duplicate')
      return event.id
    }))
    const [restorePrimaryAutoZone, restoreAssignedAutoZone] = await Promise.all([setZone(source, 'Pacific/Kiritimati'), setZone(target, 'Etc/GMT+12')])
    try {
      const eventId = await triggerAutomatic()
      const automaticRuns = (storage: DatabasePool) => storage.query(`SELECT trigger_key AS event FROM core.workflow_runs
        WHERE tenant_id = $1 AND workflow_id = $2`, [tenant, automatedWorkflow])
      expect(await automaticRuns(target)).toEqual([{ event: eventId }])
      expect(await automaticRuns(source)).toEqual([])
      await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
      try { await triggerAutomatic() } finally {
        await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
      }
      expect(await automaticRuns(target)).toEqual([{ event: eventId }])
    } finally { await Promise.all([restorePrimaryAutoZone(), restoreAssignedAutoZone()]) }

    const [workflowOwner] = await source.query('SELECT db_target AS assignment FROM core.tenants WHERE id = $1', [tenant])
    const workflowReference = v.string().parse(workflowOwner?.assignment).slice('dedicated:'.length)
    const exerciseConfiguredWorker = await withDedicatedDatabaseTarget(primary, workflowReference, targets, postgresDriver, async (_installation, assigned) => {
      const assignmentAt = new Date().toISOString()
      const workflowRuntime = createWorkflowRuntime({ outbox: new Outbox(assigned, new EventCatalog()), registries: kernel.registries,
        requiredAssignment: { tenantId: tenant, reference: workflowReference, primary }, assign: assignWorkflowTask, invoke: async () => undefined })
      const prepareAssignment = async () => {
        const runId = newId('wfr')
        const state = { tokens: [{ id: 'tok_1', stepId: 'st_review', status: 'active', enteredAt: assignmentAt }],
          forks: [], vars: {}, entries: 1, history: [] }
        await target.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
          VALUES ($1,$2,$3,1,$4,$1,'running',$5::jsonb)`, [runId, tenant, taskWorkflow, receipt.submissionId, state])
        await target.query(`INSERT INTO core.workflow_run_inputs (tenant_id,run_id,input_key,input) VALUES ($1,$2,'enter:tok_1',$3::jsonb)`,
          [tenant, runId, { occurredAt: assignmentAt, input: { kind: 'stepResult', tokenId: 'tok_1', result: { wait: { tasks: [{ kind: 'approval',
            assignee: { kind: 'user', userId: teammate }, title: { en: 'Assigned review' }, allowedDecisions: ['approved'], allowDelegate: false }] } } } }])
        return runId
      }
      const runAssignment = (runId: string) => workflowRuntime({ kind: 'advance', tenantId: tenant, runId,
        inputKey: 'enter:tok_1', eventId: newId('evt'), occurredAt: assignmentAt }, AbortSignal.timeout(10_000))
      const liveRun = await prepareAssignment()
      await runAssignment(liveRun)
      const workflowTasks = (storage: DatabasePool, runId: string) => storage.query(`SELECT assignee_type AS kind, assignee_id AS assignee, status
        FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2`, [tenant, runId])
      expect(await workflowTasks(target, liveRun)).toEqual([{ kind: 'user', assignee: teammate, status: 'open' }])
      expect(await workflowTasks(source, liveRun)).toEqual([])
      expect(await target.query('SELECT status FROM core.workflow_runs WHERE tenant_id = $1 AND id = $2', [tenant, liveRun])).toEqual([{ status: 'waiting' }])
      const [emailTask] = await target.query('SELECT id FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2', [tenant, liveRun])
      const emailTaskId = v.string().parse(emailTask?.id)
      const mailOutbox = new Outbox(assigned, new EventCatalog())
      const mailConsumers = new EventConsumers()
      const delivered: { template: string; to: string; database: unknown; text: string | undefined }[] = []
      const mail = { consumers: mailConsumers, publicUrl: fileOrigin, render: await createFormEmailRenderer(),
        send: (async ({ transaction }, message) => {
          const [connected] = await transaction.query('SELECT current_database() AS database')
          delivered.push({ template: message.template, to: v.string().parse(message.to), database: connected?.database, text: message.content?.text })
        }) satisfies Parameters<typeof registerWorkflowMemberEmail>[0]['send'],
        content: reader }
      const memberMail = registerWorkflowMemberEmail(mail)
      const digestMail = registerWorkflowDigestDelivery(mail)
      const mailProcessor = new EventProcessor(mailOutbox, mailConsumers, undefined, primary)
      const memberRequest = () => mailOutbox.transaction({ tenantId: tenant, now: new Date(), requestId: 'assigned-member-mail', actor: { kind: 'system' } }, tx =>
        tx.emit('core.workflow.member_email_requested', { userId: teammate, notice: 'task_assigned' },
          { subject: { type: 'workflow_task', id: emailTaskId } }))
      const [primaryConnection] = await source.query('SELECT current_database() AS database')
      await source.query("UPDATE core.users SET preferences = jsonb_build_object('workflowEmail', true) WHERE id = $1", [teammate])
      try {
        expect(await mailProcessor.consume(memberMail.id, await memberRequest())).toBe('consumed')
        expect(delivered).toEqual([{ template: 'workflow-member', to: 'inbox-teammate@example.test', database: primaryConnection?.database,
          text: expect.stringContaining(fileOrigin + '/admin/forms/' + submissionForm + '/submissions?response=' + receipt.submissionId) }])
        await source.query("UPDATE core.users SET preferences = preferences || jsonb_build_object('workflowDailyDigest', true) WHERE id = $1", [teammate])
        expect(await mailProcessor.consume(memberMail.id, await memberRequest())).toBe('consumed')
        expect(delivered).toHaveLength(1)
        const [batch] = await target.query(`SELECT digest.id, digest.due_at AS "dueAt" FROM core.workflow_email_digests digest
          JOIN core.workflow_email_digest_items item ON item.tenant_id = digest.tenant_id AND item.digest_id = digest.id
          WHERE digest.tenant_id = $1 AND digest.user_id = $2 AND item.subject_id = $3`, [tenant, teammate, emailTaskId])
        const digest = v.strictObject({ id: v.string(), dueAt: v.date() }).parse(batch)
        expect(digest.dueAt.getUTCHours()).toBe(8)
        expect(await source.query('SELECT id FROM core.workflow_email_digests WHERE tenant_id = $1 AND user_id = $2', [tenant, teammate])).toEqual([])
        const staleDigest = newId('evt')
        await source.query('INSERT INTO core.workflow_email_digests (id,tenant_id,user_id,due_at) VALUES ($1,$2,$3,$4)',
          [staleDigest, tenant, teammate, digest.dueAt])
        const assignment = { tenantId: tenant, reference: workflowReference, primary }
        const targetSchedule = createWorkflowDigestDispatcher(assigned, mailOutbox, undefined, assignment)
        const sourceSchedule = createWorkflowDigestDispatcher(primary, new Outbox(primary, new EventCatalog()))
        const signal = AbortSignal.timeout(10_000)
        await Promise.all([sourceSchedule(digest.dueAt, signal), targetSchedule(digest.dueAt, signal), targetSchedule(digest.dueAt, signal)])
        expect(await source.query('SELECT requested_at FROM core.workflow_email_digests WHERE tenant_id = $1 AND id = $2', [tenant, staleDigest]))
          .toEqual([{ requested_at: null }])
        const dueEvent = await target.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.workflow.member_digest_requested'
          AND payload #>> '{subject,id}' = $2`, [tenant, digest.id])
        expect(dueEvent).toHaveLength(1)
        expect(await mailProcessor.consume(digestMail.id, dueEvent[0]?.payload)).toBe('consumed')
        expect(await mailProcessor.consume(digestMail.id, dueEvent[0]?.payload)).toBe('duplicate')
        expect(delivered.at(-1)).toMatchObject({ template: 'workflow-digest', to: 'inbox-teammate@example.test', database: primaryConnection?.database })
      } finally {
        await source.query("UPDATE core.users SET preferences = preferences - ARRAY['workflowEmail','workflowDailyDigest'] WHERE id = $1", [teammate])
      }
      const stepNotices = (db: DatabasePool, runId: string) => db.query(`SELECT user_id AS recipient, kind, data FROM core.notifications
        WHERE tenant_id = $1 AND data ->> 'runId' = $2`, [tenant, runId])
      const exerciseStepNotices = async (stepOutbox: Outbox) => {
        const stepProcessor = new EventProcessor(stepOutbox, mailConsumers, undefined, primary)
        registerWorkflowNotifications(mailConsumers, true, reader)
        const notifyWorkflow = newId('wfl')
        const notifyDefinition = { ...taskDefinition, start: 'st_notify',
          steps: { st_notify: { ...taskDefinition.steps.st_review, id: 'st_notify', type: 'workflow-core-steps/notify', config: {} } } }
        await target.query("INSERT INTO core.workflows (id,tenant_id,form_id,name,draft) VALUES ($1,$2,$3,'Notify team',$4::jsonb)",
          [notifyWorkflow, tenant, submissionForm, notifyDefinition])
        await target.query('INSERT INTO core.workflow_versions (tenant_id,workflow_id,version,definition,published_by) VALUES ($1,$2,1,$3::jsonb,$4)',
          [tenant, notifyWorkflow, notifyDefinition, actor])
        const runNoticeStep = async (channel: 'email' | 'in-app', expected = 'sent') => {
          const runId = newId('wfr')
          const state = { tokens: [{ id: 'tok_1', stepId: 'st_notify', status: 'active', enteredAt: assignmentAt }],
            forks: [], vars: {}, entries: 1, history: [] }
          await target.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
            VALUES ($1,$2,$3,1,$4,$1,'running',$5::jsonb)`, [runId, tenant, notifyWorkflow, receipt.submissionId, state])
          const runtime = createWorkflowRuntime({ outbox: stepOutbox, registries: kernel.registries,
            requiredAssignment: { tenantId: tenant, reference: workflowReference, primary }, assign: assignWorkflowTask,
            async invoke(input) {
              const accepted = await notifyWorkflowMembers(input, () => undefined, {
                channel, template: 'workflow', recipients: [{ kind: 'user', userId: teammate }, { kind: 'user', userId: teammate }],
              })
              return { complete: { outcome: accepted ? 'sent' : 'failed' } }
            },
          })
          const work = { kind: 'step', tenantId: tenant, runId, eventId: newId('evt'), occurredAt: assignmentAt,
            tokenId: 'tok_1', stepId: 'st_notify' } as const
          const signal = AbortSignal.timeout(10_000)
          await runtime(work, signal)
          await runtime(work, signal)
          expect(await target.query(`SELECT input #>> '{input,result,complete,outcome}' AS result
            FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2 AND input_key = 'enter:tok_1'`,
          [tenant, runId])).toEqual([{ result: expected }])
          return runId
        }
        const requestsFor = (runId: string, type: string) => target.query(`SELECT payload FROM core.outbox
          WHERE tenant_id = $1 AND type = $2 AND payload #>> '{subject,id}' = $3`, [tenant, type, runId])
        const inboxType = 'core.workflow.member_in_app_requested'
        const inboxConsumer = 'core.deliver-workflow-step-inbox'
        const inboxRun = await runNoticeStep('in-app')
        const inboxRequests = await requestsFor(inboxRun, inboxType)
        expect(inboxRequests).toHaveLength(1)
        expect(v.object({ data: v.unknown() }).parse(inboxRequests[0]?.payload).data).toEqual({ userId: teammate })
        await source.query("UPDATE core.users SET preferences = jsonb_build_object('workflowEmail', true) WHERE id = $1", [teammate])
        expect(await stepProcessor.consume(inboxConsumer, inboxRequests[0]?.payload)).toBe('consumed')
        expect(await stepProcessor.consume(inboxConsumer, inboxRequests[0]?.payload)).toBe('duplicate')
        expect(await requestsFor(inboxRun, 'core.workflow.member_email_requested')).toEqual([])
        expect(await stepNotices(target, inboxRun)).toEqual([{ recipient: teammate, kind: 'workflow_notice',
          data: { runId: inboxRun, formId: submissionForm, submissionId: receipt.submissionId } }])
        expect(await stepNotices(source, inboxRun)).toEqual([])
        const mutedRun = await runNoticeStep('in-app')
        await source.query("UPDATE core.users SET preferences = jsonb_build_object('workflowInApp', false, 'workflowEmail', true) WHERE id = $1", [teammate])
        try {
          expect(await stepProcessor.consume(inboxConsumer, (await requestsFor(mutedRun, inboxType))[0]?.payload)).toBe('consumed')
          expect(await stepNotices(target, mutedRun)).toEqual([])
          expect(await requestsFor(await runNoticeStep('in-app', 'failed'), inboxType)).toEqual([])
          const emailRun = await runNoticeStep('email')
          const emailRequests = await requestsFor(emailRun, 'core.workflow.member_email_requested')
          expect(emailRequests).toMatchObject([{ payload: { data: { userId: teammate, notice: 'workflow_notice' } } }])
          expect(await stepProcessor.consume(memberMail.id, emailRequests[0]?.payload)).toBe('consumed')
          expect(delivered.at(-1)).toMatchObject({ template: 'workflow-member', to: 'inbox-teammate@example.test',
            text: expect.stringContaining('/submissions?response=' + receipt.submissionId) })
        } finally {
          await source.query("UPDATE core.users SET preferences = preferences - ARRAY['workflowInApp','workflowEmail'] WHERE id = $1", [teammate])
        }
      }

      const staleRun = await prepareAssignment()
      try {
        await source.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [tenant])
        await runAssignment(staleRun)
        expect(await workflowTasks(target, staleRun)).toEqual([])
        expect(await target.query('SELECT processed_at FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = $2', [tenant, staleRun]))
          .toEqual([{ processed_at: null }])
      } finally { await source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenant, 'dedicated:' + workflowReference]) }

      return async () => {
        const targetConfig = targets?.[workflowReference] ?? expect.unreachable('Expected the target configuration')
        const assignedQueue = new PostgresJobQueue(targetConfig.platformUrl, () => {})
        const primaryUrl = process.env.WRONGFORM_TEST_PRIMARY_DATABASE ?? expect.unreachable('Expected the primary fixture URL')
        const platform = new URL(primaryUrl)
        platform.username = 'wrongform_platform'
        const primaryQueue = new PostgresJobQueue(platform.href, () => {})
        const workQueue = 'core.workflow.work'
        const startInput = async (id: string) => assignedQueue.send(workQueue, { kind: 'advance', tenantId: tenant, runId: id,
          inputKey: 'enter:tok_1', eventId: newId('evt'), occurredAt: assignmentAt }, { singletonKey: id })
        let opened = 0
        let closed = 0
        let rejectedTargets = 0
          const workerStages = new Set<unknown>()
        try {
          await assignedQueue.start()
          await assignedQueue.ensureQueue(workQueue)
          const cleanupQueue = 'core.exports.removeExpired'
          await assignedQueue.ensureQueue(cleanupQueue)
          await assignedQueue.configureCron(cleanupQueue, '0 5 * * *', 'core')
          const cleanupForm = newId('frm')
          const cleanupVersion = newId('fv')
          const oldSession = newId('rs')
          const liveSession = newId('rs')
          const cleanupSchema = emptySchema('en')
          for (const pool of [source, target]) {
            await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by,draft_rev)
              VALUES ($1,$2,$3,'maintenance-fixture','Maintenance fixture','draft',$4,$5,1005)`,
            [cleanupForm, tenant, workspace, cleanupSchema, actor])
            await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
              VALUES ($1,$2,$3,1,$4,'fixture','{}',3,$5)`, [cleanupVersion, tenant, cleanupForm, cleanupSchema, actor])
            await pool.query(`INSERT INTO core.form_ops (form_id,tenant_id,rev,op_id,tx_id,source,kind,payload,inverse,created_at)
              SELECT $1,$2,n,'cleanup-' || n, 'batch-' || CEIL(n / 2.0),'system','form.set','{}','[]',
                CASE WHEN n = 3 THEN now() ELSE now() - interval '31 days' END
              FROM generate_series(1,4) n`, [cleanupForm, tenant])
            await pool.query(`INSERT INTO core.respondent_sessions (id,tenant_id,form_id,form_version_id,link_id,token_hash,now_anchor,locale,started_at,expires_at)
              VALUES ($1,$3,$4,$5,$6,repeat('e',64),now() - interval '60 days','en',now() - interval '60 days',now() - interval '31 days'),
                ($2,$3,$4,$5,$6,repeat('f',64),now() - interval '60 days','en',now() - interval '60 days',now() + interval '1 day')`,
            [oldSession, liveSession, tenant, cleanupForm, cleanupVersion, 'lnk_public_' + cleanupForm])
            await pool.query(`INSERT INTO core.respondent_drafts (session_id,tenant_id,values,expires_at)
              VALUES ($1,$3,'{}',now() - interval '31 days'), ($2,$3,'{}',now() - interval '31 days')`, [oldSession, liveSession, tenant])
            await pool.query(`INSERT INTO core.respondent_verifications
              (session_id,tenant_id,channel,nonce,code_hash,recipient_ciphertext,key_version,issued_at,expires_at)
              SELECT session_id,tenant_id,'email',repeat('A',43),repeat('a',64),decode(repeat('00',40),'hex'),1,
                now() - interval '31 days 5 minutes',now() - interval '31 days'
              FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = ANY($2::text[])`, [tenant, [oldSession, liveSession]])
          }
          const storagePlugin = { id: 'storage-local', package: '@wrongform/plugin-storage-local', version: '0.1.0', trust: 'core' } as const
          await mkdir(join(runtimeDirectory, 'node_modules', '@wrongform'), { recursive: true })
          await symlink(fileURLToPath(new URL('../../../plugins/storage-local/', import.meta.url)),
            join(runtimeDirectory, 'node_modules', storagePlugin.package), 'junction')
          await writeFile(join(runtimeDirectory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1,
            plugins: { 'storage-local': { package: storagePlugin.package, version: storagePlugin.version, trust: storagePlugin.trust, permissions: [] } } }))
          async function seedUpload(session: string, complete: boolean) {
            const id = newId('upl')
            const file = newId('fil')
            const prefix = 't/' + tenant + '/2026/12/'
            const canonical = prefix + file
            const staged = prefix + id
            for (const pool of [source, target]) {
              await pool.query(`INSERT INTO core.files
                (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,respondent_session_id)
                VALUES ($1,$2,'local',$3,'Cleanup fixture','text/plain',4,
                  CASE WHEN $5 THEN repeat('a',64) END, CASE WHEN $5 THEN 'clean' ELSE 'uploading' END,'respondent_session',$4,$4)`,
              [file, tenant, canonical, session, complete])
              await pool.query(`INSERT INTO core.uploads (id,tenant_id,file_id,length,offset_bytes,owner_session_id,metadata,expires_at)
                VALUES ($1,$2,$3,4,$4,$5,'{}',now() - interval '25 hours')`, [id, tenant, file, complete ? 4 : 2, session])
            }
            const bytes = () => new Response('test').body ?? expect.unreachable('Missing fixture content')
            await storage.driver.put(canonical, bytes(), { mime: 'text/plain', size: 4 })
            await storage.driver.put(staged, bytes(), { mime: 'text/plain', size: 4 })
            return { id, file, canonical, staged }
          }
          const completedUpload = await seedUpload(liveSession, true)
          const expiredUpload = await seedUpload(oldSession, false)
          const activeUpload = await seedUpload(liveSession, false)
          const queued = await prepareAssignment()
          const endpoint = newId('whk')
          await target.query(`INSERT INTO core.webhooks (id,tenant_id,name,url,events,form_ids,status)
            VALUES ($1,$2,'Assigned webhook','https://receiver.example.test/events',ARRAY['form.published'],ARRAY[$3],'active')`,
          [endpoint, tenant, form])
          const documentProbe = newId('doc')
          const batchProbe = newId('dbt')
          const exportProbe = newId('exp')
          const [workflowEvent, batchEvent, webhookEvent, documentEvent, exportEvent, workflowWebhookEvent] = await primary.withTenant(tenant, authority => reader.write(tenant, authority, async tx => {
            const outbox = automaticOutbox.bind(tx, { tenantId: tenant, actor: { kind: 'system' }, requestId: 'target-worker-fixture', now: new Date() })
            return [await outbox.emit('core.workflow.advance_requested', { inputKey: 'enter:tok_1' }, { subject: { type: 'workflow_run', id: queued } }),
              await outbox.emit('core.document_bulk_requested', {}, { subject: { type: 'document_batch', id: batchProbe } }),
              await outbox.emit('form.published', { versionId: newId('fv'), version: 1, draftRev: 4 }, { subject: { type: 'form', id: form } }),
              await outbox.emit('core.document_render_requested', {}, { subject: { type: 'document', id: documentProbe } }),
              await outbox.emit('core.export_requested', {}, { subject: { type: 'export', id: exportProbe } }),
              await outbox.emit('core.workflow.webhook_requested', { runId: newId('wfr'), tokenId: 'tok_1' },
                { subject: { type: 'workflow_webhook_request', id: newId('dlv') } })] as const
          }))
          const server = await startConfiguredServer({
            config: { publicUrl: fileOrigin, mode: 'worker', database: { url: primaryUrl },
              databaseTargets: { ...targets, 'wrong-owner': targetConfig },
              storage: { default: 'local', localRoot: storageRoot }, masterKey: randomBytes(32).toString('base64'), plugins: [storagePlugin],
              maintenance: { pruneDraftHistory: true, pruneRespondentRecords: true, pruneOrphanUploads: true } },
            directory: runtimeDirectory, database: primary, installationPool: source, queue: primaryQueue, tenantContent: reader,
            corePackages: new Map([[storagePlugin.id, storagePlugin.package]]),
            subscribe: postgresOutboxSubscriber(platform.href), closeInfrastructure: () => primaryQueue.close(),
            assignedQueues: { driver: postgresDriver, subscribe: postgresOutboxSubscriber, queue(url) {
              const queue = new PostgresJobQueue(url, () => {})
              opened++
              return { ensureQueue: name => queue.ensureQueue(name), work: (name, handler) => queue.work(name, handler),
                configureCron: (...args) => queue.configureCron(...args),
                send: (...args) => queue.send(...args), enqueueBatch: (...args) => queue.enqueueBatch(...args),
                start: () => queue.start(), async close() { await queue.close(); closed++ } }
            } },
            hookLogger: { warn() {}, error(fields, message) {
              if (message.startsWith('Assigned ')) workerStages.add(fields.stage)
              if (message === 'Assigned workflow worker operation failed' && fields.stage === 'open') rejectedTargets++
            } },
          })
          try {
            await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'workflows:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
            try {
              await expect.poll(async () => ({
                stages: [...workerStages], opened, tasks: await workflowTasks(target, queued),
                dispatched: (await target.query('SELECT dispatched_at IS NOT NULL AS ready FROM core.outbox WHERE tenant_id = $1 AND id = $2',
                  [tenant, workflowEvent.id]))[0]?.ready,
                jobs: await target.query("SELECT name,state::text FROM pgboss.job WHERE data #>> '{event,id}' = $1 OR data->>'eventId' = $1 ORDER BY name", [workflowEvent.id]),
              }), { timeout: 12_000 }).toMatchObject({ dispatched: true, tasks: [{ kind: 'user', assignee: teammate, status: 'open' }] })
              const noticesForRun = (db: DatabasePool, runId: string) => db.query(`
                SELECT n.user_id AS recipient, n.kind, n.data ->> 'submissionId' AS response
                FROM core.notifications n JOIN core.workflow_tasks task
                  ON task.tenant_id = n.tenant_id AND task.id = n.data ->> 'taskId'
                WHERE n.tenant_id = $1 AND task.run_id = $2 ORDER BY n.kind`, [tenant, runId])
              await expect.poll(() => noticesForRun(target, queued), { timeout: 10_000 }).toEqual([
                { recipient: teammate, kind: 'task_assigned', response: receipt.submissionId },
              ])
              expect(await source.query(`SELECT n.id FROM core.notifications n
                JOIN core.outbox event ON event.tenant_id = n.tenant_id AND event.id = n.source_event_id
                WHERE n.tenant_id = $1 AND event.payload #>> '{data,runId}' = $2`, [tenant, queued])).toEqual([])
              expect(await target.query('SELECT id FROM core.users WHERE id = $1', [teammate])).toEqual([])
              const [newTask] = await target.query("SELECT id FROM core.workflow_tasks WHERE tenant_id = $1 AND run_id = $2", [tenant, queued])
              const noticeTask = v.string().parse(newTask?.id)
              const remind = async () => primary.withTenant(tenant, authority => reader.write(tenant, authority, async tx => {
                const outbox = automaticOutbox.bind(tx, { tenantId: tenant, actor: { kind: 'system' }, requestId: 'target-member-notice', now: new Date() })
                const event = await outbox.emit('workflow.task.reminded', { runId: queued, stepId: 'st_review', dueAt: new Date().toISOString() },
                  { subject: { type: 'workflow_task', id: noticeTask } })
                return event.id
              }))
              const consumedNotice = (eventId: string) => target.query(`SELECT status FROM core.event_deliveries
                WHERE tenant_id = $1 AND event_id = $2 AND consumer = 'core.notify-task-reminded'`, [tenant, eventId])
              const refreshSignals: string[] = []
              const unsubscribeNotices = await postgresRealtimeSubscriber(platform.href).notifications(payload => refreshSignals.push(payload), () => {})
              try {
                const reminder = await remind()
                await expect.poll(() => consumedNotice(reminder), { timeout: 10_000 }).toEqual([{ status: 'finished' }])
                await expect.poll(() => refreshSignals).toContain(tenant + ':' + teammate)
                await source.query("UPDATE core.users SET preferences = jsonb_build_object('workflowInApp', false) WHERE id = $1", [teammate])
                try {
                  const silent = await remind()
                  await expect.poll(() => consumedNotice(silent), { timeout: 10_000 }).toEqual([{ status: 'finished' }])
                  expect(await target.query('SELECT id FROM core.notifications WHERE tenant_id = $1 AND source_event_id = $2', [tenant, silent])).toEqual([])
                } finally {
                  await source.query("UPDATE core.users SET preferences = preferences - 'workflowInApp' WHERE id = $1", [teammate])
                }
                expect(await noticesForRun(target, queued)).toEqual([
                  { recipient: teammate, kind: 'task_assigned', response: receipt.submissionId },
                  { recipient: teammate, kind: 'task_reminded', response: receipt.submissionId },
                ])
              } finally { await unsubscribeNotices() }
              const extraNoticeEvents = await primary.withTenant(tenant, authority => reader.write(tenant, authority, async tx => {
                const outbox = automaticOutbox.bind(tx, { tenantId: tenant, actor: { kind: 'system' }, requestId: 'target-escalation-notice', now: new Date() })
                const failedNoticeRun = newId('wfr')
                await tx.query(`INSERT INTO core.workflow_runs (id,tenant_id,workflow_id,workflow_version,submission_id,trigger_key,status,state)
                  VALUES ($1,$2,$3,1,$4,'assigned-failed-notice','failed','{}')`, [failedNoticeRun, tenant, taskWorkflow, receipt.submissionId])
                return [
                  await outbox.emit('workflow.task.created', { runId: queued, stepId: 'st_review', reason: 'escalation' },
                    { subject: { type: 'workflow_task', id: noticeTask } }),
                  await outbox.emit('workflow.run.failed', { submissionId: receipt.submissionId, outcome: 'workflow.step_failed' },
                    { subject: { type: 'workflow_run', id: failedNoticeRun } }),
                ]
              }))
              const extraNotices = (db: DatabasePool) => db.query(`SELECT kind, user_id AS recipient FROM core.notifications
                WHERE tenant_id = $1 AND source_event_id = ANY($2::text[]) ORDER BY kind`, [tenant, extraNoticeEvents.map(event => event.id)])
              await expect.poll(() => extraNotices(target), { timeout: 10_000 }).toEqual([
                { kind: 'run_failed', recipient: actor }, { kind: 'task_escalated', recipient: teammate },
              ])
              expect(await extraNotices(source)).toEqual([])
              await withDedicatedDatabaseTarget(primary, workflowReference, targets, postgresDriver, async (_installation, database) => {
                await expect(database.withTenant(tenant, async tx => {
                  await tx.query("SELECT set_config('app.assigned_workflow_notices', $1, true)", [tenant])
                  await tx.query(`INSERT INTO core.notifications (id,tenant_id,user_id,kind,source_event_id,data)
                    VALUES ($1,$2,$3,'task_assigned',$4,'{}')`, [newId('ntf'), tenant, teammate, newId('evt')])
                })).rejects.toMatchObject({ code: '23503' })
              })
            } finally {
              await source.query("UPDATE core.roles SET permissions = array_remove(permissions, 'workflows:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
            }
            const maintenance = ['core.respondents.retention', 'core.retention.run']
            const scheduled = (db: DatabasePool) => db.query(`SELECT name, cron, timezone FROM pgboss.schedule
              WHERE name = ANY($1::text[]) ORDER BY name`, [maintenance])
            const schedules = maintenance.map((name, index) => ({ name, cron: index === 0 ? '0 4 * * *' : '0 3 * * *', timezone: 'UTC' }))
            expect(await scheduled(source)).toEqual(schedules)
            expect(await scheduled(target)).toEqual(schedules)
            const tickMaintenance = async (queue: PostgresJobQueue, db: DatabasePool, name: string) => {
              const id = await queue.send(name, { kind: 'cron' }, { singletonKey: 'fixture-' + name, retryLimit: 0 })
              expect(id).toBeTruthy()
              await expect.poll(async () => (await db.query('SELECT state FROM pgboss.job WHERE name = $1 AND id = $2', [name, id]))[0]?.state,
                { timeout: 8_000 }).toBe('completed')
            }
            for (const name of maintenance) await tickMaintenance(primaryQueue, source, name)
            for (const name of maintenance) await tickMaintenance(assignedQueue, target, name)
            const ops = (db: DatabasePool) => db.query('SELECT rev::int FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 ORDER BY rev', [tenant, cleanupForm])
            expect(await ops(source)).toEqual([1, 2, 3, 4].map(rev => ({ rev })))
            expect(await ops(target)).toEqual([3, 4].map(rev => ({ rev })))
            expect(await target.query('SELECT op_id FROM core.form_pruned_op_ids WHERE tenant_id = $1 AND form_id = $2 ORDER BY op_id', [tenant, cleanupForm]))
              .toEqual(['cleanup-1', 'cleanup-2'].map(op_id => ({ op_id })))
            for (const table of ['core.respondent_drafts', 'core.respondent_verifications'] as const) {
              const remaining = (db: DatabasePool) => db.query(`SELECT session_id FROM ${table} WHERE tenant_id = $1 AND session_id = ANY($2::text[]) ORDER BY session_id`,
                [tenant, [oldSession, liveSession]])
              expect(await remaining(source)).toEqual([oldSession, liveSession].sort().map(session_id => ({ session_id })))
              expect(await remaining(target)).toEqual([{ session_id: liveSession }])
            }
            expect(await target.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenant, oldSession])).toEqual([{ id: oldSession }])
            const uploadSchedules = [
              { name: 'core.files.removeCompletedStaging', cron: '*/15 * * * *', timezone: 'UTC' },
              { name: 'core.files.removeOrphanUploads', cron: '30 4 * * *', timezone: 'UTC' },
            ]
            const readUploadSchedules = (db: DatabasePool) => db.query(`SELECT name, cron, timezone FROM pgboss.schedule
              WHERE name = ANY($1::text[]) ORDER BY name`, [uploadSchedules.map(({ name }) => name)])
            expect(await readUploadSchedules(source)).toEqual(uploadSchedules)
            expect(await readUploadSchedules(target)).toEqual(uploadSchedules)
            const uploadState = (db: DatabasePool, id: string) => db.query(
              'SELECT staged_deleted_at FROM core.uploads WHERE tenant_id = $1 AND id = $2', [tenant, id])
            for (const { name } of uploadSchedules) await tickMaintenance(primaryQueue, source, name)
            for (const upload of [completedUpload, expiredUpload, activeUpload]) {
              expect(await uploadState(source, upload.id)).toEqual([{ staged_deleted_at: null }])
              expect(await storage.driver.head(upload.staged)).toEqual({ size: 4 })
              expect(await storage.driver.head(upload.canonical)).toEqual({ size: 4 })
            }
            for (const { name } of uploadSchedules) await tickMaintenance(assignedQueue, target, name)
            expect(await uploadState(target, completedUpload.id)).toEqual([{ staged_deleted_at: expect.any(Date) }])
            expect(await uploadState(target, expiredUpload.id)).toEqual([])
            expect(await uploadState(target, activeUpload.id)).toEqual([{ staged_deleted_at: null }])
            expect(await target.query('SELECT id FROM core.files WHERE tenant_id = $1 AND id = $2', [tenant, expiredUpload.file])).toEqual([])
            expect(await storage.driver.head(completedUpload.staged)).toBeNull()
            expect(await storage.driver.head(completedUpload.canonical)).toEqual({ size: 4 })
            expect(await storage.driver.head(expiredUpload.staged)).toBeNull()
            expect(await storage.driver.head(expiredUpload.canonical)).toBeNull()
            expect(await storage.driver.head(activeUpload.staged)).toEqual({ size: 4 })
            expect(await storage.driver.head(activeUpload.canonical)).toEqual({ size: 4 })
            const planned = (db: DatabasePool) => db.query(`SELECT status FROM core.webhook_deliveries
              WHERE tenant_id = $1 AND webhook_id = $2 AND event_id = $3`, [tenant, endpoint, webhookEvent.id])
            await expect.poll(() => planned(target), { timeout: 7_000 }).toEqual([{ status: 'pending' }])
            expect(await planned(source)).toEqual([])
            const documentJobs = (db: DatabasePool) => db.query(`SELECT state::text FROM pgboss.job
              WHERE name = 'core.documents.render' AND data->>'documentId' = $1`, [documentProbe])
            await expect.poll(() => documentJobs(target), { timeout: 7_000 }).toEqual([{ state: 'completed' }])
            expect(await documentJobs(source)).toEqual([])
            await expect.poll(() => target.query(`SELECT status FROM core.event_deliveries WHERE tenant_id = $1 AND event_id = $2
              AND consumer = 'core.request-document'`, [tenant, documentEvent.id])).toEqual([{ status: 'finished' }])
            expect(await workflowTasks(source, queued)).toEqual([])
            await expect.poll(() => target.query(`SELECT status FROM core.event_deliveries WHERE tenant_id = $1 AND event_id = $2
              AND consumer = 'core.queue-workflow-advance'`, [tenant, workflowEvent.id])).toEqual([{ status: 'finished' }])
            expect(await source.query('SELECT id FROM core.outbox WHERE tenant_id = $1 AND id = $2', [tenant, workflowEvent.id])).toEqual([])
            const batchJobs = (db: DatabasePool) => db.query(`SELECT state::text FROM pgboss.job
              WHERE name = 'core.document-batch.write' AND data->>'batchId' = $1`, [batchProbe])
            await expect.poll(() => batchJobs(target), { timeout: 7_000 }).toEqual([{ state: 'completed' }])
            expect(await batchJobs(source)).toEqual([])
            await expect.poll(() => target.query(`SELECT status FROM core.event_deliveries WHERE tenant_id = $1 AND event_id = $2
              AND consumer = 'core.request-document-batch'`, [tenant, batchEvent.id])).toEqual([{ status: 'finished' }])
            const exportJobs = (db: DatabasePool) => db.query(`SELECT state::text FROM pgboss.job
              WHERE name = 'core.exports.write' AND data->>'exportId' = $1`, [exportProbe])
            await expect.poll(() => exportJobs(target), { timeout: 7_000 }).toEqual([{ state: 'completed' }])
            expect(await exportJobs(source)).toEqual([])
            await expect.poll(() => target.query(`SELECT status FROM core.event_deliveries WHERE tenant_id = $1 AND event_id = $2
              AND consumer = 'core.request-export'`, [tenant, exportEvent.id])).toEqual([{ status: 'finished' }])
            const consumedWorkflowWebhook = (db: DatabasePool) => db.query(`SELECT status FROM core.event_deliveries
              WHERE tenant_id = $1 AND event_id = $2 AND consumer = 'core.deliver-workflow-webhook'`, [tenant, workflowWebhookEvent.id])
            await expect.poll(() => consumedWorkflowWebhook(target), { timeout: 7_000 }).toEqual([{ status: 'finished' }])
            expect(await consumedWorkflowWebhook(source)).toEqual([])
            expect(await target.query("SELECT name FROM pgboss.schedule WHERE name = $1 AND key = 'wrongform-core'", [cleanupQueue])).toEqual([])
            const scheduleQueue = 'core.exports.dispatchSchedules'
            expect(await target.query("SELECT cron, timezone FROM pgboss.schedule WHERE name = $1 AND key = 'wrongform-core'", [scheduleQueue]))
              .toEqual([{ cron: '* * * * *', timezone: 'UTC' }])
            const tick = await assignedQueue.send(scheduleQueue, { kind: 'cron' }, { singletonKey: 'fixture-schedule-tick' })
            await expect.poll(() => target.query('SELECT state::text FROM pgboss.job WHERE name = $1 AND id = $2',
              [scheduleQueue, tick]), { timeout: 7_000 }).toEqual([{ state: 'completed' }])
            await source.query("UPDATE core.tenants SET db_target = 'dedicated:wrong-owner' WHERE id = $1", [tenant])
            await expect.poll(() => closed, { timeout: 5_000 }).toBe(1)
            const heldJob = await startInput(await prepareAssignment())
            const jobState = async () => (await target.query('SELECT state::text FROM pgboss.job WHERE name = $1 AND id = $2', [workQueue, heldJob]))[0]?.state
            await expect.poll(() => rejectedTargets, { timeout: 5_000 }).toBeGreaterThan(0)
            expect(await jobState()).toBe('created')
            expect(opened).toBe(1)
            await source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenant, 'dedicated:' + workflowReference])
            await expect.poll(jobState, { timeout: 7_000 }).toBe('completed')
            await primary.withTenant(tenant, authority => reader.write(tenant, authority, async tx => {
              await automaticOutbox.bind(tx, { tenantId: tenant, actor: { kind: 'system' }, requestId: 'target-step-notice-worker', now: new Date() })
                .emit('core.workflow.member_in_app_requested', { userId: teammate }, { subject: { type: 'workflow_run', id: liveRun } })
            }))
            await expect.poll(() => stepNotices(target, liveRun), { timeout: 10_000 }).toEqual([
              { recipient: teammate, kind: 'workflow_notice',
                data: { runId: liveRun, formId: submissionForm, submissionId: receipt.submissionId } },
            ])
            expect(await stepNotices(source, liveRun)).toEqual([])
          } finally { await server.stop() }
          expect(closed).toBe(opened)
          await withDedicatedDatabaseTarget(primary, workflowReference, targets, postgresDriver, async (_installation, database) => {
            await exerciseStepNotices(new Outbox(database, new EventCatalog()))
          })
        } finally { await Promise.all([assignedQueue.close(), primaryQueue.close()]) }
      }
    })

    const [optionVersion, dataset, choice, providerField] = [newId('fv'), newId('ds'), newId('nd'), newId('nd')]
    const optionsSchema = {
      ...blank,
      pages: blank.pages.map(page => ({ ...page, children: [choice, providerField, field.id] })),
      nodes: {
        [choice]: { ...field, id: choice, key: 'city', type: fieldPlugin + '/choice', sensitive: false, props: {
          optionsSource: { kind: 'dataset', datasetKey: 'fixture_cities', valueColumn: 'code', labelColumn: 'label' },
        } },
        [providerField]: { ...field, id: providerField, key: 'location', type: fieldPlugin + '/choice', sensitive: false, props: {
          optionsSource: { kind: 'dataSource', id: fieldPlugin + '/locations', params: {} },
        } },
        [field.id]: { ...field, type: fieldPlugin + '/text', validations: [{ id: fieldPlugin + '/check', params: {} }] },
      },
    }
    const columns = [{ key: 'code', label: 'Code', type: 'string' }, { key: 'label', label: 'Label', type: 'string' }]
    await target.query(`INSERT INTO core.datasets (id,tenant_id,key,name,columns,row_key_column,active_version,row_count)
      VALUES ($2,$1,'fixture_cities','Cities',$3::text::jsonb,'code',1,1)`, [tenant, dataset, JSON.stringify(columns)])
    const datasetsPath = '/api/v1/datasets'
    expect((await get(datasetsPath)).status).toBe(403)
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'datasets:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    const datasetList = await get(datasetsPath)
    expect(datasetList.status).toBe(200)
    expect(await datasetList.json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: dataset, key: 'fixture_cities', name: 'Cities',
      columns, rowKeyColumn: 'code', activeVersion: 1, rowCount: 1, archivedAt: null })]) })
    const datasetRequest = (path: string, method: string, body?: string, headers?: Record<string, string>) =>
      app.fetch(new Request(fileOrigin + path, { method, headers: { cookie, 'x-wf-csrf': responseCsrf, ...headers }, ...(body !== undefined && { body }) }))
    const createDataset = () => datasetRequest(datasetsPath, 'POST', JSON.stringify({
      key: 'assigned_offices', name: 'Offices', columns, rowKeyColumn: 'code',
    }), { 'Content-Type': 'application/json', 'Idempotency-Key': 'assigned-dataset-create' })
    const createdDataset = await createDataset()
    expect(createdDataset.status).toBe(201)
    const offices = v.object({ id: v.string() }).parse(await createdDataset.json()).id
    expect(await (await createDataset()).json()).toMatchObject({ id: offices })
    const officesPath = datasetsPath + '/' + offices
    const datasetTag = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected the dataset revision')
    const importRows = (key = 'assigned-dataset-import') => datasetRequest(officesPath + '/rows?mode=replace', 'PUT', 'code,label\ntll,Tallinn', {
      'Content-Type': 'text/csv', 'If-Match': datasetTag(createdDataset), 'Idempotency-Key': key,
    })
    const importedRows = await importRows()
    expect(importedRows.status).toBe(200)
    expect(await importedRows.json()).toMatchObject({ activeVersion: 1, rowCount: 1 })
    expect(await (await importRows()).json()).toMatchObject({ id: offices, activeVersion: 1, rowCount: 1 })
    expect((await importRows('assigned-dataset-stale')).status).toBe(409)
    expect(await (await get(officesPath + '/rows')).json()).toEqual({
      items: [{ rowKey: 'tll', data: { code: 'tll', label: 'Tallinn' } }], version: 1, nextCursor: null,
    })
    expect((await datasetRequest(officesPath, 'DELETE', undefined, { 'If-Match': datasetTag(importedRows) })).status).toBe(204)
    const archivedDataset = await get(officesPath)
    expect(await archivedDataset.json()).toMatchObject({ archivedAt: expect.any(String) })
    const restoredDataset = await datasetRequest(officesPath, 'PATCH', '{"archived":false}', {
      'Content-Type': 'application/json', 'If-Match': datasetTag(archivedDataset),
    })
    expect(restoredDataset.status).toBe(200)
    expect(await restoredDataset.json()).toMatchObject({ archivedAt: null, activeVersion: 1 })
    expect((await get(officesPath, sharedCookie)).status).toBe(403)
    expect((await get(officesPath, cookie, application(missingTarget))).status).toBe(503)
    const datasetEvents = (pool: DatabasePool) => pool.query("SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2 ORDER BY type", [tenant, offices])
    expect(await datasetEvents(source)).toEqual([])
    expect(await datasetEvents(target)).toEqual([{ type: 'dataset.archived' }, { type: 'dataset.created' }, { type: 'dataset.imported' }, { type: 'dataset.restored' }])
    expect(await source.query('SELECT id FROM core.datasets WHERE tenant_id = $1 AND id = $2', [tenant, offices])).toEqual([])
    expect(await target.query('SELECT version FROM core.dataset_versions WHERE tenant_id = $1 AND dataset_id = $2', [tenant, offices])).toEqual([{ version: 1 }])
    await target.query('INSERT INTO core.dataset_versions (tenant_id,dataset_id,version,row_count) VALUES ($1,$2,1,1)', [tenant, dataset])
    await target.query(`INSERT INTO core.dataset_rows (tenant_id,dataset_id,version,row_key,data)
      VALUES ($1,$2,1,'target-city','{"code":"target-city","label":"Dedicated city"}')`, [tenant, dataset])
    await target.query(`INSERT INTO core.dataset_search (tenant_id,dataset_id,version,column_key,row_key,search_text)
      VALUES ($1,$2,1,'label','target-city','dedicated city')`, [tenant, dataset])
    await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,2,$4::jsonb,repeat('d',64),$6::jsonb,0,$5)`,
    [tenant, submissionForm, optionVersion, optionsSchema, actor, { [fieldPlugin]: '1.0.0' }])
    await target.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenant, submissionForm, optionVersion])
    const optionStart = await app.fetch(new Request(publicSessions, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WF-Form-Version': optionVersion },
      body: JSON.stringify({ link: { tenantSlug: organization?.slug, slug: 'target-only-submission' } }),
    }))
    expect(optionStart.status).toBe(201)
    const optionSession = await optionStart.json() as { sessionToken: string; bootstrap: { session: { id: string } } }
    const contribute = (path: string, body: object, token = optionSession.sessionToken) => app.fetch(new Request(
      publicSessions + '/' + optionSession.bootstrap.session.id + path, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }))
    const lookUpOptions = () => contribute('/data-sources/core/dataset', { path: ['city'], q: 'dedicated', values: {} })
    const lookUpProvider = () => contribute('/data-sources/' + fieldPlugin + '/locations', { path: ['location'], params: {} })
    const runValidator = () => contribute('/remote-validate', { path: ['request'], validatorId: fieldPlugin + '/check', params: {} })
    const options = await lookUpOptions()
    const optionRows: unknown = await options.json()
    expect({ status: options.status, options: optionRows }).toEqual({ status: 200, options: [{ value: 'target-city', label: { en: 'Dedicated city' } }] })
    expect(await (await lookUpProvider()).json()).toEqual([providerOption])
    expect(await (await runValidator()).json()).toEqual({ status: 'done', valid: true, data: { checked: true } })
    expect((await contribute('/data-sources/core/dataset', { path: ['city'], q: '', values: {} }, submitted.sessionToken)).status).toBe(401)
    await source.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenant, fieldPlugin])
    expect((await lookUpOptions()).status).toBe(503)
    expect((await lookUpProvider()).status).toBe(503)
    expect((await runValidator()).status).toBe(503)

    const [verificationForm, verificationVersion, emailNode] = [newId('frm'), newId('fv'), newId('nd')]
    const verificationSchema = { ...blank,
      pages: blank.pages.map(page => ({ ...page, children: [emailNode] })),
      nodes: { [emailNode]: { ...field, id: emailNode, key: 'contact_email', type: 'core-fields/email' } },
      settings: { ...blank.settings, verification: { email: { nodeKey: 'contact_email', requiredBeforeSubmit: true } } },
    }
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by,current_version_id)
      VALUES ($2,$1,$3,'target-only-verification','Dedicated contact verification','published',$4::jsonb,$5,$6)`,
    [tenant, verificationForm, workspace, verificationSchema, actor, verificationVersion])
    await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$4::jsonb,repeat('e',64),'{}',0,$5)`, [tenant, verificationForm, verificationVersion, verificationSchema, actor])
    const verificationStart = await app.fetch(new Request(publicSessions, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WF-Form-Version': verificationVersion },
      body: JSON.stringify({ link: { tenantSlug: organization?.slug, slug: 'target-only-verification' } }),
    }))
    expect(verificationStart.status).toBe(201)
    const verifySession = await verificationStart.json() as { sessionToken: string; bootstrap: { session: { id: string } } }
    const verifyId = verifySession.bootstrap.session.id
    const verificationUrl = publicSessions + '/' + verifyId + '/verify/email/'
    const verificationRequest = (step: 'start' | 'check', body: object) => app.fetch(new Request(verificationUrl + step, {
      method: 'POST', headers: { Authorization: 'Bearer ' + verifySession.sessionToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }))
    const value = 'contact-fixture@example.test'
    const startChallenge = () => verificationRequest('start', { value })
    const checkChallenge = (code: string) => verificationRequest('check', { code })
    const deliveryFailed = await startChallenge()
    expect({ status: deliveryFailed.status, count: verificationCodes.length }).toEqual({ status: 503, count: 1 })
    const failedCode = verificationCodes[0] ?? expect.unreachable('Expected the failed delivery')
    expect((await checkChallenge(failedCode)).status).toBe(422)
    expect(await target.query('SELECT closed_at FROM core.respondent_verifications WHERE tenant_id = $1 AND session_id = $2', [tenant, verifyId]))
      .toEqual([{ closed_at: expect.any(Date) }])
    verificationDeliveryFails = false
    expect((await startChallenge()).status).toBe(204)
    const code = verificationCodes[1] ?? expect.unreachable('Expected the new verification code')
    const incorrectCode = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
    expect((await checkChallenge(incorrectCode)).status).toBe(422)
    const pending = () => target.query('SELECT verification_failures, verified FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2',
      [tenant, verifyId])
    expect(await pending()).toEqual([{ verification_failures: 1, verified: {} }])
    await source.query('UPDATE core.encryption_keys SET retired_at = now() WHERE tenant_id = $1 AND retired_at IS NULL', [tenant])
    expect(await (await checkChallenge(code)).json()).toMatchObject({ code: 'encryption.key_unavailable' })
    expect(await pending()).toEqual([{ verification_failures: 1, verified: {} }])
    const contactKey = await primary.withTenant(tenant, async sql => {
      const { key, version } = await draftKeys.current(sql, tenant)
      key.fill(0)
      return version
    })
    expect(await (await checkChallenge(code)).json()).toMatchObject({ fieldKey: 'contact_email', value, verified: { email: value } })
    expect(await (await reopen(verifyId, verifySession.sessionToken)).json()).toMatchObject({ verified: { email: value }, lockedKeys: ['contact_email'] })
    expect(await pending()).toEqual([{ verification_failures: 1, verified: { email: { keyVersion: contactKey, ciphertext: expect.any(String) } } }])
    expect(await source.query('SELECT session_id FROM core.respondent_verifications WHERE tenant_id = $1 AND session_id = $2', [tenant, verifyId])).toEqual([])

    const [uploadForm, uploadVersion, uploadNode, protectedUploadNode] = [newId('frm'), newId('fv'), newId('nd'), newId('nd')]
    const attachment = { ...field, type: 'core-fields/file', props: { maxFiles: 2, maxSizeMb: 1 } }
    const uploadSchema = { ...blank, pages: blank.pages.map(page => ({ ...page, children: [uploadNode, protectedUploadNode] })),
      nodes: {
        [uploadNode]: { ...attachment, id: uploadNode, key: 'attachment', sensitive: false },
        [protectedUploadNode]: { ...attachment, id: protectedUploadNode, key: 'private_attachment', sensitive: true },
      },
    }
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by,current_version_id)
      VALUES ($2,$1,$3,'target-only-upload','Dedicated upload','published',$4::jsonb,$5,$6)`,
    [tenant, uploadForm, workspace, uploadSchema, actor, uploadVersion])
    await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$4::jsonb,repeat('f',64),'{}',0,$5)`, [tenant, uploadForm, uploadVersion, uploadSchema, actor])
    const uploadStart = await app.fetch(new Request(publicSessions, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WF-Form-Version': uploadVersion },
      body: JSON.stringify({ link: { tenantSlug: organization?.slug, slug: 'target-only-upload' } }),
    }))
    expect(uploadStart.status).toBe(201)
    const uploadSession = await uploadStart.json() as { sessionToken: string; bootstrap: { session: { id: string } } }
    const uploadBytes = 'A synthetic attachment stored by the assigned database.'
    const metadata = (fieldKey: string) => Object.entries({ fieldKey, name: 'fixture.txt', mime: 'text/plain' })
      .map(([key, text]) => key + ' ' + Buffer.from(text).toString('base64')).join(',')
    const uploadHeaders = { Authorization: 'Bearer ' + uploadSession.sessionToken, 'Tus-Resumable': '1.0.0' }
    const reserve = (fieldKey: string) => app.fetch(new Request(fileOrigin + '/api/public/v1/uploads', { method: 'POST',
      headers: { ...uploadHeaders, 'Upload-Length': String(uploadBytes.length), 'Upload-Metadata': metadata(fieldKey) },
    }))
    const retainedBytes = async (database: DatabasePool) => {
      const [row] = await database.query('SELECT retained_bytes::float8 AS bytes FROM core.file_storage_usage WHERE tenant_id = $1', [tenant])
      return v.number().parse(row?.bytes ?? 0)
    }
    const activeReservations = async () => {
      const [row] = await target.query(`SELECT COALESCE(sum(u.length), 0)::float8 AS bytes FROM core.uploads u
        JOIN core.files f ON f.tenant_id = u.tenant_id AND f.id = u.file_id
        WHERE u.tenant_id = $1 AND u.expires_at > statement_timestamp() AND f.status = 'uploading'`, [tenant])
      return v.number().parse(row?.bytes)
    }
    const setStorageLimit = (limit: number) => source.query(`UPDATE core.plans SET limits = limits || jsonb_build_object('storageBytes', $2::bigint)
      WHERE id = $1`, [beforeUsage.planId, limit])
    const targetBytes = await retainedBytes(target)
    const primaryBytes = await retainedBytes(source)
    const reservedBytes = await activeReservations()
    const uploadLimit = targetBytes + reservedBytes + uploadBytes.length
    await setStorageLimit(uploadLimit - 1)
    const deniedReservation = await reserve('attachment')
    expect(deniedReservation.status).toBe(402)
    expect(await deniedReservation.json()).toMatchObject({ code: 'quota.storage' })
    await setStorageLimit(uploadLimit)
    const reservedUpload = await reserve('attachment')
    expect(reservedUpload.status).toBe(201)
    const uploadPath = new URL(reservedUpload.headers.get('Location') ?? expect.unreachable('Expected the upload location'), fileOrigin)
    const head = (token = uploadSession.sessionToken) => app.fetch(new Request(uploadPath, {
      method: 'HEAD', headers: { ...uploadHeaders, Authorization: 'Bearer ' + token },
    }))
    expect((await head()).headers.get('Upload-Offset')).toBe('0')
    expect((await head(verifySession.sessionToken)).status).toBe(404)
    const append = (offset: number, body: string, url = uploadPath) => app.fetch(new Request(url, {
      method: 'PATCH', headers: { ...uploadHeaders, 'Upload-Offset': String(offset), 'Content-Length': String(body.length),
        'Content-Type': 'application/offset+octet-stream' }, body,
    }))
    const firstChunk = await append(0, uploadBytes.slice(0, 7))
    expect({ status: firstChunk.status, offset: firstChunk.headers.get('Upload-Offset') }).toEqual({ status: 204, offset: '7' })
    expect((await head()).headers.get('Upload-Offset')).toBe('7')
    const lastChunk = await append(7, uploadBytes.slice(7))
    expect({ status: lastChunk.status, fileStatus: lastChunk.headers.get('X-WF-File-Status') }).toEqual({ status: 204, fileStatus: 'clean' })
    expect(await retainedBytes(target)).toBe(targetBytes + uploadBytes.length)
    expect(await retainedBytes(source)).toBe(primaryBytes)
    expect(await activeReservations()).toBe(reservedBytes)
    const deniedAfterCompletion = await reserve('attachment')
    expect(deniedAfterCompletion.status).toBe(402)
    expect(await deniedAfterCompletion.json()).toMatchObject({ code: 'quota.storage' })
    await restorePlan()
    const fileId = lastChunk.headers.get('X-WF-File-Id') ?? expect.unreachable('Expected the completed file id')
    const uploadId = uploadPath.pathname.split('/').at(-1) ?? expect.unreachable('Expected the upload id')
    expect(await source.query('SELECT id FROM core.uploads WHERE tenant_id = $1 AND id = $2', [tenant, uploadId])).toEqual([])
    expect(await target.query('SELECT file_id, staged_deleted_at FROM core.uploads WHERE tenant_id = $1 AND id = $2', [tenant, uploadId]))
      .toEqual([{ file_id: fileId, staged_deleted_at: expect.any(Date) }])
    const fileLink = await app.fetch(new Request(publicSessions + '/' + uploadSession.bootstrap.session.id + '/attachments/' + fileId + '/url', {
      headers: { Authorization: 'Bearer ' + uploadSession.sessionToken },
    }))
    expect(fileLink.status).toBe(200)
    const signed = v.object({ url: v.string() }).parse(await fileLink.json())
    const download = await app.fetch(new Request(signed.url))
    expect(download.status).toBe(200)
    expect(await download.text()).toBe(uploadBytes)
    expect(await target.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2 ORDER BY type`, [tenant, fileId]))
      .toEqual([{ type: 'file.accepted' }, { type: 'file.uploaded' }])
    await source.query('UPDATE core.encryption_keys SET retired_at = now() WHERE tenant_id = $1 AND retired_at IS NULL', [tenant])
    expect(await (await reserve('private_attachment')).json()).toMatchObject({ code: 'encryption.key_unavailable' })
    expect(await target.query('SELECT id FROM core.uploads WHERE tenant_id = $1 AND owner_session_id = $2',
      [tenant, uploadSession.bootstrap.session.id])).toEqual([{ id: uploadId }])
    const attachmentKey = await primary.withTenant(tenant, async sql => {
      const { key, version } = await draftKeys.current(sql, tenant)
      key.fill(0)
      return version
    })
    const protectedUpload = await reserve('private_attachment')
    expect(await protectedUpload.json().catch(() => undefined) ?? protectedUpload.status).toBe(201)
    const protectedPath = new URL(protectedUpload.headers.get('Location') ?? expect.unreachable('Expected the protected upload'), fileOrigin)
    expect((await append(0, uploadBytes.slice(0, 7), protectedPath)).status).toBe(204)
    await source.query('UPDATE core.encryption_keys SET retired_at = now() WHERE tenant_id = $1 AND version = $2', [tenant, attachmentKey])
    expect(await (await append(7, uploadBytes.slice(7), protectedPath)).json()).toMatchObject({ code: 'encryption.key_unavailable' })
    expect((await app.fetch(new Request(protectedPath, { method: 'HEAD', headers: uploadHeaders }))).headers.get('Upload-Offset')).toBe('7')
    await source.query('UPDATE core.encryption_keys SET retired_at = NULL WHERE tenant_id = $1 AND version = $2', [tenant, attachmentKey])
    const protectedComplete = await append(7, uploadBytes.slice(7), protectedPath)
    expect(await protectedComplete.json().catch(() => undefined) ?? protectedComplete.status).toBe(204)
    const protectedId = protectedComplete.headers.get('X-WF-File-Id') ?? expect.unreachable('Expected the protected file id')
    const [ciphertext] = await target.query('SELECT storage_key, content_key_version FROM core.files WHERE tenant_id = $1 AND id = $2', [tenant, protectedId])
    expect(ciphertext).toMatchObject({ content_key_version: attachmentKey })
    const stored = await storage.driver.get(v.string().parse(ciphertext?.storage_key))
    expect((await new Response(stored).text())).not.toContain(uploadBytes)
    expect(await target.query('SELECT version FROM core.file_key_references WHERE tenant_id = $1 AND version = $2', [tenant, attachmentKey]))
      .toEqual([{ version: attachmentKey }])
    expect(await target.query('SELECT version FROM core.encryption_keys WHERE tenant_id = $1', [tenant])).toEqual([])
    expect(await source.query('SELECT id FROM core.files WHERE tenant_id = $1 AND id = $2', [tenant, protectedId])).toEqual([])
    const protectedGrant = await app.fetch(new Request(publicSessions + '/' + uploadSession.bootstrap.session.id + '/attachments/' + protectedId + '/url', {
      headers: { Authorization: 'Bearer ' + uploadSession.sessionToken },
    }))
    expect(protectedGrant.status).toBe(200)
    const protectedLink = v.object({ url: v.string() }).parse(await protectedGrant.json())
    const protectedDownload = await app.fetch(new Request(protectedLink.url))
    expect(protectedDownload.status).toBe(200)
    expect(await protectedDownload.text()).toBe(uploadBytes)
    const mediaId = newId('fil')
    const jpeg = Uint8Array.of(255, 216, 255, 217)
    const mediaKey = `t/${tenant}/2026/12/${mediaId}`
    await storage.driver.put(mediaKey, new Response(jpeg).body ?? expect.unreachable('Expected fixture media bytes'),
      { size: jpeg.length, mime: 'image/jpeg' })
    await target.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,media_workspace_id)
      VALUES ($2,$1,'local',$3,'published.jpg','image/jpeg',$4,$5,'clean','form_media',$6,$6)`,
    [tenant, mediaId, mediaKey, jpeg.length, createHash('sha256').update(jpeg).digest('hex'), workspace])
    await target.query('INSERT INTO core.form_version_media (tenant_id,form_id,version_id,file_id) VALUES ($1,$2,$3,$4)',
      [tenant, uploadForm, uploadVersion, mediaId])
    const mediaLink = await app.fetch(new Request(publicSessions + '/' + uploadSession.bootstrap.session.id + '/media/' + mediaId + '/url', {
      headers: { Authorization: 'Bearer ' + uploadSession.sessionToken },
    }))
    expect(mediaLink.status).toBe(200)
    const media = v.object({ url: v.string() }).parse(await mediaLink.json())
    const mediaDownload = await app.fetch(new Request(media.url))
    expect(mediaDownload.status).toBe(200)
    expect(new Uint8Array(await mediaDownload.arrayBuffer())).toEqual(jpeg)
    const streamMedia = (id: string, token: string) => app.fetch(new Request(publicSessions + '/' + id + '/media/' + mediaId + '/url', {
      headers: { Authorization: 'Bearer ' + token, 'X-WF-Media-Transport': 'stream' },
    }))
    const directMedia = await streamMedia(uploadSession.bootstrap.session.id, uploadSession.sessionToken)
    expect(directMedia.status).toBe(200)
    expect(new Uint8Array(await directMedia.arrayBuffer())).toEqual(jpeg)
    expect((await streamMedia(verifyId, verifySession.sessionToken)).status).toBe(404)
    expect((await app.fetch(new Request(publicSessions + '/' + verifyId + '/media/' + mediaId + '/url', {
      headers: { Authorization: 'Bearer ' + verifySession.sessionToken },
    }))).status).toBe(404)

    expect((await visit(`/f/${String(sharedOrganization?.slug)}/target-only-link`)).status).toBe(404)
    await target.query("UPDATE core.access_links SET status = 'paused' WHERE tenant_id = $1 AND form_id = $2 AND kind = 'public'", [tenant, form])
    expect((await visit(targetPath)).status).toBe(410)
    expect(await (await get('/api/v1/forms?q=Routing%20fixture')).json()).toMatchObject({ items: [{ id: form, title: 'Routing fixture dedicated' }] })
    expect(await (await get('/api/v1/forms/' + sharedForm, sharedCookie)).json()).toMatchObject({ title: 'Routing fixture shared' })
    expect(await (await get('/api/v1/forms/' + sharedForm + '/draft', sharedCookie)).json()).toMatchObject({ rev: 0 })
    const createEditorForm = (url: string, title: string, key: string, from?: object, server = app) => {
      const csrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
      return server.fetch(new Request('https://wrongform.example.test' + url, {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrf, 'Idempotency-Key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, workspaceId: workspace, ...(from && { from }) }),
      }))
    }
    const createOnTarget = () => createEditorForm('/api/v1/forms', 'Dedicated blank form', 'dedicated-create-blank')
    const blanks = await Promise.all([createOnTarget(), createOnTarget()])
    const blankRecords: unknown[] = await Promise.all(blanks.map(result => result.json()))
    expect(blanks.map(result => result.status), JSON.stringify(blankRecords)).toEqual([201, 201])
    expect(blankRecords[0]).toEqual(blankRecords[1])
    const blankRecord = v.object({ id: v.string() }).parse(blankRecords[0])
    const newDraftPath = (id: string) => '/api/v1/forms/' + id + '/draft'
    const blankRead = await get(newDraftPath(blankRecord.id))
    expect({ status: blankRead.status, draft: await blankRead.json() }).toMatchObject({ status: 200, draft: { rev: 0 } })
    const systemTemplate = 'tpl_system_routing_proof_en'
    const tenantTemplate = 'tpl_routing_proof'
    const systemSchema = { ...blank, print: { ...blank.print, showQr: true } }
    const tenantSchema = emptySchema('tr')
    await source.query(`INSERT INTO core.templates (id,tenant_id,name,category,locale,schema)
      VALUES ($1,NULL,'Installation fixture','general','en',$3::jsonb),($2,$4,'Source fixture','general','en',$5::jsonb)`,
    [systemTemplate, tenantTemplate, systemSchema, tenant, blank])
    await target.query(`INSERT INTO core.templates (id,tenant_id,name,category,locale,schema)
      VALUES ($1,$2,'Dedicated fixture','general','tr',$3::jsonb)`, [tenantTemplate, tenant, tenantSchema])
    const fromTemplate = async (id: string, key: string) => {
      const response = await createEditorForm('/api/v1/forms', 'Dedicated template form', key, { templateId: id })
      expect(response.status).toBe(201)
      return v.object({ id: v.string() }).parse(await response.json()).id
    }
    const [systemForm, tenantForm] = [
      await fromTemplate(systemTemplate, 'dedicated-create-system-template'),
      await fromTemplate(tenantTemplate, 'dedicated-create-tenant-template'),
    ]
    expect(await (await get(newDraftPath(systemForm))).json()).toMatchObject({ rev: 0, schema: systemSchema })
    expect(await (await get(newDraftPath(tenantForm))).json()).toMatchObject({ rev: 0, schema: tenantSchema })
    const duplicate = await createEditorForm(path + '/duplicate', 'Dedicated duplicated form', 'dedicated-create-duplicate')
    expect(duplicate.status).toBe(201)
    const duplicateId = v.object({ id: v.string() }).parse(await duplicate.json()).id
    expect(await (await get(newDraftPath(duplicateId))).json()).toMatchObject({ rev: 0, schema: updatedDraft })
    const createdIds = [blankRecord.id, systemForm, tenantForm, duplicateId]
    expect(await source.query('SELECT id FROM core.forms WHERE tenant_id = $1 AND id = ANY($2::text[])', [tenant, createdIds])).toEqual([])
    expect(await target.query(`SELECT count(*)::int AS count FROM core.outbox WHERE tenant_id = $1 AND type = 'form.created'
      AND payload #>> '{subject,id}' = ANY($2::text[])`, [tenant, createdIds])).toEqual([{ count: createdIds.length }])
    expect((await createEditorForm('/api/v1/forms', 'Missing placement', 'dedicated-create-unavailable', undefined, application(missingTarget))).status).toBe(503)

    expect(await (await get(path + '/draft')).json()).toMatchObject({ rev: 1, schema: { print: { showQr: true } } })
    expect(await (await get(path + '/ops?sinceRev=0')).json()).toMatchObject({ rev: 1, items: [{ rev: 1, opId: operationId, op: operation }] })
    const resync = await get(path + '/ops?sinceRev=2')
    expect(resync.status).toBe(409)
    expect(await resync.json()).toMatchObject({ code: 'conflict.resync_required' })
    expect(await (await get(path + '/versions')).json()).toMatchObject({
      items: [{ id: secondVersion, version: 2, current: true }, { id: firstVersion, version: 1, current: false }], nextCursor: null,
    })
    expect(await (await get(path + '/versions/' + secondVersion)).json()).toMatchObject({ id: secondVersion, schema: updatedDraft })
    expect(await (await get(path + '/versions/' + firstVersion + '/diff/' + secondVersion)).json())
      .toMatchObject({ before: 1, after: 2, changes: { settings: [['print', 'showQr']] } })
    const editDraft = (suffix: '/ops' | '/restore', body: object, key: string, session = cookie, server = app) => {
      const csrf = session.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
      return server.fetch(new Request('https://wrongform.example.test' + path + suffix, {
        method: 'POST', headers: { cookie: session, 'x-wf-csrf': csrf, 'Idempotency-Key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }))
    }
    const editOperation = newId('op')
    const draftEdit = { baseRev: 1, tx: { txId: newId('tx'), source: 'user',
      ops: [{ opId: editOperation, op: { ...operation, value: false } }] } }
    const editSaved = await editDraft('/ops', draftEdit, 'dedicated-editor-command')
    const editReceipt: unknown = await editSaved.json()
    expect({ status: editSaved.status, receipt: editReceipt }).toMatchObject({ status: 200, receipt: { rev: 2, applied: [{ opId: editOperation }] } })
    expect(await (await editDraft('/ops', draftEdit, 'dedicated-editor-command')).json()).toEqual(editReceipt)
    expect((await editDraft('/ops', draftEdit, 'other-editor-command', sharedCookie)).status).toBe(404)
    expect((await editDraft('/ops', draftEdit, 'other-editor-command', cookie, application(missingTarget))).status).toBe(503)
    expect(await (await get(path + '/draft')).json()).toMatchObject({ rev: 2, schema: { print: { showQr: false } } })
    const restoreBody = { versionId: secondVersion, expectedDraftRev: 2 }
    const restore = await editDraft('/restore', restoreBody, 'dedicated-editor-restore')
    const restoreReceipt: unknown = await restore.json()
    expect({ status: restore.status, receipt: restoreReceipt }).toEqual({ status: 200, receipt: { rev: 3, restored: true } })
    expect(await (await editDraft('/restore', restoreBody, 'dedicated-editor-restore')).json()).toEqual(restoreReceipt)
    expect((await editDraft('/restore', restoreBody, 'stale-editor-restore')).status).toBe(409)
    expect(await (await get(path + '/draft')).json()).toMatchObject({ rev: 3, schema: { print: { showQr: true } } })
    expect(await source.query('SELECT draft_rev::int AS rev FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenant, form])).toEqual([{ rev: 0 }])
    expect(await source.query('SELECT rev FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2', [tenant, form])).toEqual([])
    expect(await target.query('SELECT rev::int AS rev FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 ORDER BY rev', [tenant, form]))
      .toEqual([{ rev: 1 }, { rev: 2 }, { rev: 3 }])
    expect(await target.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND type = 'form.version_restored'
      AND payload #>> '{subject,id}' = $2`, [tenant, form])).toEqual([{ type: 'form.version_restored' }])

    const formToPublish = newId('frm')
    const publishDraft = { ...blank, pages: blank.pages.map(page => ({ ...page, children: [choice] })), nodes: {
      [choice]: { ...field, id: choice, key: 'city', type: fieldPlugin + '/choice', sensitive: false, props: {
        optionsSource: { kind: 'dataset', datasetKey: 'fixture_cities', valueColumn: 'code', labelColumn: 'label' },
      } },
    } }
    await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($2,$1,$3,'target-only-publication','Dedicated publication','draft',$4::jsonb,$5)`,
    [tenant, formToPublish, workspace, publishDraft, actor])
    const publishPath = `/f/${String(organization?.slug)}/target-only-publication`
    expect((await visit(publishPath)).status).toBe(410)
    const publishDraftRequest = () => {
      const csrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
      return app.fetch(new Request('https://wrongform.example.test/api/v1/forms/' + formToPublish + '/publish', {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrf, 'Idempotency-Key': 'dedicated-editor-publication', 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedDraftRev: 0 }),
      }))
    }
    const disabledPublication = await publishDraftRequest()
    expect(disabledPublication.status).toBe(422)
    await source.query('UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = $2', [tenant, fieldPlugin])
    const published = await Promise.all([publishDraftRequest(), publishDraftRequest()])
    const records: unknown[] = await Promise.all(published.map(record => record.json()))
    expect({ statuses: published.map(record => record.status), records }).toMatchObject({
      statuses: [201, 201], records: [{ formId: formToPublish, version: 1, pluginLock: { [fieldPlugin]: '1.0.0' } },
        { formId: formToPublish, version: 1 }],
    })
    expect(records[0]).toEqual(records[1])
    const publication = v.object({ id: v.string() }).parse(records[0])
    const publicationRows = (pool: DatabasePool) => pool.query('SELECT id FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2', [tenant, formToPublish])
    expect(await publicationRows(source)).toEqual([])
    expect(await publicationRows(target)).toEqual([{ id: publication.id }])
    expect(await target.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND type = 'form.published'
      AND payload #>> '{subject,id}' = $2`, [tenant, formToPublish])).toEqual([{ type: 'form.published' }])
    expect((await visit(publishPath)).status).toBe(200)
    const onNewPublication = await app.fetch(new Request(publicSessions, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WF-Form-Version': publication.id },
      body: JSON.stringify({ link: { tenantSlug: organization?.slug, slug: 'target-only-publication' } }),
    }))
    expect(onNewPublication.status).toBe(201)
    expect(await onNewPublication.json()).toMatchObject({ bootstrap: { form: { versionId: publication.id } } })

    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'workspaces:manage') WHERE tenant_id = $1 AND id = $2",
      [tenant, role])
    const workspaceSettings = '/api/v1/workspaces'
    const workspaceRequest = (path: string, method: string, body?: object, headers?: Record<string, string>) =>
      app.fetch(new Request(fileOrigin + path, { method, headers: { cookie, 'x-wf-csrf': builderCsrf, ...headers,
        ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) }))
    const readWorkspaceId = v.object({ id: v.string() })
    const newWorkspace = async (parentId: string, name: string) => {
      const response = await workspaceRequest(workspaceSettings, 'POST', { parentId, name })
      expect(response.status).toBe(201)
      return readWorkspaceId.parse(await response.json()).id
    }
    const canonicalParent = await newWorkspace(workspace, 'Assigned parent')
    const canonicalLeaf = await newWorkspace(canonicalParent, 'Assigned leaf')
    const canonicalDestination = await newWorkspace(canonicalParent, 'Assigned destination')
    const workspaceFixtureGrant = newId('wsg')
    await source.query(`UPDATE core.roles SET permissions = array_remove(array_remove(permissions, 'forms:create'), 'forms:read')
      WHERE tenant_id = $1 AND id = $2`, [tenant, role])
    await source.query(`INSERT INTO core.workspace_grants (id,tenant_id,workspace_id,principal_type,principal_id,permissions)
      VALUES ($3,$1,$2,'role',$4,ARRAY['forms:read','forms:create','forms:edit'])`, [tenant, workspace, workspaceFixtureGrant, role])
    const selectedWorkspaces = await get('/api/v1/forms/workspace-options?limit=200')
    expect(selectedWorkspaces.status).toBe(200)
    expect(await selectedWorkspaces.json()).toMatchObject({ items: expect.arrayContaining([
      { id: canonicalLeaf, name: 'Assigned leaf' }, { id: canonicalDestination, name: 'Assigned destination' },
    ]) })
    expect(await (await get('/api/v1/forms/readable-workspaces?limit=200')).json()).toMatchObject({ items: expect.arrayContaining([
      { id: canonicalLeaf, name: 'Assigned leaf', parentId: canonicalParent },
    ]) })
    const emptyWorkspace = await get('/api/v1/forms?workspaceId=' + canonicalLeaf)
    expect(emptyWorkspace.status).toBe(200)
    expect(await emptyWorkspace.json()).toEqual({ items: [], nextCursor: null })
    const liveForms = 'SELECT count(*)::int AS count FROM core.forms WHERE tenant_id = $1 AND deleted_at IS NULL'
    const primaryForms = await source.query(liveForms, [tenant])
    const beforeForms = organizationUsage.parse(await (await get(usagePath)).json()).usage.forms
    expect(await target.query(liveForms, [tenant])).toEqual([{ count: beforeForms }])
    const formLimit = beforeForms + 2
    await source.query("UPDATE core.plans SET limits = limits || jsonb_build_object('forms', $2::bigint) WHERE id = $1", [beforeUsage.planId, formLimit])
    const createInWorkspace = (workspaceId: string) => workspaceRequest('/api/v1/forms', 'POST',
      { title: 'Workspace placement fixture', workspaceId }, { 'Idempotency-Key': 'assigned-workspace-form' })
    const leafForm = await createInWorkspace(canonicalLeaf)
    expect(leafForm.status).toBe(201)
    const leafFormId = readWorkspaceId.parse(await leafForm.json()).id
    expect(readWorkspaceId.parse(await (await createInWorkspace(canonicalLeaf)).json()).id).toBe(leafFormId)
    const revision = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected the resource revision')
    const movedForm = await workspaceRequest('/api/v1/forms/' + leafFormId, 'PATCH', { workspaceId: canonicalDestination }, { 'If-Match': revision(leafForm) })
    expect(movedForm.status).toBe(200)
    const copiedForm = await workspaceRequest('/api/v1/forms/' + leafFormId + '/duplicate', 'POST',
      { title: 'Workspace placement copy', workspaceId: canonicalDestination })
    expect(copiedForm.status).toBe(201)
    const copiedFormId = readWorkspaceId.parse(await copiedForm.json()).id
    const rejectedCopy = await workspaceRequest('/api/v1/forms/' + leafFormId + '/duplicate', 'POST',
      { title: 'Workspace over capacity', workspaceId: canonicalDestination })
    expect(rejectedCopy.status).toBe(402)
    expect(await rejectedCopy.json()).toMatchObject({ code: 'quota.forms' })
    expect(await (await get(usagePath)).json()).toMatchObject({ usage: { forms: formLimit }, limits: { forms: formLimit } })
    expect(await source.query(liveForms, [tenant])).toEqual(primaryForms)
    await restorePlan()
    const archiveWorkspace = async (id: string) => {
      const detail = workspaceSettings + '/' + id
      return workspaceRequest(detail, 'DELETE', undefined, { 'If-Match': revision(await get(detail)) })
    }
    const blockedArchive = await archiveWorkspace(canonicalDestination)
    expect(blockedArchive.status).toBe(409)
    expect(await blockedArchive.json()).toMatchObject({ code: 'conflict.workspace_in_use' })
    await source.query("UPDATE core.roles SET permissions = permissions || ARRAY['forms:read','forms:create'] WHERE tenant_id = $1 AND id = $2", [tenant, role])
    expect((await archiveWorkspace(canonicalLeaf)).status).toBe(204)
    expect((await createInWorkspace(canonicalLeaf)).status).toBe(404)
    expect((await get('/api/v1/forms?workspaceId=' + canonicalLeaf)).status).toBe(404)
    const placed = (pool: DatabasePool) => pool.query('SELECT id, workspace_id FROM core.forms WHERE tenant_id = $1 AND id = ANY($2::text[]) ORDER BY id',
      [tenant, [leafFormId, copiedFormId]])
    expect(await placed(source)).toEqual([])
    expect(await placed(target)).toEqual([leafFormId, copiedFormId].sort().map(id => ({ id, workspace_id: canonicalDestination })))
    expect(await target.query('SELECT parent_id FROM core.workspaces WHERE tenant_id = $1 AND id = $2', [tenant, canonicalDestination]))
      .toEqual([{ parent_id: canonicalParent }])
    await source.query('UPDATE core.workspace_grants SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenant, workspaceFixtureGrant])

    const editorMediaPath = '/api/v1/forms/' + formToPublish + '/media'
    const editorPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
    const mediaCsrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
    const uploadEditorMedia = () => app.fetch(new Request(fileOrigin + editorMediaPath, { method: 'POST',
      headers: { cookie, 'x-wf-csrf': mediaCsrf, 'Content-Type': 'image/png', 'X-WF-Filename': 'editor-fixture.png', 'Idempotency-Key': 'assigned-editor-media' },
      body: new Uint8Array(editorPng),
    }))
    const retainedAfterMedia = (await retainedBytes(target)) + editorPng.length
    const mediaLimit = retainedAfterMedia + await activeReservations()
    await setStorageLimit(mediaLimit - 1)
    const deniedEditorUpload = await uploadEditorMedia()
    expect(deniedEditorUpload.status).toBe(402)
    expect(await deniedEditorUpload.json()).toMatchObject({ code: 'quota.storage' })
    await setStorageLimit(mediaLimit)
    const editorUpload = await uploadEditorMedia()
    expect(editorUpload.status).toBe(201)
    const uploadedEditorMedia = v.object({ status: v.literal('clean'), file: v.object({ fileId: v.string(), name: v.string(), mime: v.string(), size: v.number() }) })
      .parse(await editorUpload.json())
    const editorFile = uploadedEditorMedia.file
    expect(editorFile).toMatchObject({ name: 'editor-fixture.png', mime: 'image/png', size: editorPng.length })
    expect(await (await uploadEditorMedia()).json()).toEqual(uploadedEditorMedia)
    expect(await retainedBytes(target)).toBe(retainedAfterMedia)
    expect(await retainedBytes(source)).toBe(primaryBytes)
    await restorePlan()
    expect(await (await get(editorMediaPath)).json()).toMatchObject({ items: expect.arrayContaining([editorFile]) })
    const editorPreviewPath = editorMediaPath + '/' + editorFile.fileId + '/url'
    const editorPreview = await get(editorPreviewPath)
    expect(editorPreview.status).toBe(200)
    const editorPreviewLink = v.object({ url: v.string() }).parse(await editorPreview.json())
    const editorDownload = await app.fetch(new Request(editorPreviewLink.url))
    expect(editorDownload.status).toBe(200)
    expect(editorDownload.headers.get('Content-Disposition')).toMatch(/^inline;/u)
    expect(Buffer.from(await editorDownload.arrayBuffer())).toEqual(editorPng)
    expect((await get(editorPreviewPath, sharedCookie)).status).toBe(404)
    expect((await get(editorPreviewPath, cookie, application(missingTarget))).status).toBe(503)
    await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect((await get(editorPreviewPath)).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    expect(await source.query('SELECT id FROM core.files WHERE tenant_id = $1 AND id = $2', [tenant, editorFile.fileId])).toEqual([])
    expect(await target.query('SELECT media_workspace_id, sha256 FROM core.files WHERE tenant_id = $1 AND id = $2', [tenant, editorFile.fileId]))
      .toEqual([{ media_workspace_id: workspace, sha256: createHash('sha256').update(editorPng).digest('hex') }])
    expect(await target.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2 ORDER BY type`, [tenant, editorFile.fileId]))
      .toEqual([{ type: 'file.accepted' }, { type: 'file.uploaded' }])

    const managedLinks = '/api/v1/forms/' + formToPublish + '/links'
    const linkCsrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
    const changeLink = (path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: object, headers?: Readonly<Record<string, string>>) =>
      app.fetch(new Request(fileOrigin + path, { method, headers: { cookie, 'x-wf-csrf': linkCsrf, 'Content-Type': 'application/json', ...headers },
        ...(body && { body: JSON.stringify(body) }) }))
    expect((await changeLink(managedLinks, 'POST', { kind: 'single_use' })).status).toBe(403)
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'links:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    const createManagedLink = () => changeLink(managedLinks, 'POST', { kind: 'single_use' }, { 'Idempotency-Key': 'assigned-link-create' })
    const createdLink = await createManagedLink()
    expect(await createdLink.clone().json()).toMatchObject({ link: { kind: 'single_use' } })
    expect(createdLink.status).toBe(201)
    const linkEntry = v.object({ id: v.string(), etag: v.string() })
    const issued = v.object({ link: linkEntry, url: v.string() }).parse(await createdLink.json())
    const issuedPath = new URL(issued.url).pathname
    expect((await visit(issuedPath)).status).toBe(200)
    const accessToken = issuedPath.slice(3)
    const accessTokenHash = createHash('sha256').update(accessToken).digest('hex')
    const routeDigest = createHash('sha256').update('wrongform.access-link.route.v1:' + accessTokenHash).digest('hex')
    expect(await source.query('SELECT route_digest FROM core.access_link_locations WHERE tenant_id = $1 AND link_id = $2', [tenant, issued.link.id]))
      .toEqual([{ route_digest: routeDigest }])
    expect(await source.query('SELECT id FROM core.access_links WHERE tenant_id = $1 AND id = $2', [tenant, issued.link.id])).toEqual([])
    expect(await target.query('SELECT token_hash FROM core.access_links WHERE tenant_id = $1 AND id = $2', [tenant, issued.link.id]))
      .toEqual([{ token_hash: accessTokenHash }])
    await source.query('DELETE FROM core.access_link_locations WHERE tenant_id = $1 AND link_id = $2', [tenant, issued.link.id])
    expect((await visit(issuedPath)).status).toBe(404)
    expect(await (await createManagedLink()).json()).toMatchObject({ link: { id: issued.link.id }, url: null })
    expect((await visit(issuedPath)).status).toBe(200)
    const tokenStart = await app.fetch(new Request(publicSessions, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link: { token: accessToken } }) }))
    expect(tokenStart.status).toBe(201)
    expect(await tokenStart.json()).toMatchObject({ bootstrap: { form: { versionId: publication.id } } })
    const managedEntry = managedLinks + '/' + issued.link.id
    const paused = await changeLink(managedEntry, 'PATCH', { status: 'paused' }, { 'If-Match': issued.link.etag })
    expect(paused.status).toBe(200)
    const pausedEntry = linkEntry.parse(await paused.json())
    expect((await visit(issuedPath)).status).toBe(410)
    expect((await changeLink(managedEntry, 'DELETE', undefined, { 'If-Match': issued.link.etag })).status).toBe(409)
    expect((await changeLink(managedEntry, 'DELETE', undefined, { 'If-Match': pausedEntry.etag })).status).toBe(200)
    expect((await visit(issuedPath)).status).toBe(410)
    expect(await (await get(managedLinks)).json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: issued.link.id, status: 'revoked' })]) })
    expect((await get(managedLinks, sharedCookie)).status).toBe(404)
    const bulkLinks = () => changeLink(managedLinks + '/bulk', 'POST', { recipients: [{ email: 'link-a@example.test' }, { email: 'link-b@example.test' }] },
      { 'Idempotency-Key': 'assigned-link-bulk' })
    const bulk = await bulkLinks()
    expect(bulk.status).toBe(201)
    const { items: bulkIssued } = v.object({ items: v.array(v.object({ link: linkEntry, url: v.string() })) }).parse(await bulk.json())
    expect(bulkIssued).toHaveLength(2)
    for (const { url } of bulkIssued) expect((await visit(new URL(url).pathname)).status).toBe(200)
    expect(await (await bulkLinks()).json()).toMatchObject({ items: bulkIssued.map(({ link }) => ({ link: { id: link.id }, url: null })) })

    const workflowForm = '/api/v1/forms/' + formToPublish
    const workflowCollection = workflowForm + '/workflows'
    const workflowCsrf = cookie.split('; ').find(value => value.startsWith('__Host-wf_csrf='))?.slice('__Host-wf_csrf='.length) ?? expect.unreachable('Expected the CSRF cookie')
    const workflowWrite = (path: string, method: 'PUT' | 'POST', payload: object, headers: Readonly<Record<string, string>> = {}) =>
      app.fetch(new Request(fileOrigin + path, { method, headers: { cookie, 'x-wf-csrf': workflowCsrf, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload) }))
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'workflows:manage') WHERE tenant_id = $1 AND id = $2", [tenant, role])
    const createWorkflow = () => workflowWrite(workflowCollection, 'POST', { name: 'Assigned workflow' }, { 'Idempotency-Key': 'assigned-workflow-create' })
    const newWorkflow = await createWorkflow()
    expect(newWorkflow.status).toBe(201)
    const { id: workflowId } = v.object({ id: v.string() }).parse(await newWorkflow.json())
    expect(await (await createWorkflow()).json()).toMatchObject({ id: workflowId })
    expect(await (await get(workflowCollection)).json()).toMatchObject({ items: [{ id: workflowId }] })
    const workflowPath = workflowCollection + '/' + workflowId
    const originalWorkflowTag = (await get(workflowPath)).headers.get('etag') ?? expect.unreachable('Expected the workflow revision')
    const definition = { version: 1, trigger: { kind: 'manual' }, start: 'st_fixture',
      steps: { st_fixture: { id: 'st_fixture', name: { en: 'Fixture step' }, type: workflowPlugin + '/fixture', config: {}, transitions: [{ on: 'done', to: '$end' }] } },
      settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
    const saveWorkflow = () => workflowWrite(workflowPath, 'PUT', { name: 'Assigned workflow', draft: definition }, { 'If-Match': originalWorkflowTag })
    const savedWorkflow = await saveWorkflow()
    expect(savedWorkflow.status).toBe(200)
    expect((await saveWorkflow()).status).toBe(409)
    const publishWorkflow = () => workflowWrite(workflowPath + '/publish', 'POST', {},
      { 'If-Match': savedWorkflow.headers.get('etag') ?? expect.unreachable('Expected the saved workflow revision') })
    await source.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenant, workflowPlugin])
    expect((await publishWorkflow()).status).toBe(422)
    await source.query('UPDATE core.tenant_plugins SET enabled = true WHERE tenant_id = $1 AND plugin_id = $2', [tenant, workflowPlugin])
    const workflowPublish = await publishWorkflow()
    expect(await workflowPublish.json()).toMatchObject({ currentVersion: 1 })
    expect(workflowPublish.status).toBe(201)
    expect(await (await get(workflowPath + '/versions')).json()).toMatchObject({ items: [{ version: 1 }] })
    expect(await (await get(workflowPath + '/versions/1')).json()).toMatchObject({ definition, version: 1 })
    expect(await (await get(workflowForm + '/workflow-steps')).json()).toMatchObject({ steps: expect.arrayContaining([expect.objectContaining({ type: workflowPlugin + '/fixture' })]),
      members: expect.arrayContaining([expect.objectContaining({ id: actor })]) })
    expect(await (await get(workflowForm + '/workflow-members?selected=' + actor)).json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: actor })]) })
    const simulated = await workflowWrite(workflowForm + '/workflow-simulation', 'POST', { definition, values: {}, autoApprove: false,
      startedAt: '2026-12-09T00:00:00Z', until: '2026-12-09T00:01:00Z' })
    expect(await simulated.json()).toMatchObject({ history: [{ stepId: 'st_fixture', outcome: 'done' }], effects: [] })
    expect(simulated.status).toBe(200)
    expect(await source.query('SELECT id FROM core.workflows WHERE tenant_id = $1 AND id = $2', [tenant, workflowId])).toEqual([])
    expect(await target.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2`, [tenant, workflowId]))
      .toEqual([{ type: 'workflow.published' }])

    expect((await get(path, sharedCookie)).status).toBe(404)
    expect((await get(path + '/versions', sharedCookie)).status).toBe(404)
    expect((await get(path, cookie, application(missingTarget))).status).toBe(503)
    const targetTag = (await get(path)).headers.get('etag') ?? expect.unreachable('Expected a target form revision')
    expect((await changeTitle(path, 'Cross-tenant update', targetTag, sharedCookie)).status).toBe(404)
    expect((await changeTitle(path, 'Unavailable target', targetTag, cookie, application(missingTarget))).status).toBe(503)
    const writes = await Promise.all(['Dedicated edit one', 'Dedicated edit two'].map(title => changeTitle(path, title, targetTag)))
    expect(writes.map(response => response.status).sort()).toEqual([200, 409])
    const written = writes.find(response => response.status === 200) ?? expect.unreachable('Expected a successful update')
    const stale = writes.find(response => response.status === 409) ?? expect.unreachable('Expected a stale update')
    expect(await stale.json()).toMatchObject({ code: 'conflict.stale' })
    const [targetForm] = await target.query('SELECT title FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenant, form])
    expect(['Dedicated edit one', 'Dedicated edit two']).toContain(targetForm?.title)
    expect(await written.json()).toMatchObject({ title: targetForm?.title })
    const updatedTag = written.headers.get('etag') ?? expect.unreachable('Expected the updated form revision')
    expect(updatedTag).not.toBe(targetTag)
    expect(await source.query('SELECT title FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenant, form]))
      .toEqual([{ title: 'Routing fixture source' }])

    const sharedPath = '/api/v1/forms/' + sharedForm
    const sharedTag = (await get(sharedPath, sharedCookie)).headers.get('etag') ?? expect.unreachable('Expected a shared form revision')
    const sharedEdit = await changeTitle(sharedPath, 'Edited on the primary', sharedTag, sharedCookie)
    expect(sharedEdit.status).toBe(200)
    expect(await source.query('SELECT title FROM core.forms WHERE tenant_id = $1 AND id = $2', [shared, sharedForm]))
      .toEqual([{ title: 'Edited on the primary' }])
    await source.query('UPDATE core.workspaces SET archived_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    const archivedWorkspace = await changeTitle(path, 'Inactive workspace update', updatedTag)
    expect(archivedWorkspace.status).toBe(404)
    expect(await archivedWorkspace.json()).toMatchObject({ code: 'workspace.not_found' })
    expect((await editDraft('/ops', draftEdit, 'dedicated-editor-command')).status).toBe(404)
    await source.query('UPDATE core.workspaces SET archived_at = NULL WHERE tenant_id = $1 AND id = $2', [tenant, workspace])
    await exerciseConfiguredWorker()
    await source.query("UPDATE core.roles SET permissions = '{}' WHERE tenant_id = $1 AND id = $2", [tenant, role])
    expect((await get(path)).status).toBe(403)
    expect((await get(path + '/draft')).status).toBe(403)
    expect((await changeTitle(path, 'Forbidden update', updatedTag)).status).toBe(403)
  } finally {
    await Promise.all([reader.close(), missingTarget.close(), kernel.stop(), rm(runtimeDirectory, { recursive: true, force: true })])
  }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores only one physical database owner and keeps the record private to the platform role', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    const database = identityDatabase(pool, ['tenancy'])
    const record = () => database.withPlatform('tenancy',
      tx => tx.query('SELECT tenant_id, target_ref FROM core.dedicated_database_owner'))
    const reserve = (id: string, reference: string) => database.withPlatform('tenancy', tx => tx.query(`
      INSERT INTO core.dedicated_database_owner (tenant_id, target_ref) VALUES ($1, $2)`, [id, reference]))
    expect(await record()).toEqual([])
    await expect(reserve(tenantId, 'Invalid')).rejects.toMatchObject({ code: '23514' })
    await reserve(tenantId, 'tenant-first')
    await expect(reserve(otherTenant, 'different-alias')).rejects.toMatchObject({ code: '23505' })
    await expect(database.withTenant(tenantId, tx => tx.query('SELECT tenant_id FROM core.dedicated_database_owner')))
      .rejects.toMatchObject({ code: '42501' })
    expect(await record()).toEqual([{ tenant_id: tenantId, target_ref: 'tenant-first' }])
  })
}, 20_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps old and new tenants on shared storage and reserves dedicated targets for platform operations', async () => {
  await withTestDatabase(async ({ pool }) => {
    const prior = await mkdtemp(join(tmpdir(), 'wrongform-before-tenant-target-'))
    try {
      const earlier = (await readdir(migrations)).filter(file => /^\d{4}_.+\.sql$/u.test(file) && file < targetMigration)
      await Promise.all(earlier.map(file => copyFile(join(migrations, file), join(prior, file))))
      await runCoreMigrations(pool, prior)
    } finally { await rm(prior, { recursive: true, force: true }) }

    const existing = newId('tnt')
    const newer = newId('tnt')
    await pool.query(`INSERT INTO core.plans (id, name, limits) VALUES ('fixture', 'Fixture', '{}')`)
    const create = (id: string, slug: string) => pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status)
      VALUES ($1, $2, 'Fixture', 'fixture', 'active')`, [id, slug])
    await create(existing, 'prior-tenant')
    expect((await runCoreMigrations(pool)).applied).toContain(targetMigration)
    await create(newer, 'new-tenant')

    const tenant = identityDatabase(pool)
    const readTarget = (id: string) => tenant.withTenant(id, tx => tx.query('SELECT id, db_target FROM core.tenants'))
    expect(await readTarget(existing)).toEqual([{ id: existing, db_target: 'shared' }])
    expect(await readTarget(newer)).toEqual([{ id: newer, db_target: 'shared' }])
    await expect(tenant.withTenant(existing, tx => tx.query(`UPDATE core.tenants SET db_target = 'dedicated:tenant-a' WHERE id = $1`, [existing])))
      .rejects.toMatchObject({ code: '42501' })
    expect(await tenant.withTenant(existing, tx => tx.query(`UPDATE core.tenants SET name = 'Changed' WHERE id = $1 RETURNING name`, [existing])))
      .toEqual([{ name: 'Changed' }])

    const platform = identityDatabase(pool, ['tenancy'])
    const reserve = (id: string, target: string) => platform.withPlatform('tenancy',
      tx => tx.query(`UPDATE core.tenants SET db_target = $2 WHERE id = $1 RETURNING db_target`, [id, target]))
    await expect(reserve(existing, 'dedicated:NotCanonical')).rejects.toMatchObject({ code: '23514' })
    expect(await reserve(existing, 'dedicated:tenant-a')).toEqual([{ db_target: 'dedicated:tenant-a' }])
    await expect(reserve(newer, 'dedicated:tenant-a')).rejects.toMatchObject({ code: '23505' })
    expect(await readTarget(existing)).toEqual([{ id: existing, db_target: 'dedicated:tenant-a' }])
    expect(await readTarget(newer)).toEqual([{ id: newer, db_target: 'shared' }])
  })
}, 20_000)

test.runIf(process.env.WRONGFORM_DEDICATED_DATABASE_TEST === '1')('checks the configured separate database and prints only its reference from the CLI', async () => {
  const primaryUrl = process.env.WRONGFORM_TEST_PRIMARY_DATABASE
  const dedicatedUrl = process.env.WRONGFORM_TEST_DEDICATED_DATABASE
  if (!primaryUrl || !dedicatedUrl) expect.unreachable('The two disposable database connection URLs are required')
  function roleUrl(connection: string, role: string) {
    const url = new URL(connection)
    url.username = role
    return url.href
  }
  function setup(installationUrl: string) {
    return {
      installationUrl, url: roleUrl(installationUrl, 'wrongform_app'),
      platformUrl: roleUrl(installationUrl, 'wrongform_platform'), poolSize: 1,
    }
  }
  const installer = postgresDriver({ url: primaryUrl, max: 1 })
  const dedicatedInstaller = postgresDriver({ url: dedicatedUrl, max: 1 })
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-target-config-'))
  try {
    await runCoreMigrations(installer)
    const shared = newId('tnt')
    const challenger = newId('tnt')
    const separate = newId('tnt')
    await installer.query(`INSERT INTO core.plans (id, name, limits) VALUES ('target-fixture', 'Fixture', '{}')`)
    await installer.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status, db_target) VALUES
      ($1,'shared-fixture','Shared','target-fixture','active','shared'),
      ($2,'challenger-fixture','Challenger','target-fixture','active','shared'),
      ($3,'separate-fixture','Separate','target-fixture','active','dedicated:tenant-a')`, [shared, challenger, separate])
    const { url, platformUrl, poolSize } = setup(primaryUrl)
    const primary = await createDatabasePools({ url, platformUrl, poolSize }, postgresDriver)
    try {
      const { installationUrl, ...runtime } = setup(dedicatedUrl)
      const targets = { 'tenant-a': { installationUrl, ...runtime }, 'tenant-b': { installationUrl, ...runtime } }
      await expect(inspectTenantDatabaseTarget(primary, shared, undefined, postgresDriver))
        .resolves.toEqual({ tenantId: shared, target: 'shared' })
      await expect(inspectTenantDatabaseTarget(primary, separate, undefined, postgresDriver))
        .rejects.toMatchObject({ code: 'db.tenant_target_unconfigured' })
      await expect(inspectTenantDatabaseTarget(primary, separate, { 'tenant-a': setup(primaryUrl) }, postgresDriver))
        .rejects.toMatchObject({ code: 'db.tenant_target_shared' })
      await expect(inspectTenantDatabaseTarget(primary, separate, { 'tenant-a': { installationUrl: primaryUrl, ...runtime } }, postgresDriver))
        .rejects.toMatchObject({ code: 'db.database_mismatch' })
      const expected = { tenantId: separate, target: 'dedicated', reference: 'tenant-a' }
      await expect(inspectTenantDatabaseTarget(primary, separate, targets, postgresDriver)).resolves.toEqual(expected)
      const file = join(directory, 'configuration.json')
      const antiabuse = { package: '@wrongform/plugin-antiabuse', version: '0.1.0', trust: 'core' }
      const antiabuseDirectory = fileURLToPath(new URL('../../../plugins/antiabuse/', import.meta.url))
      const dependencies = join(directory, 'node_modules', '@wrongform')
      await mkdir(dependencies, { recursive: true })
      await symlink(antiabuseDirectory, join(dependencies, 'plugin-antiabuse'), 'junction')
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1,
        plugins: { antiabuse: { ...antiabuse, permissions: ['storage:own'] } },
      }))
      await writeFile(file, JSON.stringify({ publicUrl: 'http://localhost:3000', masterKey: randomBytes(32).toString('base64'),
        database: { url, platformUrl, poolSize }, databaseTargets: targets,
        plugins: [{ id: 'antiabuse', ...antiabuse }], storage: { default: 'local' },
      }), { mode: 0o600 })
      const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('WRONGFORM_')))
      const result = await runInstallationCli(['tenant-database', 'inspect', '--config-file', file, '--tenant', separate], undefined, environment)
      expect(result.code, result.stderr).toBe(0)
      expect(result.stderr).toBe('')
      expect(JSON.parse(result.stdout)).toEqual(expected)

      const targetCommand = (command: string, id: string, reference: string, ...flags: string[]) => runInstallationCli(
        ['tenant-database', command, '--config-file', file, '--tenant', id, '--target', reference, ...flags], undefined, environment)
      const unprepared = await targetCommand('reserve', shared, 'tenant-a')
      expect(unprepared.code).not.toBe(0)
      expect(unprepared.stderr).toContain('db.tenant_target_unprepared')

      const requested = await runInstallationCli(['tenant-database', 'migrate', '--config-file', file, '--target', 'tenant-a'], undefined, environment)
      expect(requested.code, requested.stderr).toBe(0)
      expect(JSON.parse(requested.stdout)).toMatchObject({ 'tenant-a': {
        core: { applied: expect.arrayContaining(['0001_core.sql']) }, plugins: { antiabuse: { applied: ['kernel:kv-v1'] } }, blocked: [],
      } })
      const repeated = await runInstallationCli(['tenant-database', 'migrate', '--config-file', file], undefined, environment)
      expect(repeated.code, repeated.stderr).toBe(0)
      const skipped = {
        core: { applied: [], skipped: expect.arrayContaining(['0001_core.sql']) },
        plugins: { antiabuse: { applied: [], skipped: ['kernel:kv-v1'] } }, blocked: [],
      }
      expect(JSON.parse(repeated.stdout)).toMatchObject({ 'tenant-a': skipped, 'tenant-b': skipped })
      expect(await dedicatedInstaller.query("SELECT owner FROM core.schema_migrations WHERE name = 'kernel:kv-v1'"))
        .toEqual([{ owner: 'antiabuse' }])
      expect(await installer.query("SELECT owner FROM core.schema_migrations WHERE name = 'kernel:kv-v1'")).toEqual([])
      await expect(inspectTenantDatabaseTarget(primary, separate, targets, postgresDriver)).resolves.toEqual(expected)

      const unreserved = await targetCommand('preflight', shared, 'tenant-a')
      expect(unreserved.code).not.toBe(0)
      expect(unreserved.stderr).toContain('db.tenant_target_unreserved')

      const [first, competitor] = await Promise.all([
        targetCommand('reserve', shared, 'tenant-a'), targetCommand('reserve', challenger, 'tenant-a'),
      ])
      expect([first.code, competitor.code].filter(code => code === 0)).toHaveLength(1)
      const [winner, rejection] = first.code === 0 ? [shared, competitor] : [challenger, first]
      expect(rejection.stderr).toContain('db.tenant_target_conflict')
      const retry = await targetCommand('reserve', winner, 'tenant-a')
      expect(retry.code, retry.stderr).toBe(0)
      expect(JSON.parse(retry.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a' })
      const alias = await targetCommand('reserve', winner, 'tenant-b')
      expect(alias.code).not.toBe(0)
      expect(alias.stderr).toContain('db.tenant_target_conflict')
      expect(await dedicatedInstaller.query('SELECT tenant_id, target_ref FROM core.dedicated_database_owner'))
        .toEqual([{ tenant_id: winner, target_ref: 'tenant-a' }])
      await expect(inspectTenantDatabaseTarget(primary, separate, targets, postgresDriver))
        .rejects.toMatchObject({ code: 'db.tenant_target_conflict' })

      const missing = await targetCommand('preflight', winner, 'tenant-a')
      expect(missing.code).not.toBe(0)
      expect(missing.stderr).toContain('db.tenant_target_migrations_mismatch')
      await runMigrations(installer, { plugins: [{ packageDirectory: antiabuseDirectory,
        manifest: { id: 'antiabuse', version: antiabuse.version, dependsOn: {}, permissions: ['storage:own'] },
      }] })
      const [ledger] = await installer.query('SELECT count(*)::integer AS count FROM core.schema_migrations')
      const ready = await targetCommand('preflight', winner, 'tenant-a')
      expect(ready.code, ready.stderr).toBe(0)
      expect(JSON.parse(ready.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', migrations: ledger?.count })
      expect(await installer.query('SELECT db_target FROM core.tenants WHERE id = $1', [winner])).toEqual([{ db_target: 'shared' }])

      const createPartitionedFixture = `
        CREATE TABLE plugin_antiabuse.move_fixture (tenant_id text NOT NULL, content text) PARTITION BY LIST (tenant_id);
        ALTER TABLE plugin_antiabuse.move_fixture ENABLE ROW LEVEL SECURITY;
        ALTER TABLE plugin_antiabuse.move_fixture FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON plugin_antiabuse.move_fixture
          USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
      `
      await installer.query(createPartitionedFixture)
      const drift = await targetCommand('inventory', winner, 'tenant-a')
      expect(drift.code).not.toBe(0)
      expect(drift.stderr).toContain('db.tenant_move_inventory_mismatch')
      await dedicatedInstaller.query(createPartitionedFixture)
      await installer.query('CREATE TABLE plugin_antiabuse.move_fixture_default PARTITION OF plugin_antiabuse.move_fixture DEFAULT')
      await installer.query('INSERT INTO plugin_antiabuse.move_fixture VALUES ($1, $2)', [winner, 'inventory-row-must-stay-private'])
      const inventory = await targetCommand('inventory', winner, 'tenant-a')
      expect(inventory.code, inventory.stderr).toBe(0)
      expect(inventory.stdout).not.toContain('inventory-row-must-stay-private')
      expect(inventory.stdout).not.toContain('move_fixture_default')
      const expectedInventory = expect.arrayContaining([
        { schema: 'core', name: 'users', scope: 'primary', foreignKeys: [] },
        { schema: 'core', name: 'memberships', scope: 'primary', foreignKeys: ['core.roles', 'core.users'] },
        { schema: 'core', name: 'forms', scope: 'tenant', foreignKeys: ['core.themes', 'core.workspaces'] },
        { schema: 'core', name: 'outbox', scope: 'tenant', foreignKeys: [] },
        { schema: 'core', name: 'ai_jobs', scope: 'primary', foreignKeys: ['core.tenants'] },
        { schema: 'core', name: 'ai_usage', scope: 'primary', foreignKeys: ['core.ai_jobs', 'core.tenants'] },
        { schema: 'core', name: 'submission_partition_state', scope: 'maintenance', foreignKeys: [] },
        { schema: 'plugin_antiabuse', name: 'kv', scope: 'tenant', foreignKeys: [] },
        { schema: 'plugin_antiabuse', name: 'move_fixture', scope: 'tenant', foreignKeys: [] },
      ])
      expect(JSON.parse(inventory.stdout)).toMatchObject({
        tenantId: winner, reference: 'tenant-a', inventory: { source: expectedInventory, target: expectedInventory },
      })

      const other = winner === shared ? challenger : shared
      await installer.query(`
        INSERT INTO plugin_antiabuse.kv (tenant_id, key, value, expires_at)
        SELECT $1, lpad(fixture::text, 3, '0'),
          CASE WHEN fixture = 1 THEN 'null'::jsonb ELSE '{"precise":9007199254740993}'::jsonb END,
          '2026-12-08 19:45:00.123456+00'::timestamptz FROM generate_series(1, 102) AS fixture
        UNION ALL SELECT $2, 'other', '{"scope":"other-tenant"}'::jsonb, NULL`, [winner, other])
      const missingOffline = await targetCommand('copy-plugin-storage', winner, 'tenant-a')
      expect(missingOffline.code).not.toBe(0)
      expect(missingOffline.stderr).toContain('--offline')
      const copyStorage = () => targetCommand('copy-plugin-storage', winner, 'tenant-a', '--offline')
      await dedicatedInstaller.query("INSERT INTO plugin_antiabuse.kv (tenant_id, key, value) VALUES ($1, '102', '{\"conflict\":true}')", [winner])
      await expect(copyTenantPluginStorage(primary, winner, 'tenant-a', targets, postgresDriver))
        .rejects.toMatchObject({ code: 'db.tenant_move_target_data_conflict' })
      const conflictingCopy = await copyStorage()
      expect(conflictingCopy.code).not.toBe(0)
      expect(conflictingCopy.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT tenant_id, key FROM plugin_antiabuse.kv'))
        .toEqual([{ tenant_id: winner, key: '102' }])
      await dedicatedInstaller.query("DELETE FROM plugin_antiabuse.kv WHERE tenant_id = $1 AND key = '102'", [winner])
      await dedicatedInstaller.query("INSERT INTO plugin_antiabuse.kv (tenant_id, key, value) VALUES ($1, 'other', '{}')", [other])
      const wrongTenant = await copyStorage()
      expect(wrongTenant.code).not.toBe(0)
      expect(wrongTenant.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT tenant_id, key FROM plugin_antiabuse.kv'))
        .toEqual([{ tenant_id: other, key: 'other' }])
      await dedicatedInstaller.query("DELETE FROM plugin_antiabuse.kv WHERE tenant_id = $1 AND key = 'other'", [other])

      const copied = await copyStorage()
      expect(copied.code, copied.stderr).toBe(0)
      expect(JSON.parse(copied.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', plugins: { antiabuse: 102 } })
      const replay = await copyStorage()
      expect(replay.code, replay.stderr).toBe(0)
      expect(replay.stdout).toBe(copied.stdout)
      const copiedRows = (pool: typeof installer) => pool.query(`
        SELECT tenant_id, key, value::text, expires_at::text FROM plugin_antiabuse.kv WHERE tenant_id = $1 ORDER BY key`, [winner])
      expect(await copiedRows(dedicatedInstaller)).toEqual(await copiedRows(installer))
      expect(await dedicatedInstaller.query('SELECT tenant_id FROM plugin_antiabuse.kv WHERE tenant_id <> $1', [winner])).toEqual([])
      expect(await installer.query('SELECT db_target FROM core.tenants WHERE id = $1', [winner])).toEqual([{ db_target: 'shared' }])

      const scriptsFixture = await seedScriptCopy(installer, winner, other)
      await seedFormCopy(installer, winner, other, scriptsFixture.lock)
      const copyForms = () => targetCommand('copy-forms', winner, 'tenant-a', '--offline')
      await dedicatedInstaller.query("INSERT INTO core.themes (id,tenant_id,name,tokens) VALUES ('move-theme',$1,'Conflict','{}')", [winner])
      const failedForms = await copyForms()
      expect(failedForms.code).not.toBe(0)
      expect(failedForms.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.workspaces')).toEqual([])
      await dedicatedInstaller.query("DELETE FROM core.themes WHERE tenant_id = $1 AND id = 'move-theme'", [winner])
      const forms = await copyForms()
      expect(forms.code, forms.stderr).toBe(0)
      const expectedTables = {
        workspaces: 102, themes: 1, blocks: 1, block_versions: 2, forms: 1, form_versions: 1,
        form_transactions: 1, form_ops: 1, form_pruned_op_ids: 1, access_links: 2,
      }
      expect(JSON.parse(forms.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: expectedTables })
      const formsReplay = await copyForms()
      expect(formsReplay.code, formsReplay.stderr).toBe(0)
      expect(formsReplay.stdout).toBe(forms.stdout)
      for (const table of Object.keys(expectedTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
      }
      expect(await dedicatedInstaller.query('SELECT id FROM core.workspaces WHERE tenant_id = $1', [other])).toEqual([])
      await dedicatedInstaller.query("UPDATE core.access_links SET status = 'revoked' WHERE tenant_id = $1 AND id = 'lnk_public_move-form'", [winner])
      const conflictingReplay = await copyForms()
      expect(conflictingReplay.code).not.toBe(0)
      expect(conflictingReplay.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query("SELECT status FROM core.access_links WHERE tenant_id = $1 AND id = 'lnk_public_move-form'", [winner]))
        .toEqual([{ status: 'revoked' }])
      await dedicatedInstaller.query("UPDATE core.access_links SET status = 'paused' WHERE tenant_id = $1 AND id = 'lnk_public_move-form'", [winner])

      await seedResponseCopy(installer, winner, other)
      const archive = await seedArchiveCopy(installer, winner, other)
      const copyResponses = () => targetCommand('copy-responses', winner, 'tenant-a', '--offline')
      const extraKey = newId('evt')
      await dedicatedInstaller.query('INSERT INTO core.submission_event_keys (id,tenant_id,created_at) VALUES ($2,$1,now())', [winner, extraKey])
      const failedResponses = await copyResponses()
      expect(failedResponses.code).not.toBe(0)
      expect(failedResponses.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.submissions')).toEqual([])
      expect(await dedicatedInstaller.query('SELECT id FROM core.respondent_sessions')).toEqual([])
      await dedicatedInstaller.query('DELETE FROM core.submission_event_keys WHERE tenant_id = $1 AND id = $2', [winner, extraKey])
      const responses = await copyResponses()
      expect(responses.code, responses.stderr).toBe(0)
      const responseTables = { respondent_sessions: 1, respondent_drafts: 1, respondent_verifications: 1,
        form_submission_counters: 1, submissions: 102, submission_events: 1, submission_insights: 1, submission_monthly_usage: 1,
        payment_intents: 0, payment_provider_events: 0, payment_refunds: 0 }
      expect(JSON.parse(responses.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: responseTables })
      const retriedResponses = await copyResponses()
      expect(retriedResponses.code, retriedResponses.stderr).toBe(0)
      expect(retriedResponses.stdout).toBe(responses.stdout)
      for (const table of [...Object.keys(responseTables), 'submission_keys', 'submission_event_keys']) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
      }
      expect(await dedicatedInstaller.query('SELECT id FROM core.respondent_sessions WHERE tenant_id = $1', [other])).toEqual([])
      expect(await installer.query('SELECT db_target FROM core.tenants WHERE id = $1', [winner])).toEqual([{ db_target: 'shared' }])

      const partitionSteps = async (label: string, databaseUrl: string, steps: readonly (readonly [string, ...string[]])[]) => {
        const urlFile = join(directory, `${label}.url`)
        await writeFile(urlFile, databaseUrl, { mode: 0o600 })
        for (const [command, ...flags] of steps) {
          const result = await runInstallationCli(['partitions', command, '--database-url-file', urlFile, ...flags], undefined, environment)
          expect(result.code, `${label} ${command}: ${result.stderr}`).toBe(0)
        }
      }
      const responsePartitions = [
        ['prepare-submission-events'], ['copy-submission-events'], ['validate-submission-event-reference'],
        ['cutover-submission-events'], ['prepare-submissions'], ['copy-submissions', '--all'],
        ['validate-submission-references'], ['cutover-submissions'],
      ] as const
      await Promise.all([partitionSteps('source', primaryUrl, responsePartitions), partitionSteps('target', dedicatedUrl, responsePartitions)])
      for (const pool of [installer, dedicatedInstaller]) {
        expect(await pool.query(`SELECT relname, relkind FROM pg_catalog.pg_class WHERE oid IN
          ('core.submissions'::regclass, 'core.submission_events'::regclass) ORDER BY relname`))
          .toEqual([{ relname: 'submission_events', relkind: 'p' }, { relname: 'submissions', relkind: 'p' }])
        expect(await pool.query(`SELECT tgrelid = 'core.submissions'::regclass AS active FROM pg_catalog.pg_trigger
          WHERE NOT tgisinternal AND tgparentid = 0 AND tgname = 'submission_monthly_usage_insert'`))
          .toEqual([{ active: true }])
      }
      await expect(installer.transaction(async tx => {
        await tx.query('SET LOCAL ROLE wrongform_app')
        await tx.query("SELECT set_config('app.tenant_id', $1, true)", [winner])
        await tx.query(`INSERT INTO core.submissions
          (id,tenant_id,form_id,form_version_id,number,"values",meta,created_at)
          VALUES ($1,$2,'move-form','move-version',103,'{}','{}','2026-12-08 19:45:00+00')`, [newId('sub'), winner])
        expect(await tx.query("SELECT accepted_count::int AS count FROM core.submission_monthly_usage WHERE tenant_id = $1 AND period = '2026-12'", [winner]))
          .toEqual([{ count: 108 }])
        throw new Error('Abort partitioned test submission')
      })).rejects.toThrow('Abort partitioned test submission')
      await dedicatedInstaller.transaction(async tx => {
        for (const table of [
          'submission_insights', 'submission_events', 'submissions', 'form_submission_counters',
          'respondent_verifications', 'respondent_drafts', 'respondent_sessions',
        ]) await tx.query(`DELETE FROM core.${table} WHERE tenant_id = $1`, [winner])
      })
      const partitionedCopy = await copyResponses()
      expect(partitionedCopy.code, partitionedCopy.stderr).toBe(0)
      expect(partitionedCopy.stdout).toBe(responses.stdout)
      expect(await dedicatedInstaller.query('SELECT count(*)::int AS count FROM core.submissions_previous WHERE tenant_id = $1', [winner]))
        .toEqual([{ count: 102 }])

      expect(await dedicatedInstaller.query(`SELECT condeferrable, condeferred FROM pg_catalog.pg_constraint
        WHERE conrelid = 'core.workflows'::regclass AND conname = 'workflow_current_version'`))
        .toEqual([{ condeferrable: true, condeferred: false }])
      expect(await dedicatedInstaller.query(`SELECT relowner::regrole::text AS owner
        FROM pg_catalog.pg_class WHERE oid = 'core.workflow_webhook_requests'::regclass`))
        .toEqual([{ owner: 'wrongform_platform' }])
      await seedWorkflowCopy(installer, winner, other)
      const copyWorkflows = () => targetCommand('copy-workflows', winner, 'tenant-a', '--offline')
      const extraCorrection = newId('cor')
      await dedicatedInstaller.query(`INSERT INTO core.submission_correction_requests
        (id,tenant_id,submission_id,note,token_digest,created_at,expires_at)
        VALUES ($2,$1,'sub_00000000000000000000000001','Extra',repeat('0',64),now(),now()+interval '1 day')`, [winner, extraCorrection])
      await expect(copyTenantWorkflows(primary, winner, 'tenant-a', targets, postgresDriver))
        .rejects.toMatchObject({ code: 'db.tenant_move_target_data_conflict' })
      const conflictingWorkflow = await copyWorkflows()
      expect(conflictingWorkflow.code).not.toBe(0)
      expect(conflictingWorkflow.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.workflows')).toEqual([])
      expect(await dedicatedInstaller.query('SELECT last_value::text, is_called FROM core.workflow_run_inputs_ordinal_seq'))
        .toEqual([{ last_value: '1', is_called: false }])
      await dedicatedInstaller.query('DELETE FROM core.submission_correction_requests WHERE id = $1 AND tenant_id = $2', [extraCorrection, winner])
      const workflows = await copyWorkflows()
      expect(workflows.code, workflows.stderr).toBe(0)
      const workflowTables = { workflows: 1, workflow_versions: 2, workflow_runs: 1, workflow_tasks: 1, workflow_waits: 1,
        workflow_run_inputs: 2, workflow_webhook_requests: 1, workflow_classification_requests: 1, submission_correction_requests: 1 }
      expect(JSON.parse(workflows.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: workflowTables })
      const workflowReplay = await copyWorkflows()
      expect(workflowReplay.code, workflowReplay.stderr).toBe(0)
      expect(workflowReplay.stdout).toBe(workflows.stdout)
      for (const table of Object.keys(workflowTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
      }
      expect(await dedicatedInstaller.query('SELECT id FROM core.workflows WHERE tenant_id = $1', [other])).toEqual([])
      expect(await dedicatedInstaller.query(`INSERT INTO core.workflow_run_inputs (tenant_id,run_id,input_key,input)
        VALUES ($1,'move-run','next','{}') RETURNING ordinal::text`, [winner])).toEqual([{ ordinal: '9007199254740994' }])
      await dedicatedInstaller.query("DELETE FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = 'move-run' AND input_key = 'next'", [winner])
      const laterReplay = await copyWorkflows()
      expect(laterReplay.code, laterReplay.stderr).toBe(0)
      expect(await dedicatedInstaller.query(`INSERT INTO core.workflow_run_inputs (tenant_id,run_id,input_key,input)
        VALUES ($1,'move-run','later','{}') RETURNING ordinal::text`, [winner])).toEqual([{ ordinal: '9007199254740995' }])

      await seedEventCopy(installer, winner, other)
      const copyEvents = () => targetCommand('copy-events', winner, 'tenant-a', '--offline')
      const extraConsumption = newId('evt')
      await dedicatedInstaller.query(`INSERT INTO core.event_consumptions (tenant_id,consumer,event_id)
        VALUES ($1,'fixture.consumer',$2)`, [winner, extraConsumption])
      const conflictingEvents = await copyEvents()
      expect(conflictingEvents.code).not.toBe(0)
      expect(conflictingEvents.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.outbox')).toEqual([])
      expect(await dedicatedInstaller.query('SELECT id FROM core.outbox_event_keys')).toEqual([])
      await dedicatedInstaller.query('DELETE FROM core.event_consumptions WHERE tenant_id = $1 AND event_id = $2', [winner, extraConsumption])
      const events = await copyEvents()
      expect(events.code, events.stderr).toBe(0)
      const eventTables = { outbox: 5, event_deliveries: 4, event_consumptions: 1 }
      expect(JSON.parse(events.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: eventTables })
      const eventsReplay = await copyEvents()
      expect(eventsReplay.code, eventsReplay.stderr).toBe(0)
      expect(eventsReplay.stdout).toBe(events.stdout)
      for (const table of [...Object.keys(eventTables), 'outbox_event_keys']) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
      }
      expect(await dedicatedInstaller.query('SELECT id FROM core.outbox WHERE tenant_id IS DISTINCT FROM $1', [winner])).toEqual([])
      expect(await dedicatedInstaller.query('SELECT count(*)::int AS count FROM core.respondent_drafts WHERE tenant_id = $1', [winner]))
        .toEqual([{ count: 1 }])

      const outboxPartitions = [['prepare-outbox'], ['copy-outbox'], ['cutover-outbox']] as const
      await Promise.all([partitionSteps('source', primaryUrl, outboxPartitions), partitionSteps('target', dedicatedUrl, outboxPartitions)])
      await dedicatedInstaller.transaction(async tx => {
        for (const table of ['event_consumptions', 'event_deliveries', 'outbox']) {
          await tx.query(`DELETE FROM core.${table} WHERE tenant_id = $1`, [winner])
        }
      })
      const partitionedEvents = await copyEvents()
      expect(partitionedEvents.code, partitionedEvents.stderr).toBe(0)
      expect(partitionedEvents.stdout).toBe(events.stdout)
      expect(await dedicatedInstaller.query('SELECT count(*)::int AS count FROM core.outbox_previous WHERE tenant_id = $1', [winner]))
        .toEqual([{ count: 5 }])

      const webhookRoot = await seedWebhookCopy(installer, winner, other)
      const copyWebhooks = () => targetCommand('copy-webhooks', winner, 'tenant-a', '--offline')
      await installer.query(`UPDATE core.tenants SET settings = '{"timezone":"Europe/Tallinn"}' WHERE id = $1`, [winner])
      await dedicatedInstaller.query(`INSERT INTO core.plans (id,name,limits) VALUES ('foreign-plan','Other organization','{}')`)
      await dedicatedInstaller.query(`INSERT INTO core.tenants (id,slug,name,status,plan_id)
        VALUES ($1,'other-local','Other organization','active','foreign-plan')`, [other])
      const wrongWebhookTarget = await copyWebhooks()
      expect(wrongWebhookTarget.code).not.toBe(0)
      expect(wrongWebhookTarget.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.tenants')).toEqual([{ id: other }])
      expect(await dedicatedInstaller.query('SELECT id FROM core.plans')).toEqual([{ id: 'foreign-plan' }])
      await dedicatedInstaller.query('DELETE FROM core.tenants WHERE id = $1', [other])
      await dedicatedInstaller.query("DELETE FROM core.plans WHERE id = 'foreign-plan'")
      const webhooks = await copyWebhooks()
      expect(webhooks.code, webhooks.stderr).toBe(0)
      const webhookTables = { webhooks: 1, webhook_deliveries: 102, webhook_delivery_attempts: 2 }
      expect(JSON.parse(webhooks.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: webhookTables })
      expect(await dedicatedInstaller.query('SELECT id, status, settings FROM core.tenants')).toEqual([{
        id: winner, status: 'suspended', settings: {},
      }])
      expect(await dedicatedInstaller.query('SELECT id FROM core.memberships')).toEqual([])
      const assertWebhookSnapshot = async () => {
        for (const table of [...Object.keys(webhookTables), 'webhook_delivery_keys']) {
          const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
          expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
          expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
        }
      }
      await assertWebhookSnapshot()
      expect((await copyWebhooks()).stdout).toBe(webhooks.stdout)

      const webhookPartitions = [['prepare-webhooks'], ['copy-webhooks', '--limit', '500'],
        ['validate-webhook-references'], ['cutover-webhooks']] as const
      await Promise.all([partitionSteps('source', primaryUrl, webhookPartitions), partitionSteps('target', dedicatedUrl, webhookPartitions)])
      await dedicatedInstaller.transaction(async tx => {
        await tx.query('DELETE FROM core.webhook_delivery_attempts WHERE tenant_id = $1 AND delivery_id <> $2', [winner, webhookRoot])
        await tx.query('DELETE FROM core.webhook_deliveries WHERE tenant_id = $1 AND replay_of IS NOT NULL', [winner])
        await tx.query(`INSERT INTO core.webhook_delivery_attempts
          (tenant_id,delivery_id,attempt,outcome,status_code,elapsed_ms,started_at)
          VALUES ($1,$2,2,'succeeded',204,12,clock_timestamp())`, [winner, webhookRoot])
      })
      const conflictingWebhooks = await copyWebhooks()
      expect(conflictingWebhooks.code).not.toBe(0)
      expect(conflictingWebhooks.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.webhook_deliveries WHERE tenant_id = $1', [winner]))
        .toEqual([{ id: webhookRoot }])
      await dedicatedInstaller.query('DELETE FROM core.webhook_delivery_attempts WHERE tenant_id = $1 AND attempt = 2', [winner])
      expect((await copyWebhooks()).stdout).toBe(webhooks.stdout)
      await assertWebhookSnapshot()
      expect(await dedicatedInstaller.query('SELECT count(*)::int AS count FROM core.webhook_deliveries_previous WHERE tenant_id = $1', [winner]))
        .toEqual([{ count: 102 }])

      const datasetId = await seedDatasetCopy(installer, winner, other)
      const copyDatasets = () => targetCommand('copy-datasets', winner, 'tenant-a', '--offline')
      const datasets = await copyDatasets()
      expect(datasets.code, datasets.stderr).toBe(0)
      const datasetTables = { datasets: 2, dataset_versions: 2, dataset_rows: 103, dataset_search: 103 }
      expect(JSON.parse(datasets.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: datasetTables })
      const prefix = `SELECT row_key FROM core.dataset_search WHERE tenant_id = $1 AND dataset_id = $2
        AND version = 2 AND column_key = 'label' AND search_text LIKE lower('İzm') || '%' ORDER BY row_key`
      expect(await dedicatedInstaller.query(prefix, [winner, datasetId])).toHaveLength(102)

      await dedicatedInstaller.transaction(async tx => {
        await tx.query(`DELETE FROM core.dataset_search WHERE tenant_id = $1 AND dataset_id = $2 AND row_key = 'row-102'`, [winner, datasetId])
        await tx.query(`DELETE FROM core.dataset_rows WHERE tenant_id = $1 AND dataset_id = $2 AND row_key = 'row-102'`, [winner, datasetId])
        await tx.query(`INSERT INTO core.dataset_search (tenant_id,dataset_id,version,column_key,row_key,search_text)
          VALUES ($1,$2,1,'unexpected','legacy','conflict')`, [winner, datasetId])
      })
      const conflictingDatasets = await copyDatasets()
      expect(conflictingDatasets.code).not.toBe(0)
      expect(conflictingDatasets.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query(`SELECT row_key FROM core.dataset_rows
        WHERE tenant_id = $1 AND dataset_id = $2 AND row_key = 'row-102'`, [winner, datasetId])).toEqual([])
      await dedicatedInstaller.query(`DELETE FROM core.dataset_search WHERE tenant_id = $1 AND dataset_id = $2 AND column_key = 'unexpected'`, [winner, datasetId])
      expect((await copyDatasets()).stdout).toBe(datasets.stdout)
      for (const table of Object.keys(datasetTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
      }

      const copyScripts = () => targetCommand('copy-scripts', winner, 'tenant-a', '--offline')
      const scripts = await copyScripts()
      expect(scripts.code, scripts.stderr).toBe(0)
      const scriptTables = { tenant_scripts: 3, tenant_script_versions: 4 }
      expect(JSON.parse(scripts.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: scriptTables })
      const [published] = await dedicatedInstaller.query(`SELECT script_lock FROM core.form_versions WHERE tenant_id = $1 AND id = 'move-version'`, [winner])
      expect(published?.script_lock).toEqual(scriptsFixture.lock)
      await expect(identityDatabase(dedicatedInstaller).withTenant(winner, tx => readPublishedTenantScripts(tx, winner, scriptsFixture.lock)))
        .resolves.toEqual({ functions: [{ name: 'region', source: scriptsFixture.previous }], validators: [] })
      expect(await dedicatedInstaller.query(`SELECT condeferrable, condeferred FROM pg_catalog.pg_constraint
        WHERE conrelid = 'core.tenant_scripts'::regclass AND conname = 'tenant_scripts_active_version_fkey'`))
        .toEqual([{ condeferrable: true, condeferred: false }])
      await expect(dedicatedInstaller.transaction(tx => tx.query(`UPDATE core.tenant_scripts
        SET active_version = 999 WHERE tenant_id = $1 AND id = $2`, [winner, scriptsFixture.active])))
        .rejects.toMatchObject({ code: '23503', constraint_name: 'tenant_scripts_active_version_fkey' })

      await dedicatedInstaller.transaction(async tx => {
        await tx.query('DELETE FROM core.tenant_script_versions WHERE tenant_id = $1 AND script_id = $2 AND version = 1', [winner, scriptsFixture.active])
        await tx.query(`INSERT INTO core.tenant_script_versions (tenant_id,script_id,version,source,source_hash,created_by)
          SELECT tenant_id,script_id,999,source,source_hash,created_by FROM core.tenant_script_versions
          WHERE tenant_id = $1 AND script_id = $2 AND version = 2`, [winner, scriptsFixture.active])
      })
      const conflictingScripts = await copyScripts()
      expect(conflictingScripts.code).not.toBe(0)
      expect(conflictingScripts.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query(`SELECT version FROM core.tenant_script_versions
        WHERE tenant_id = $1 AND script_id = $2 AND version = 1`, [winner, scriptsFixture.active])).toEqual([])
      await dedicatedInstaller.query('DELETE FROM core.tenant_script_versions WHERE tenant_id = $1 AND script_id = $2 AND version = 999', [winner, scriptsFixture.active])
      expect((await copyScripts()).stdout).toBe(scripts.stdout)
      for (const table of Object.keys(scriptTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
      }

      await seedCollaborationCopy(installer, winner, other)
      await dedicatedInstaller.query(`INSERT INTO core.templates (id,tenant_id,name,category,locale,schema) VALUES
        ('target-system-template',NULL,'Target catalog','forms','en','{}'),
        ('unexpected-local-template',$1,'Other organization','forms','en','{}')`, [other])
      const copyCollaboration = () => targetCommand('copy-collaboration', winner, 'tenant-a', '--offline')
      const foreignCollaboration = await copyCollaboration()
      expect(foreignCollaboration.code).not.toBe(0)
      expect(foreignCollaboration.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.comments')).toEqual([])
      await dedicatedInstaller.query("DELETE FROM core.templates WHERE tenant_id = $1 AND id = 'unexpected-local-template'", [other])

      const collaboration = await copyCollaboration()
      expect(collaboration.code, collaboration.stderr).toBe(0)
      const collaborationTables = { comments: 103, saved_views: 2, templates: 1 }
      expect(JSON.parse(collaboration.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: collaborationTables })
      await dedicatedInstaller.transaction(async tx => {
        await tx.query("DELETE FROM core.comments WHERE tenant_id = $1 AND id = 'move-reply-101'", [winner])
        await tx.query(`UPDATE core.templates SET name = 'Conflicting organization template'
          WHERE tenant_id = $1 AND id = 'move-tenant-template'`, [winner])
      })
      const conflictingCollaboration = await copyCollaboration()
      expect(conflictingCollaboration.code).not.toBe(0)
      expect(conflictingCollaboration.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query("SELECT id FROM core.comments WHERE tenant_id = $1 AND id = 'move-reply-101'", [winner])).toEqual([])
      await dedicatedInstaller.query(`UPDATE core.templates SET name = 'Organization template'
        WHERE tenant_id = $1 AND id = 'move-tenant-template'`, [winner])
      expect((await copyCollaboration()).stdout).toBe(collaboration.stdout)
      for (const table of Object.keys(collaborationTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
      }
      expect(await dedicatedInstaller.query('SELECT id FROM core.templates WHERE tenant_id IS NULL'))
        .toEqual([{ id: 'target-system-template' }])

      const { unstaged, actor } = await seedRetentionCopy(installer, winner, other)
      const copyRetention = () => targetCommand('copy-retention', winner, 'tenant-a', '--offline')
      const missingSubject = await copyRetention()
      expect(missingSubject.code).not.toBe(0)
      expect(await dedicatedInstaller.query('SELECT id FROM core.legal_holds')).toEqual([])
      await installer.query('DELETE FROM core.legal_holds WHERE tenant_id = $1 AND id = $2', [winner, unstaged])

      const insertHistory = `INSERT INTO core.legal_holds
        (id,tenant_id,subject_type,subject_id,reason,created_by,released_at,released_by)
        VALUES ($2,$1,'form','missing-form','Historical probe',$3,statement_timestamp(),$3)`
      await expect(primary.withPlatform('tenancy', async tx => {
        await tx.query("SET LOCAL app.tenant_move_retention = 'on'")
        await tx.query(insertHistory, [winner, newId('lhd'), actor])
      })).rejects.toMatchObject({ code: '23503' })
      await expect(identityDatabase(dedicatedInstaller).withTenant(winner, async tx => {
        await tx.query("SET LOCAL app.tenant_move_retention = 'on'")
        await tx.query(insertHistory, [winner, newId('lhd'), actor])
      })).rejects.toMatchObject({ code: '42501' })

      await dedicatedInstaller.query(`INSERT INTO core.submission_retention_runs (tenant_id,submission_id,form_id,publication_id,action,after_days)
        VALUES ($1,'unexpected-retention','move-form','move-version','delete',30)`, [winner])
      const conflictingRetention = await copyRetention()
      expect(conflictingRetention.code).not.toBe(0)
      expect(conflictingRetention.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.legal_holds')).toEqual([])
      await dedicatedInstaller.query("DELETE FROM core.submission_retention_runs WHERE tenant_id = $1 AND submission_id = 'unexpected-retention'", [winner])

      const retention = await copyRetention()
      expect(retention.code, retention.stderr).toBe(0)
      const retentionTables = { legal_holds: 2, submission_retention_runs: 2 }
      expect(JSON.parse(retention.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: retentionTables })
      expect((await copyRetention()).stdout).toBe(retention.stdout)
      for (const table of Object.keys(retentionTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
      }
      const newHold = newId('lhd')
      await expect(identityDatabase(dedicatedInstaller).withTenant(winner, tx => tx.query(`INSERT INTO core.legal_holds
        (id,tenant_id,subject_type,subject_id,reason,created_by)
        VALUES ($2,$1,'submission','sub_00000000000000000000000001','Keep this response',$3) RETURNING id`,
      [winner, newHold, actor]))).resolves.toEqual([{ id: newHold }])

      const { protectedFile, upload } = await seedFileCopy(installer, winner, other)
      const digitization = await seedDigitizationCopy(installer, winner, other)
      await primary.withTenant(winner, async tx => {
        const changeKey = (version: number) => tx.query(`UPDATE core.files SET content_key_version = $3
          WHERE tenant_id = $1 AND id = $2 RETURNING content_key_version`, [winner, protectedFile, version])
        expect(await changeKey(2)).toEqual([{ content_key_version: 2 }])
        expect(await changeKey(1)).toEqual([{ content_key_version: 1 }])
      })
      await expect(installer.query('DELETE FROM core.encryption_keys WHERE tenant_id = $1 AND version = 1', [winner]))
        .rejects.toMatchObject({ code: '23503' })
      await expect(installer.query('TRUNCATE core.encryption_keys')).rejects.toMatchObject({ code: '0A000' })
      const copyFiles = () => targetCommand('copy-files', winner, 'tenant-a', '--offline')
      const files = await copyFiles()
      expect(files.code, files.stderr).toBe(0)
      const fileTables = { file_key_references: 2, files: 11, uploads: 1, form_version_media: 1 }
      expect(JSON.parse(files.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: fileTables })
      expect(await dedicatedInstaller.query('SELECT tenant_id FROM core.encryption_keys')).toEqual([])
      const retainedStorage = 'SELECT tenant_id, retained_bytes::text FROM core.file_storage_usage'
      const sourceStorage = await installer.query(retainedStorage + ' WHERE tenant_id = $1', [winner])
      expect(sourceStorage).toEqual([{ tenant_id: winner, retained_bytes: expect.stringMatching(/^[1-9]\d*$/u) }])
      expect(await dedicatedInstaller.query(retainedStorage)).toEqual(sourceStorage)
      await dedicatedInstaller.query('UPDATE core.file_storage_usage SET retained_bytes = retained_bytes + 1 WHERE tenant_id = $1', [winner])
      expect((await copyFiles()).stderr).toContain('db.tenant_move_target_data_conflict')
      await dedicatedInstaller.query('UPDATE core.file_storage_usage SET retained_bytes = retained_bytes - 1 WHERE tenant_id = $1', [winner])

      const bogusFile = newId('fil')
      await expect(identityDatabase(dedicatedInstaller).withTenant(winner, async tx => {
        await tx.query("SET LOCAL app.tenant_move_files = 'on'")
        return tx.query(`INSERT INTO core.files
          (id,tenant_id,adapter,storage_key,name,mime,size,status,owner_type,owner_id,content_key_version)
          VALUES ($2,$1,'storage-local','t/' || $1 || '/2026/12/' || $2,'Invalid fixture','application/octet-stream',1,'clean','theme','fixture',1)`,
        [winner, bogusFile])
      })).rejects.toMatchObject({ code: '23503', constraint_name: 'files_content_key_fkey' })

      await dedicatedInstaller.transaction(async tx => {
        await tx.query('DELETE FROM core.uploads WHERE tenant_id = $1 AND id = $2', [winner, upload])
        await tx.query(`INSERT INTO core.form_version_media (tenant_id,form_id,version_id,file_id)
          VALUES ($1,'move-form','move-version',$2)`, [winner, protectedFile])
      })
      const conflictingFiles = await copyFiles()
      expect(conflictingFiles.code).not.toBe(0)
      expect(conflictingFiles.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.uploads WHERE tenant_id = $1', [winner])).toEqual([])
      await dedicatedInstaller.query('DELETE FROM core.form_version_media WHERE tenant_id = $1 AND file_id = $2', [winner, protectedFile])
      expect((await copyFiles()).stdout).toBe(files.stdout)
      expect(await dedicatedInstaller.query(retainedStorage)).toEqual(sourceStorage)
      for (const table of Object.keys(fileTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
      }

      const copyArchives = () => targetCommand('copy-archives', winner, 'tenant-a', '--offline')
      const archives = await copyArchives()
      expect(archives.code, archives.stderr).toBe(0)
      const archiveTables = { document_templates: 1, document_template_versions: 2, document_bulk_jobs: 1,
        document_render_jobs: 1, documents: 2, export_schedules: 1, exports: 1, gdpr_requests: 2, gdpr_erase_targets: 1 }
      expect(JSON.parse(archives.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: archiveTables })
      await expect(identityDatabase(dedicatedInstaller).withTenant(winner, async tx => {
        await tx.query("SET LOCAL app.tenant_move_archives = 'on'")
        return tx.query(`INSERT INTO core.documents (id,tenant_id,submission_id,template_id,template_version,file_id,sha256,verify_code,revoked_at)
          VALUES ($2,$1,$3,$4,1,$5,repeat('b',64),'0000000003',statement_timestamp())`,
        [winner, newId('doc'), archive.second, archive.template, archive.revokedPdf])
      })).rejects.toMatchObject({ code: '23503' })

      await dedicatedInstaller.transaction(async tx => {
        await tx.query('DELETE FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2', [winner, archive.job])
        await tx.query('UPDATE core.gdpr_erase_targets SET revision = 2 WHERE tenant_id = $1 AND request_id = $2', [winner, archive.privacyErase])
      })
      const conflictingArchives = await copyArchives()
      expect(conflictingArchives.code).not.toBe(0)
      expect(conflictingArchives.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1', [winner])).toEqual([])
      await dedicatedInstaller.query('UPDATE core.gdpr_erase_targets SET revision = 1 WHERE tenant_id = $1 AND request_id = $2', [winner, archive.privacyErase])
      expect((await copyArchives()).stdout).toBe(archives.stdout)
      for (const table of Object.keys(archiveTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
      }

      const copyDigitization = () => targetCommand('copy-digitization', winner, 'tenant-a', '--offline')
      const digitized = await copyDigitization()
      expect(digitized.code, digitized.stderr).toBe(0)
      const digitizationTables = { ai_digitize_jobs: 2, ai_digitize_image_pages: 2 }
      expect(JSON.parse(digitized.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: digitizationTables })
      expect(await dedicatedInstaller.query(`SELECT file_id FROM core.ai_digitize_image_pages WHERE tenant_id = $1 AND job_id = $2 ORDER BY position`,
        [winner, digitization.images])).toEqual([{ file_id: digitization.first }, { file_id: digitization.second }])
      expect(await installer.query('SELECT job_id FROM core.ai_usage WHERE tenant_id = $1', [winner])).toEqual([{ job_id: digitization.providerJob }])
      expect(await installer.query('SELECT value::text AS value FROM core.usage_counters WHERE tenant_id = $1', [winner])).toEqual([{ value: '100' }])
      for (const table of ['ai_jobs', 'ai_usage', 'usage_counters']) {
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table}`)).toEqual([])
      }
      await dedicatedInstaller.transaction(async tx => {
        await tx.query('DELETE FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [winner, digitization.pdf])
        await tx.query('UPDATE core.ai_digitize_image_pages SET position = 3 WHERE tenant_id = $1 AND job_id = $2 AND position = 2', [winner, digitization.images])
      })
      const conflictingDigitization = await copyDigitization()
      expect(conflictingDigitization.code).not.toBe(0)
      expect(conflictingDigitization.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2', [winner, digitization.pdf])).toEqual([])
      await dedicatedInstaller.query('UPDATE core.ai_digitize_image_pages SET position = 2 WHERE tenant_id = $1 AND job_id = $2 AND position = 3', [winner, digitization.images])
      expect((await copyDigitization()).stdout).toBe(digitized.stdout)
      for (const table of Object.keys(digitizationTables)) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
      }

      const recipients = await seedRecipientCopy(installer, winner, other)
      const copyRecipients = () => targetCommand('copy-recipient-state', winner, 'tenant-a', '--offline')
      const copiedRecipients = await copyRecipients()
      expect(copiedRecipients.code, copiedRecipients.stderr).toBe(0)
      const recipientTables = { tenant_user_references: 2, ai_threads: 1, notifications: 2, workflow_email_digests: 1, workflow_email_digest_items: 2 }
      expect(JSON.parse(copiedRecipients.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: recipientTables })
      expect(await dedicatedInstaller.query('SELECT id FROM core.users')).toEqual([])
      expect(await dedicatedInstaller.query('SELECT id FROM core.memberships')).toEqual([])
      expect(await dedicatedInstaller.query('SELECT user_id, primary_user_id FROM core.tenant_user_references WHERE tenant_id = $1 ORDER BY user_id', [winner]))
        .toEqual([recipients.owner, recipients.member].sort().map(user_id => ({ user_id, primary_user_id: null })))
      await expect(identityDatabase(dedicatedInstaller).withTenant(winner, async tx => {
        await tx.query("SET LOCAL app.tenant_move_recipients = 'on'")
        return tx.query(`INSERT INTO core.notifications (id,tenant_id,user_id,kind,source_event_id,data)
          VALUES ($2,$1,$3,'task_assigned',$4,'{}')`, [winner, newId('ntf'), recipients.owner, newId('evt')])
      })).rejects.toMatchObject({ code: '23503' })

      await dedicatedInstaller.transaction(async tx => {
        await tx.query('DELETE FROM core.ai_threads WHERE tenant_id = $1 AND id = $2', [winner, recipients.thread])
        await tx.query("UPDATE core.workflow_email_digest_items SET notice = 'task_reassigned' WHERE tenant_id = $1 AND source_event_id = $2", [winner, recipients.digestItem])
      })
      const conflictingRecipients = await copyRecipients()
      expect(conflictingRecipients.code).not.toBe(0)
      expect(conflictingRecipients.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(await dedicatedInstaller.query('SELECT id FROM core.ai_threads WHERE tenant_id = $1', [winner])).toEqual([])
      await dedicatedInstaller.query("UPDATE core.workflow_email_digest_items SET notice = 'task_assigned' WHERE tenant_id = $1 AND source_event_id = $2", [winner, recipients.digestItem])
      expect((await copyRecipients()).stdout).toBe(copiedRecipients.stdout)
      for (const table of ['ai_threads', 'notifications', 'workflow_email_digests', 'workflow_email_digest_items']) {
        const sql = `SELECT row::text FROM core.${table} AS row WHERE tenant_id = $1 ORDER BY 1`
        expect(await dedicatedInstaller.query(sql, [winner])).toEqual(await installer.query(sql, [winner]))
      }
      for (const table of Object.keys(recipientTables)) {
        expect(await dedicatedInstaller.query(`SELECT 1 FROM core.${table} WHERE tenant_id <> $1`, [winner])).toEqual([])
      }

      const requestExpiry = '2099-12-08 19:45:00.123456+00'
      await installer.query(`INSERT INTO core.tenant_creation_requests (tenant_id, actor_id, operation, key_hash, request_hash, response, expires_at) VALUES
        ($1,$3,'form.create',repeat('a',64),repeat('1',64),'{"id":"move-form","draftRev":0}',$4),
        ($1,$3,'submission.create',repeat('b',64),repeat('2',64),'{"number":1}',$4),
        ($1,$3,'scim.credential.create',repeat('c',64),repeat('3',64),'{"result":"primary-only-fixture"}',$4),
        ($2,$3,'form.create',repeat('d',64),repeat('4',64),'{"id":"move-other-form"}',$4)`, [winner, other, recipients.owner, requestExpiry])
      const copyIdempotency = () => targetCommand('copy-idempotency', winner, 'tenant-a', '--offline')
      const idempotency = await copyIdempotency()
      expect(idempotency.code, idempotency.stderr).toBe(0)
      expect(JSON.parse(idempotency.stdout)).toEqual({ tenantId: winner, reference: 'tenant-a', tables: { tenant_creation_requests: 2 } })
      expect(await dedicatedInstaller.query(`SELECT row::text FROM core.tenant_creation_requests AS row WHERE tenant_id = $1 ORDER BY 1`, [winner]))
        .toEqual(await installer.query(`SELECT row::text FROM core.tenant_creation_requests AS row WHERE tenant_id = $1
          AND operation IN ('form.create', 'submission.create') ORDER BY 1`, [winner]))
      expect(await dedicatedInstaller.query('SELECT 1 FROM core.tenant_creation_requests WHERE tenant_id <> $1', [winner])).toEqual([])
      expect(await identityDatabase(dedicatedInstaller).withTenant(winner, sql => sql.query(`SELECT request_hash, response
        FROM core.tenant_creation_requests WHERE tenant_id = $1 AND actor_id = $2 AND operation = 'form.create'
          AND key_hash = repeat('a',64) AND expires_at > clock_timestamp()`, [winner, recipients.owner])))
        .toEqual([{ request_hash: '1'.repeat(64), response: { id: 'move-form', draftRev: 0 } }])
      expect((await copyIdempotency()).stdout).toBe(idempotency.stdout)

      await dedicatedInstaller.query("DELETE FROM core.workflow_run_inputs WHERE tenant_id = $1 AND run_id = 'move-run' AND input_key = 'later'", [winner])
      await dedicatedInstaller.query('DELETE FROM core.legal_holds WHERE tenant_id = $1 AND id = $2', [winner, newHold])
      const onlineVerification = await targetCommand('verify-copy', winner, 'tenant-a')
      expect(onlineVerification.code).not.toBe(0)
      expect(onlineVerification.stderr).toContain('--offline')
      const verifyCopy = () => targetCommand('verify-copy', winner, 'tenant-a', '--offline')
      const copyAll = () => targetCommand('copy-all', winner, 'tenant-a', '--offline')
      const missingForm = await verifyCopy()
      expect(missingForm.code).not.toBe(0)
      expect(missingForm.stderr).toContain('"core.access_links"')
      const restagedForms = await copyForms()
      expect(restagedForms.code, restagedForms.stderr).toBe(0)
      const unreadablePlugin = await verifyCopy()
      expect(unreadablePlugin.code).not.toBe(0)
      expect(unreadablePlugin.stderr).toContain('"plugin_antiabuse.move_fixture" (db.tenant_move_relation_unreadable)')
      const readPlugin = 'GRANT SELECT ON plugin_antiabuse.move_fixture TO wrongform_platform'
      await Promise.all([installer.query(readPlugin), dedicatedInstaller.query(readPlugin)])
      const missingPluginRow = await verifyCopy()
      expect(missingPluginRow.code).not.toBe(0)
      expect(missingPluginRow.stderr).toContain('"plugin_antiabuse.move_fixture"')
      expect(missingPluginRow.stderr).toContain('db.tenant_move_target_data_conflict')
      expect(missingPluginRow.stderr).not.toContain('inventory-row-must-stay-private')

      await dedicatedInstaller.query('CREATE TABLE plugin_antiabuse.move_fixture_default PARTITION OF plugin_antiabuse.move_fixture DEFAULT')
      await dedicatedInstaller.query('INSERT INTO plugin_antiabuse.move_fixture VALUES ($1, $2)', [winner, 'inventory-row-must-stay-private'])
      const verified = await verifyCopy()
      expect(verified.code, verified.stderr).toBe(0)
      expect(JSON.parse(verified.stdout)).toMatchObject({ tenantId: winner, reference: 'tenant-a', tables: {
        'core.submissions': 102, 'core.workspaces': 102, 'core.tenant_user_references': 2, 'core.ai_threads': 1,
        'core.file_key_references': 2, 'core.templates': 1, 'core.tenant_creation_requests': 2, 'plugin_antiabuse.move_fixture': 1,
      } })
      const report = JSON.parse(verified.stdout) as { tables: Record<string, number> }
      const listed = JSON.parse(inventory.stdout) as { inventory: { source: Array<{ schema: string; name: string; scope: string }> } }
      expect(Object.keys(report.tables)).toEqual(listed.inventory.source.filter(relation => relation.scope === 'tenant')
        .map(({ schema, name }) => `${schema}.${name}`))

      await dedicatedInstaller.query("UPDATE plugin_antiabuse.move_fixture SET content = 'different private value' WHERE tenant_id = $1", [winner])
      const modified = await verifyCopy()
      expect(modified.code).not.toBe(0)
      expect(modified.stderr).toContain('"plugin_antiabuse.move_fixture"')
      expect(modified.stderr).not.toContain('different private value')
      const copyConflict = await copyAll()
      expect(copyConflict.code).not.toBe(0)
      expect(copyConflict.stdout).toBe('')
      expect(copyConflict.stderr).toContain('verify-copy')
      expect(copyConflict.stderr).toContain('"plugin_antiabuse.move_fixture"')
      expect(copyConflict.stderr).not.toContain('different private value')
      await dedicatedInstaller.query('UPDATE plugin_antiabuse.move_fixture SET content = $2 WHERE tenant_id = $1', [winner, 'inventory-row-must-stay-private'])
      await dedicatedInstaller.query('INSERT INTO plugin_antiabuse.move_fixture VALUES ($1, $2)', [other, 'Other organization'])
      const foreignVerification = await verifyCopy()
      expect(foreignVerification.code).not.toBe(0)
      expect(foreignVerification.stderr).toContain('"plugin_antiabuse.move_fixture"')
      await dedicatedInstaller.query('DELETE FROM plugin_antiabuse.move_fixture WHERE tenant_id = $1', [other])
      expect((await verifyCopy()).stdout).toBe(verified.stdout)

      const addInvalidRetry = `INSERT INTO core.tenant_creation_requests (tenant_id,actor_id,operation,key_hash,request_hash,expires_at)
        VALUES ($1,$2,$3,repeat('e',64),repeat('5',64),$4)`
      await dedicatedInstaller.query(addInvalidRetry, [winner, recipients.owner, 'scim.credential.create', requestExpiry])
      const primaryRetryOnTarget = await verifyCopy()
      expect(primaryRetryOnTarget.code).not.toBe(0)
      expect(primaryRetryOnTarget.stderr).toContain('"core.tenant_creation_requests" (db.tenant_move_target_data_conflict)')
      expect((await copyIdempotency()).stderr).toContain('db.tenant_move_target_data_conflict')
      await dedicatedInstaller.query("DELETE FROM core.tenant_creation_requests WHERE tenant_id = $1 AND key_hash = repeat('e',64)", [winner])

      await installer.query(addInvalidRetry, [winner, recipients.owner, 'fixture.unknown', requestExpiry])
      expect((await verifyCopy()).stderr).toContain('"core.tenant_creation_requests" (db.tenant_move_source_data_conflict)')
      expect((await copyIdempotency()).stderr).toContain('db.tenant_move_source_data_conflict')
      await installer.query("DELETE FROM core.tenant_creation_requests WHERE tenant_id = $1 AND key_hash = repeat('e',64)", [winner])
      expect((await verifyCopy()).stdout).toBe(verified.stdout)
      expect((await targetCommand('copy-all', winner, 'tenant-a')).code).not.toBe(0)
      const fullCopy = await copyAll()
      expect(fullCopy.code, fullCopy.stderr).toBe(0)
      expect(JSON.parse(fullCopy.stdout)).toMatchObject({ tenantId: winner, reference: 'tenant-a',
        stages: { 'copy-plugin-storage': { plugins: expect.any(Object) }, 'copy-responses': { tables: expect.any(Object) },
          'copy-idempotency': { tables: expect.any(Object) } }, verification: JSON.parse(verified.stdout).tables })
      expect((await copyAll()).stdout).toBe(fullCopy.stdout)
      expect(await installer.query('SELECT db_target FROM core.tenants WHERE id = $1', [winner])).toEqual([{ db_target: 'shared' }])
      expect(await dedicatedInstaller.query('SELECT status FROM core.tenants WHERE id = $1', [winner])).toEqual([{ status: 'suspended' }])
      await installer.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1 AND db_target = 'dedicated:tenant-a'", [separate])
      const concurrentPrimary = await createDatabasePools({ url, platformUrl, poolSize: 2 }, postgresDriver)
      try {
        await exerciseRoutedFormReads(concurrentPrimary, installer, dedicatedInstaller, winner, other, {
          ...targets, 'tenant-a': { ...targets['tenant-a'], poolSize: 2 },
        })
      } finally { await concurrentPrimary.close() }
    } finally { await primary.close() }
  } finally {
    await Promise.all([installer.close(), dedicatedInstaller.close(), rm(directory, { recursive: true, force: true })])
  }
}, 240_000)
