import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import {
  createThemeSchema, patchThemeSchema, scopedThemeCssSchema, themeIdSchema, themeSchema, themesPageSchema,
  themeSummarySchema, validateThemeCssSchema,
} from '../../api/schemas/themes.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn, versioned } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import { sanitizeThemeCss } from './css-sanitizer.js'

const path = '/api/v1/themes'
const detail = `${path}/{id}` as const
const noStore = { 'Cache-Control': 'no-store' }
const summaryColumns = 'id, name, archived_at AS "archivedAt", updated_at AS "updatedAt"'
const columns = `${summaryColumns}, tokens, custom_css AS "customCss", logo_file_id AS "logoFileId", created_at AS "createdAt"`
const idParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: themeIdSchema }
const archiveFilter: HttpParameter = { in: 'query', name: 'archived', required: false, schema: v.enum(['true', 'false']) }
const recordResponse = { 200: { description: 'Organization theme', schema: themeSchema, headers: etagHeader } }
const rowSchema = themeSchema.extend({ updatedAt: v.date(), createdAt: v.date(), archivedAt: v.date().nullable() })
const summaryRow = themeSummarySchema.extend({ updatedAt: v.date(), archivedAt: v.date().nullable() })
const requestLimit = 132 * 1024
type Theme = v.infer<typeof themeSchema>

function readTheme(value: unknown): Theme {
  const { createdAt, updatedAt, archivedAt, ...record } = rowSchema.parse(value)
  return { ...record, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(), archivedAt: archivedAt?.toISOString() ?? null }
}

function readSummary(value: unknown) {
  const { updatedAt, archivedAt, ...record } = summaryRow.parse(value)
  return { ...record, updatedAt: updatedAt.toISOString(), archivedAt: archivedAt?.toISOString() ?? null }
}

function checkedCss(css: string, field: 'css' | 'customCss'): string {
  const checked = sanitizeThemeCss(css)
  if (!checked.success) throw new WfError('validation.theme_css', 'The theme CSS is invalid', {
    issues: [{ code: checked.issue.code, path: [field, checked.issue.offset], message: 'Unsupported form CSS' }],
  })
  return checked.css
}

function editableCss(source: string | null): string | null {
  if (source === null) return null
  return checkedCss(source, 'customCss') ? source : null
}

