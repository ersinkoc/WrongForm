import { slugify } from '@oxog/strkit'
import { v } from '@oxog/vld'
import { checkStructural, emptySchema, localeSchema, migrateSchema, newId, WfError } from '@wrongform/kernel'
import type { Permission, SqlExecutor } from '@wrongform/kernel'
import type { FormSchema } from '@wrongform/builder-core'
import type { createFormSchema, updateFormSchema } from '../../api/schemas/forms.js'
import { formMetadataSchema } from '../../api/schemas/forms.js'
import { recordTag } from '../tenancy/record-revision.js'
import { reserveFormCapacity } from '../tenancy/tenant-usage.js'
import { loadTemplate } from '../templates/template-records.js'
import { requireFormPermission, requireFormWorkspace } from './form-access.js'
import type { FormScope } from './form-access.js'

export type FormCreation = v.infer<typeof createFormSchema>
type InitialFormSource = Exclude<FormCreation['from'], { aiProposal: object } | { digitizeJobId: string }>
type FormUpdate = v.infer<typeof updateFormSchema>
type FormMetadata = v.infer<typeof formMetadataSchema>

export const formColumns = `
  f.id, f.workspace_id AS "workspaceId", f.slug, f.title, f.status, f.draft_rev::text AS "draftRev",
  f.current_version_id AS "currentVersionId", f.theme_id AS "themeId", f.created_by AS "createdBy",
  f.created_at AS "createdAt", f.updated_at AS "updatedAt"`
const formRow = formMetadataSchema.extend({ createdAt: v.date(), updatedAt: v.date(), draftRev: v.string() })

export function readForm(row: unknown): FormMetadata {
  const { createdAt, updatedAt, draftRev, ...record } = formRow.parse(row)
  return formMetadataSchema.parse({ ...record, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(), draftRev: Number(draftRev) })
}

export function formTag(record: FormMetadata) {
  return recordTag(['form', record])
}

export async function loadForm(tx: SqlExecutor, scope: FormScope, id: string, permission: Permission,
  lock = false, authority = tx): Promise<FormMetadata> {
  const [row] = await tx.query(`
    SELECT ${formColumns} FROM core.forms f
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.deleted_at IS NULL
    ${lock ? 'FOR UPDATE OF f' : ''}
  `, [scope.tenantId, id])
  if (!row) throw new WfError('forms.not_found', 'The form was not found')
  const form = readForm(row)
  if (tx === authority) requireFormPermission(scope, permission, form.workspaceId)
  else await requireFormWorkspace(authority, scope, permission, form.workspaceId)
  return form
}

async function initialSchema(tx: SqlExecutor, scope: FormScope, source: InitialFormSource, authority: SqlExecutor) {
  if (!source || 'blank' in source) return emptySchema(localeSchema.safeParse(scope.locale).success ? scope.locale : 'en')
  const initial = 'templateId' in source ? (await loadTemplate(tx, scope.tenantId, source.templateId, authority)).schema : source.importSchema
  const parsed = migrateSchema(initial)
  const issues = parsed.success ? checkStructural(parsed.data) : parsed.error
  if (!parsed.success || issues.length > 0) throw new WfError('validation.failed', 'The initial form schema is invalid', {
    issues: issues.map(({ path, code }) => ({ path, code, message: 'Invalid form schema' })),
  })
  return parsed.data
}

export async function insertForm(tx: SqlExecutor, scope: FormScope, input: Pick<FormCreation, 'title' | 'workspaceId'>, source: InitialFormSource, authority = tx) {
  const draft = await initialSchema(tx, scope, source, authority)
  return insertNamedDraft(tx, scope, input, draft, authority)
}

export async function insertNamedDraft(tx: SqlExecutor, scope: FormScope, input: Pick<FormCreation, 'title' | 'workspaceId'>, draft: FormSchema, authority: SqlExecutor) {
  if (!await reserveFormCapacity(tx, authority, scope.tenantId)) throw new WfError('quota.forms', 'The organization has reached its form limit')
  const id = newId('frm')
  const initialSlug = slugify(input.title, { strict: true, locale: draft.settings.defaultLocale }).slice(0, 80).replace(/-$/u, '') || 'form'
  const suffix = id.slice(4).toLowerCase()
  const fallbackSlug = `${initialSlug.slice(0, 79 - suffix.length).replace(/-$/u, '')}-${suffix}`
  const record = { id, tenantId: scope.tenantId, workspaceId: input.workspaceId, title: input.title, draft, createdBy: scope.actor.id }
  const created = await insertFormDraft(tx, { ...record, slug: initialSlug }) ?? await insertFormDraft(tx, { ...record, slug: fallbackSlug })
  if (!created) throw new WfError('conflict.form_slug', 'The form slug is already in use')
  return created
}

export async function insertFormDraft(tx: SqlExecutor, { id, tenantId, workspaceId, slug, title, draft, createdBy }: {
  readonly id: string
  readonly tenantId: string
  readonly workspaceId: string
  readonly slug: string
  readonly title: string
  readonly draft: FormSchema
  readonly createdBy: string
}) {
  const [row] = await tx.query(`
    INSERT INTO core.forms AS f (id, tenant_id, workspace_id, slug, title, status, draft_schema, created_by)
    VALUES ($1, $2, $3, $4, $5, 'draft', $6::jsonb, $7)
    ON CONFLICT (tenant_id, slug) DO NOTHING RETURNING ${formColumns}
  `, [id, tenantId, workspaceId, slug, title, draft, createdBy])
  return row ? readForm(row) : undefined
}

export async function updateForm(tx: SqlExecutor, scope: FormScope, current: FormMetadata, input: FormUpdate) {
  const title = input.title ?? current.title
  const slug = input.slug ?? current.slug
  const workspaceId = input.workspaceId ?? current.workspaceId
  const themeId = input.themeId === undefined ? current.themeId : input.themeId
  if (title === current.title && slug === current.slug && workspaceId === current.workspaceId && themeId === current.themeId) return current
  if (workspaceId !== current.workspaceId) await requireFormWorkspace(tx, scope, 'forms:edit', workspaceId)
  if (themeId !== null && themeId !== current.themeId) {
    const [theme] = await tx.query(`
      SELECT id FROM core.themes WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE
    `, [scope.tenantId, themeId])
    if (!theme) throw new WfError('themes.not_found', 'The theme was not found')
  }
  try {
    const [row] = await tx.query(`
      UPDATE core.forms AS f SET title = $3, slug = $4, workspace_id = $5, theme_id = $6, updated_at = clock_timestamp()
      WHERE tenant_id = $1 AND id = $2 RETURNING ${formColumns}
    `, [scope.tenantId, current.id, title, slug, workspaceId, themeId])
    return readForm(row)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === '23505'
        && 'constraint_name' in error && error.constraint_name === 'forms_tenant_id_slug_key') {
      throw new WfError('conflict.form_slug', 'The form slug is already in use')
    }
    throw error
  }
}
