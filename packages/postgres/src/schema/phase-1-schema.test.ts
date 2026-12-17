import { readdirSync, readFileSync } from 'node:fs'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { expect, test } from 'vitest'
import { accessLinks, aiDigitizeImagePages, aiDigitizeJobs, aiJobs, aiThreads, aiUsage, auditLog, documentRenderJobs, exportSchedules, fileKeyReferences, files, forms, memberships, notifications, outbox, phaseEightTables, phaseOneTables, phaseTwoTables, phaseThreeTables, phaseFourTables, phaseFiveTables, phaseSixTables, phaseSevenTables, roles, samlLoginStates, samlPortalApprovals, samlProviders, scimGroupMembers, scimGroups, scimUsers, secrets, submissionCorrectionRequests, submissionInsights, submissions, tenantScripts, tenantScriptVersions, tenantUserReferences, workflowEmailDigests, workflowRuns, workflowTasks, workflowWebhookRequests, workspaceGrants, workspaces } from '../index.js'

const directory = new URL('../../../kernel/migrations/', import.meta.url)
const migrations = readdirSync(directory).filter(name => name.endsWith('.sql')).sort()
  .map(name => readFileSync(new URL(name, directory), 'utf8')).join('\n')
const tablePattern = /^CREATE TABLE core\.([a-z_]+) \(\n([\s\S]+?)^\);/gm
const alterTablePattern = /^ALTER TABLE core\.([a-z_]+)\s+([^;]+);/gm
const addedColumnPattern = /^\s*ADD COLUMN ([^\r\n]+?)(?:,)?$/gm
const columnPattern = /^ {2}([a-z_][a-z0-9_]*) (\S+)([^\n]*)$/gm

test('all Drizzle tables have the same column names, types and nullability as the core migrations', () => {
  const normalizeType = (type: string) => type.replace('timestamp with time zone', 'timestamptz').replace('integer', 'int')
  const definitions = new Map([...migrations.matchAll(tablePattern)].map(match => [match[1], match[2] ?? '']))
  for (const [, table, actions] of migrations.matchAll(alterTablePattern)) {
    for (const [, column] of (actions ?? '').matchAll(addedColumnPattern)) {
      definitions.set(table, `${definitions.get(table) ?? ''}\n  ${column}`)
    }
  }
  const runtimeTables = Object.values({ ...phaseOneTables, ...phaseTwoTables, ...phaseThreeTables, ...phaseFourTables, ...phaseFiveTables, ...phaseSixTables, ...phaseSevenTables, ...phaseEightTables }).map(table => getTableConfig(table))
  expect(runtimeTables).toHaveLength(127)
  expect(runtimeTables.map(table => table.name).sort()).toEqual([...definitions.keys()].sort())
  for (const table of runtimeTables) {
    const sql = definitions.get(table.name) ?? ''
    const expected = [...sql.matchAll(columnPattern)].map(match => ({
      name: match[1],
      type: normalizeType(match[2]?.replace(/,$/, '') ?? ''),
      notNull: /\b(?:NOT NULL|PRIMARY KEY|GENERATED ALWAYS AS IDENTITY)\b/.test(match[3] ?? ''),
    }))
    expect(table.schema).toBe('core')
    expect(table.columns.map(column => ({
      name: column.name, type: normalizeType(column.getSQLType()), notNull: column.notNull,
    }))).toEqual(expected)
    const isolated = table.name === 'tenants' || table.name === 'audit_seq' || expected.some(column => column.name === 'tenant_id')
    expect(table.enableRLS).toBe(isolated)
    expect(table.policies.map(policy => policy.name)).toEqual(table.name === 'templates'
      ? ['tenant_isolation', 'system_template_reads'] : isolated ? ['tenant_isolation'] : [])
  }
})

test('tenant references and null-safe global identities remain in the Drizzle schema', () => {
  for (const [table, target, column] of [
    [accessLinks, forms, 'form_id'], [aiDigitizeImagePages, aiDigitizeJobs, 'job_id'], [aiDigitizeImagePages, files, 'file_id'], [aiDigitizeJobs, forms, 'applied_form_id'], [aiDigitizeJobs, workspaces, 'workspace_id'], [aiDigitizeJobs, files, 'file_id'],
    [aiUsage, aiJobs, 'job_id'], [documentRenderJobs, workflowRuns, 'workflow_run_id'], [exportSchedules, forms, 'form_id'], [memberships, roles, 'role_id'], [submissionInsights, submissions, 'submission_id'], [submissionCorrectionRequests, workflowTasks, 'workflow_task_id'],
    [samlLoginStates, samlProviders, 'provider_id'], [samlPortalApprovals, samlProviders, 'provider_id'], [scimGroupMembers, scimGroups, 'group_id'], [scimGroupMembers, scimUsers, 'directory_user_id'], [tenantScriptVersions, tenantScripts, 'script_id'], [workflowWebhookRequests, workflowRuns, 'run_id'], [workspaces, workspaces, 'parent_id'], [workspaceGrants, workspaces, 'workspace_id'],
  ] as const) {
    const reference = getTableConfig(table).foreignKeys.map(key => key.reference()).find(key => key.foreignTable === target)
    expect(reference?.columns.map(col => col.name)).toEqual(['tenant_id', column])
    expect(reference?.foreignColumns.map(col => col.name)).toEqual(['tenant_id', 'id'])
  }
  const fileKey = getTableConfig(files).foreignKeys.map(key => key.reference()).find(key => key.foreignTable === fileKeyReferences)
  expect(fileKey?.columns.map(column => column.name)).toEqual(['tenant_id', 'content_key_version'])
  expect(fileKey?.foreignColumns.map(column => column.name)).toEqual(['tenant_id', 'version'])
  for (const table of [aiThreads, notifications, workflowEmailDigests]) {
    const recipient = getTableConfig(table).foreignKeys.map(key => key.reference()).find(key => key.foreignTable === tenantUserReferences)
    expect(recipient?.columns.map(column => column.name)).toEqual(['tenant_id', 'user_id'])
    expect(recipient?.foreignColumns.map(column => column.name)).toEqual(['tenant_id', 'user_id'])
  }
  for (const table of [secrets, auditLog]) {
    expect(getTableConfig(table).uniqueConstraints.some(key => key.nullsNotDistinct)).toBe(true)
  }
  expect(getTableConfig(outbox).indexes[0]?.config.where).toBeDefined()
  expect(getTableConfig(auditLog).indexes.map(index => index.config.name)).toEqual([
    'audit_log_tenant_occurred_idx', 'audit_log_tenant_subject_idx',
  ])
})