async function loadTheme(tx: SqlExecutor, tenantId: string, id: string, lock = false) {
  const [row] = await tx.query(`
    SELECT ${columns}, ${revisionColumn} FROM core.themes WHERE tenant_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, id])
  return versioned('theme', row, readTheme)
}

async function updateTheme(tx: OutboxTransaction, tenantId: string, theme: Theme, archived: boolean) {
  const [row] = await tx.query(`
    UPDATE core.themes SET name = $3, tokens = $4::jsonb, custom_css = $5, revision = revision + 1,
      updated_at = clock_timestamp(), archived_at = CASE WHEN $6 THEN clock_timestamp() ELSE NULL END, logo_file_id = $7
    WHERE tenant_id = $1 AND id = $2 RETURNING ${columns}, ${revisionColumn}
  `, [tenantId, theme.id, theme.name, theme.tokens, theme.customCss, archived, theme.logoFileId])
  const updated = versioned('theme', row, readTheme)
  await tx.emit(archived ? 'theme.archived' : 'theme.updated', {}, { subject: { type: 'theme', id: theme.id } })
  return updated
}

async function checkThemeMedia(tx: SqlExecutor, tenantId: string, themeId: string, input: v.infer<typeof patchThemeSchema>) {
  const background = input.tokens?.layout?.background
  const images = [...new Set([input.logoFileId, background?.kind === 'image' ? background.value : undefined]
    .filter((id): id is string => typeof id === 'string'))]
  if (!images.length) return
  const rows = await tx.query(`
    SELECT id FROM core.files WHERE tenant_id = $1 AND owner_type = 'theme' AND owner_id = $2 AND id = ANY($3::text[])
      AND status = 'clean' AND sha256 IS NOT NULL AND mime IN ('image/png','image/jpeg','image/webp')
    ORDER BY id FOR SHARE
  `, [tenantId, themeId, images])
  if (rows.length !== images.length) throw new WfError('validation.theme_media', 'Choose clean images uploaded to this theme')
}

export function createThemeRoutes(kernel: Pick<WrongformKernel, 'requests' | 'events'>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'themes:manage', undefined, content)
  return [{
    path, method: 'get', operationId: 'listThemes', summary: 'List organization themes',
    authentication: 'required', parameters: [...paging, archiveFilter],
    responses: { 200: { description: 'Theme page', schema: themesPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'themes', themeIdSchema)
      const archived = new URL(request.url).searchParams.get('archived') === 'true'
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${summaryColumns} FROM core.themes WHERE tenant_id = $1 AND ($2::text IS NULL OR id > $2)
          AND archived_at IS ${archived ? 'NOT NULL' : 'NULL'} ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page('themes', rows.map(readSummary), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'createTheme', summary: 'Create an organization theme',
    authentication: 'required', parameters: [idempotencyKey], body: createThemeSchema, maxBodyBytes: requestLimit,
    responses: { 201: { description: 'Created theme', schema: themeSchema, headers: etagHeader } },
  }, async ({ request }, input) => {
    const theme = await mutate(async (tx, { tenantId, actor }) => {
      const { name, tokens } = input
      if (tokens.layout?.background?.kind === 'image') throw new WfError('validation.theme_media', 'Save the theme before attaching an image')
      const customCss = editableCss(input.customCss)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'theme.create' }, request.headers.get('idempotency-key'),
        [name, JSON.stringify(tokens), customCss], themeSchema, async () => {
          const id = newId('thm')
          const [row] = await tx.query(`
            INSERT INTO core.themes (id, tenant_id, name, tokens, custom_css) VALUES ($1,$2,$3,$4::jsonb,$5)
            RETURNING ${columns}
          `, [id, tenantId, name, tokens, customCss])
          const created = readTheme(row)
          await tx.emit('theme.created', {}, { subject: { type: 'theme', id } })
          return created
        })
    })
    return jsonResponse(theme, 201, { ...noStore, ETag: recordTag(['theme', theme.id, '1']) })
  }), jsonBodyRoute({
    path: `${path}/validate-css`, method: 'post', operationId: 'validateThemeCss', summary: 'Validate and scope form styling',
    authentication: 'required', body: validateThemeCssSchema, maxBodyBytes: requestLimit,
    responses: { 200: { description: 'Scoped form CSS', schema: scopedThemeCssSchema } },
  }, async (_, { css }) => jsonResponse(await read(async () => ({ css: checkedCss(css, 'css') })), 200, noStore)), {
    path: detail, method: 'get', operationId: 'getTheme', summary: 'Read an organization theme',
    authentication: 'required', parameters: [idParameter], responses: recordResponse,
    async handler({ params }) {
      const theme = await read((tx, { tenantId }) => loadTheme(tx, tenantId, themeIdSchema.parse(params.id)))
      return jsonResponse(theme.body, 200, { ...noStore, ETag: theme.etag })
    },
  }, jsonBodyRoute({
    path: detail, method: 'patch', operationId: 'updateTheme', summary: 'Update or restore an organization theme',
    authentication: 'required', parameters: [idParameter, ifMatch], body: patchThemeSchema, maxBodyBytes: requestLimit, responses: recordResponse,
  }, async ({ request, params }, input) => {
    if (Object.keys(input).length === 0) throw new WfError('validation.failed', 'Choose at least one theme field to update')
    const id = themeIdSchema.parse(params.id)
    const next = await mutate(async (tx, { tenantId }) => {
      const current = await loadTheme(tx, tenantId, id, true)
      checkRevision(request, current.etag)
      if (current.body.archivedAt !== null && input.archived !== false) {
        throw new WfError('conflict.theme_archived', 'Restore the theme before editing it')
      }
      const { name = current.body.name, tokens = current.body.tokens } = input
      const customCss = input.customCss === undefined ? current.body.customCss : editableCss(input.customCss)
      const logoFileId = input.logoFileId === undefined ? current.body.logoFileId : input.logoFileId
      await checkThemeMedia(tx, tenantId, id, input)
      return updateTheme(tx, tenantId, { ...current.body, name, tokens, customCss, logoFileId }, false)
    })
    return jsonResponse(next.body, 200, { ...noStore, ETag: next.etag })
  }), {
    path: detail, method: 'delete', operationId: 'archiveTheme', summary: 'Archive an organization theme',
    authentication: 'required', parameters: [idParameter, ifMatch],
    responses: { 204: { description: 'Theme archived' } },
    async handler({ request, params }) {
      const id = themeIdSchema.parse(params.id)
      await mutate(async (tx, { tenantId }) => {
        const current = await loadTheme(tx, tenantId, id, true)
        checkRevision(request, current.etag)
        if (current.body.archivedAt === null) await updateTheme(tx, tenantId, current.body, true)
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
