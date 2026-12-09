import { v } from '@oxog/vld'
import type { DraftCheckIssue } from '@wrongform/builder-core'
import { migrateSchema, newId, satisfiesVersionRange, WfError } from '@wrongform/kernel'
import type { formSchema, OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formPublicationSchema } from '../../api/schemas/form-publication.js'
import type { FormPublicationInput } from '../../api/schemas/form-publication.js'
import { inspectDraftSchema } from '../builder-catalog/draft-check.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { inspectDatasetBindings } from '../datasets/option-bindings.js'
import { inspectFormMedia } from '../files/published-form-media.js'
import { responseRetentionIssues } from '../gdpr/retention-policy.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { activeDraftFunctions, activeDraftValidators, referencedDraftValidators } from '../scripts/draft-functions.js'
import { requireFormWorkspace } from './form-access.js'
import type { FormScope } from './form-access.js'
import { loadForm } from './form-records.js'

type Schema = v.infer<typeof formSchema>
type PublishKernel = Pick<WrongformKernel, 'hooks' | 'registries'>

function resolvePluginLock(schema: Schema, required: ReadonlySet<string>,
  installations: Awaited<ReturnType<typeof effectivePluginInstallations>>, issues: DraftCheckIssue[]) {
  const lock = new Map<string, string>()
  const visited = new Set<string>()
  const pending = [...required]
  for (let id = pending.pop(); id; id = pending.pop()) {
    if (visited.has(id)) continue
    visited.add(id)
    const path = ['plugins', id]
    const installed = installations.get(id)
    if (!installed) {
      issues.push({ code: 'plugin.unavailable', severity: 'error', path, message: 'A required plugin is unavailable.' })
      continue
    }
    if (Object.hasOwn(schema.plugins, id) && !satisfiesVersionRange(installed.version, schema.plugins[id]!)) {
      issues.push({ code: 'plugin.version_mismatch', severity: 'error', path, message: 'The installed plugin version does not match the form.' })
    }
    lock.set(id, installed.version)
    pending.push(...installed.dependsOn)
  }
  return Object.fromEntries(lock)
}

function storedSchema(value: unknown): Schema {
  const parsed = migrateSchema(value)
  if (!parsed.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  return parsed.data
}

async function changedKeys(tx: SqlExecutor, tenantId: string, formId: string, versionId: string | null, schema: Schema): Promise<DraftCheckIssue[]> {
  if (!versionId) return []
  const [record] = await tx.query(`
    SELECT schema FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND id = $3
  `, [tenantId, formId, versionId])
  const previous = storedSchema(record?.schema)
  return Object.values(previous.nodes).flatMap(node => {
    if (!('key' in node)) return []
    const next = schema.nodes[node.id]
    if (next && 'key' in next && next.key === node.key) return []
    return [{ code: 'published_key.changed', severity: 'warning', path: ['nodes', node.id, 'key'],
      message: 'A data key from the previous publication changed or was removed.' }]
  })
}

export async function publishForm(tx: OutboxTransaction, scope: FormScope, kernel: PublishKernel, formId: string, input: FormPublicationInput,
  maximumNewRuleDays?: number, authority: SqlExecutor = tx) {
  const form = await loadForm(tx, scope, formId, 'forms:publish', true)
  if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:publish', form.workspaceId)
  if (form.status !== 'draft' && form.status !== 'published') {
    throw new WfError('conflict.form_not_publishable', 'The form is not open for publication')
  }
  if (input.expectedDraftRev !== undefined && input.expectedDraftRev !== form.draftRev) {
    throw new WfError('conflict.stale', 'The saved draft has changed')
  }
  const [row] = await tx.query('SELECT draft_schema FROM core.forms WHERE tenant_id = $1 AND id = $2', [scope.tenantId, form.id])
  const schema = storedSchema(row?.draft_schema)
  const installations = await effectivePluginInstallations(authority, scope.tenantId)
  const enabled = new Set(installations.keys())
  const functions = await activeDraftFunctions(tx, scope.tenantId)
  const validators = referencedDraftValidators(schema).size > 0 ? await activeDraftValidators(tx, scope.tenantId) : undefined
  const { issues, dependencies, scripts } = inspectDraftSchema(schema, kernel.registries, enabled, functions, validators)
  const scriptLock = Object.fromEntries([...scripts].flatMap(name => {
    const revision = functions.get(name)?.revision ?? validators?.get(name)
    return revision ? [[name, revision] as const] : []
  }))
  issues.push(...responseRetentionIssues(schema, maximumNewRuleDays))
  const pluginLock = resolvePluginLock(schema, dependencies, installations, issues)
  const media = await inspectFormMedia(tx, scope.tenantId, form.workspaceId, schema, true)
  issues.push(...media.issues, ...await inspectDatasetBindings(tx, scope.tenantId, schema, true))
  issues.push(...await changedKeys(tx, scope.tenantId, form.id, form.currentVersionId, schema))
  const hookIssues = issues.map(({ code, path, severity, message }) => ({ code, path, severity, ...(message !== undefined && { message }) }))
  const reviewed = await kernel.hooks.run('form.beforePublish', { form, schema, issues: hookIssues }, scope, enabled)
  const signatures = new Set(issues.map(issue => JSON.stringify([issue.code, issue.path, issue.severity, issue.message])))
  for (const issue of reviewed.issues) {
    const severity = issue.severity ?? 'error'
    const message = issue.message ?? issue.messageKey
    const signature = JSON.stringify([issue.code, issue.path, severity, message])
    if (signatures.has(signature)) continue
    signatures.add(signature)
    issues.push({ code: issue.code, path: [...issue.path], severity, ...(message !== undefined && { message }) })
  }
  if (issues.some(issue => issue.severity === 'error')) {
    throw new WfError('validation.form_publication', 'The form has publication issues', {
      issues: issues.map(({ code, path, message }) => ({ code, path, message: message ?? code })),
    })
  }
  const id = newId('fv')
  const schemaHash = canonicalJsonHash(schema)
  const notes = input.notes ?? null
  const [stored] = await tx.query(`
    INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, notes, published_by, script_lock)
    SELECT $3, $1, $2, COALESCE(MAX(version), 0) + 1, $4::jsonb, $5, $6::jsonb, $7, $8, $9, $10::jsonb
    FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2
    RETURNING version, published_at AS "publishedAt"
  `, [scope.tenantId, form.id, id, schema, schemaHash, pluginLock, form.draftRev, notes, scope.actor.id, scriptLock])
  if (media.fileIds.length) await tx.query(`
    INSERT INTO core.form_version_media (tenant_id, form_id, version_id, file_id)
    SELECT $1, $2, $3, unnest($4::text[])
  `, [scope.tenantId, form.id, id, media.fileIds])
  const { version, publishedAt } = v.strictObject({ version: v.number().int().positive(), publishedAt: v.date() }).parse(stored)
  const result = formPublicationSchema.parse({ id, formId: form.id, version, draftRev: form.draftRev,
    schema, schemaHash, pluginLock, notes, publishedBy: scope.actor.id, publishedAt: publishedAt.toISOString(), warnings: issues,
  })
  await tx.query(`
    UPDATE core.forms SET current_version_id = $3, status = 'published', updated_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2
  `, [scope.tenantId, form.id, id])
  await tx.emit('form.published', { versionId: id, version, draftRev: form.draftRev }, { subject: { type: 'form', id: form.id } })
  return result
}
