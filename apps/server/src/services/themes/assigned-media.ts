import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import { themeImageIdSchema } from '@wrongform/kernel'
import { fileLinkSchema } from '../files/private-file-links.js'

const assignedImage = fileLinkSchema.extend({ id: themeImageIdSchema, logo: v.boolean(), background: v.boolean(),
  size: v.number().int().nonnegative(), sha256: v.string().regex(/^[0-9a-f]{64}$/u), protectedContent: v.boolean() })

export async function assignedThemeMedia(tx: SqlExecutor, tenantId: string, formId: string, scope: {
  readonly themeId?: string
  readonly fileId?: string
  readonly adapters?: readonly string[]
}) {
  const rows = await tx.query(`
    SELECT file.id, file.adapter, file.storage_key AS "storageKey", file.name, file.mime, reference.logo, reference.background,
      file.size::float8 AS size, file.sha256, file.content_key_version IS NOT NULL AS "protectedContent"
    FROM core.forms form
    JOIN core.themes theme ON theme.tenant_id = form.tenant_id AND theme.id = form.theme_id
    JOIN core.files file ON file.tenant_id = theme.tenant_id AND file.owner_type = 'theme' AND file.owner_id = theme.id
      AND file.id IN (theme.logo_file_id, theme.tokens #>> '{layout,background,value}')
    CROSS JOIN LATERAL (
      SELECT COALESCE(file.id = theme.logo_file_id, false) AS logo,
        COALESCE(theme.tokens #>> '{layout,background,kind}' = 'image' AND
          file.id = theme.tokens #>> '{layout,background,value}', false) AS background
    ) reference
    WHERE form.tenant_id = $1 AND form.id = $2 AND form.deleted_at IS NULL
      AND ($3::text IS NULL OR theme.id = $3) AND ($4::text IS NULL OR file.id = $4)
      AND ($5::text[] IS NULL OR file.adapter = ANY($5::text[]))
      AND file.status = 'clean' AND file.sha256 IS NOT NULL AND file.mime IN ('image/png','image/jpeg','image/webp')
      AND (reference.logo OR reference.background)
  `, [tenantId, formId, scope.themeId ?? null, scope.fileId ?? null, scope.adapters ?? null])
  return rows.map(row => assignedImage.parse(row))
}
