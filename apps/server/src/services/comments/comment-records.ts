import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import type { FormSchema } from '@wrongform/builder-core'
import { formCommentSchema } from '@wrongform/builder-core'
import type { createFormCommentSchema } from '@wrongform/builder-core'
import type { FormScope } from '../forms/form-access.js'

const record = formCommentSchema.omit('anchorUnavailable').extend({ createdAt: v.date(), resolvedAt: v.date().nullable() })
const columns = `c.id, c.parent_id AS "parentId", c.anchor, c.author_id AS "authorId",
  c.body, c.created_at AS "createdAt", c.resolved_at AS "resolvedAt"`
const author = 'LEFT JOIN core.tenant_member_directory a ON a.tenant_id = c.tenant_id AND a.user_id = c.author_id'
const scopeFilter = "c.tenant_id = $1 AND c.subject_type = 'form' AND c.subject_id = $2"
type Anchor = v.infer<typeof formCommentSchema>['anchor']
type StoredComment = v.infer<typeof record>
const authorRow = v.object({ user_id: v.string(), name: v.string() })

function selectComments(localAuthors: boolean) {
  const name = localAuthors ? 'a.name' : 'NULL::text'
  return `SELECT ${columns}, ${name} AS "authorName" FROM core.comments c ${localAuthors ? author : ''}`
}

async function authorNames(tx: SqlExecutor, authority: SqlExecutor, tenantId: string, ids: readonly string[]) {
  if (tx === authority || ids.length === 0) return
  const rows = await authority.query('SELECT user_id, name FROM core.tenant_member_directory WHERE tenant_id = $1 AND user_id = ANY($2::text[])',
    [tenantId, [...new Set(ids)]])
  return new Map(rows.map(row => {
    const { user_id, name } = authorRow.parse(row)
    return [user_id, name] as const
  }))
}

function anchorExists(schema: FormSchema, anchor: Anchor): boolean {
  if (!anchor) return true
  return 'nodeId' in anchor ? Object.hasOwn(schema.nodes, anchor.nodeId) : schema.pages.some(page => page.id === anchor.pageId)
}

function readComment({ createdAt, resolvedAt, ...comment }: StoredComment, schema: FormSchema, names?: ReadonlyMap<string, string>) {
  return formCommentSchema.parse({ ...comment, createdAt: createdAt.toISOString(), resolvedAt: resolvedAt?.toISOString() ?? null,
    authorName: names ? names.get(comment.authorId) ?? null : comment.authorName,
    anchorUnavailable: !anchorExists(schema, comment.anchor) })
}

async function getComment(tx: SqlExecutor, tenantId: string, formId: string, id: string, schema: FormSchema, rootOnly = false, authority = tx) {
  const [row] = await tx.query(`
    ${selectComments(tx === authority)}
    WHERE ${scopeFilter} AND c.id = $3 AND ($4::boolean = false OR c.parent_id IS NULL)
  `, [tenantId, formId, id, rootOnly])
  if (!row) throw new WfError('comments.not_found', 'The comment was not found')
  const comment = record.parse(row)
  return readComment(comment, schema, await authorNames(tx, authority, tenantId, [comment.authorId]))
}

export async function countComments(tx: SqlExecutor, tenantId: string, formId: string) {
  const rows = await tx.query(`
    SELECT c.anchor->>'nodeId' AS "nodeId", count(*)::int AS count FROM core.comments c
    WHERE ${scopeFilter} AND c.parent_id IS NULL AND c.resolved_at IS NULL
    GROUP BY c.anchor->>'nodeId'
  `, [tenantId, formId])
  const groups = v.array(v.strictObject({ nodeId: v.string().nullable(), count: v.number().int().min(0) })).parse(rows)
  return { total: groups.reduce((sum, group) => sum + group.count, 0),
    nodes: Object.fromEntries(groups.flatMap(group => group.nodeId ? [[group.nodeId, group.count]] : [])) }
}

export async function listComments(tx: SqlExecutor, tenantId: string, formId: string, schema: FormSchema,
  parentId: string | null, after: string | null, limit: number, authority = tx) {
  if (parentId) await getComment(tx, tenantId, formId, parentId, schema, true, authority)
  const rows = await tx.query(`
    ${selectComments(tx === authority)}
    WHERE ${scopeFilter} AND c.parent_id IS NOT DISTINCT FROM $3::text AND ($4::text IS NULL OR c.id > $4)
    ORDER BY c.id LIMIT $5
  `, [tenantId, formId, parentId, after, limit + 1])
  const comments = rows.map(row => record.parse(row))
  const names = await authorNames(tx, authority, tenantId, comments.map(comment => comment.authorId))
  return comments.map(comment => readComment(comment, schema, names))
}

async function commentChanged(tx: OutboxTransaction, formId: string, commentId: string) {
  await tx.emit('form.comment_changed', { commentId }, { subject: { type: 'form', id: formId } })
  await tx.query("SELECT pg_catalog.pg_notify('wf_form', $1)", [`${formId}:${commentId}`])
}

export async function createComment(tx: OutboxTransaction, scope: FormScope, formId: string, schema: FormSchema,
  input: v.infer<typeof createFormCommentSchema>, authority: SqlExecutor = tx) {
  const parentId = 'parentId' in input ? input.parentId : null
  const anchor = 'parentId' in input
    ? (await getComment(tx, scope.tenantId, formId, input.parentId, schema, true, authority)).anchor : input.anchor ?? null
  if (!parentId && !anchorExists(schema, anchor)) throw new WfError('validation.comment_anchor', 'The comment anchor was not found in the draft')
  const id = newId('cmt')
  await tx.query(`
    INSERT INTO core.comments (id, tenant_id, subject_type, subject_id, anchor, parent_id, body, author_id)
    VALUES ($1, $2, 'form', $3, $4::jsonb, $5, $6, $7)
  `, [id, scope.tenantId, formId, anchor, parentId, input.body, scope.actor.id])
  await commentChanged(tx, formId, id)
  return getComment(tx, scope.tenantId, formId, id, schema, false, authority)
}

export async function resolveComment(tx: OutboxTransaction, tenantId: string, formId: string, id: string, schema: FormSchema,
  resolved: boolean, authority: SqlExecutor = tx) {
  const [updated] = await tx.query(`
    UPDATE core.comments c SET resolved_at = CASE WHEN $4::boolean THEN statement_timestamp() ELSE NULL END
    WHERE ${scopeFilter} AND c.id = $3 AND c.parent_id IS NULL AND (c.resolved_at IS NOT NULL) IS DISTINCT FROM $4::boolean
    RETURNING c.id
  `, [tenantId, formId, id, resolved])
  if (updated) await commentChanged(tx, formId, id)
  return getComment(tx, tenantId, formId, id, schema, true, authority)
}
