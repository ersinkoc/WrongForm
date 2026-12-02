import { v } from '@oxog/vld'
import type { DraftCheckIssue } from '@wrongform/builder-core'
import { fileRefSchema, type SqlExecutor, type formSchema } from '@wrongform/kernel'
import { respondentFileIdSchema } from './tus-protocol.js'

const mediaMime = v.enum(['image/png', 'image/jpeg', 'image/webp'])
const authoredFile = fileRefSchema.extend({ fileId: respondentFileIdSchema, mime: mediaMime })

export async function inspectFormMedia(tx: SqlExecutor, tenantId: string, workspaceId: string, schema: v.infer<typeof formSchema>, lock = false) {
  const issues: DraftCheckIssue[] = []
  const references: { fileId: string; path: string[]; drawing?: v.infer<typeof authoredFile> }[] = []
  const unavailable = (path: string[]) => issues.push({
    severity: 'error', code: 'form.media_unavailable', path,
  })
  for (const node of Object.values(schema.nodes)) {
    if (node.kind === 'display' && node.type === 'core-display/image' && node.props.fileId !== undefined) {
      const path = ['nodes', node.id, 'props', 'fileId']
      const parsed = respondentFileIdSchema.safeParse(node.props.fileId)
      if (parsed.success) references.push({ fileId: parsed.data, path })
      else unavailable(path)
    }
    if (node.kind === 'field' && node.type === 'core-fields/drawing' && node.props.background !== undefined) {
      const path = ['nodes', node.id, 'props', 'background']
      const parsed = authoredFile.safeParse(node.props.background)
      if (parsed.success) references.push({ fileId: parsed.data.fileId, drawing: parsed.data, path })
      else unavailable(path)
    }
  }
  if (!references.length) return { issues, fileIds: [] }
  const ids = [...new Set(references.map(reference => reference.fileId))]
  const rows = await tx.query(`
    SELECT id AS "fileId", name, mime, size::float8 AS size FROM core.files
    WHERE tenant_id = $1 AND media_workspace_id = $2 AND id = ANY($3::text[])
      AND owner_type = 'form_media' AND status = 'clean' AND sha256 IS NOT NULL
      AND mime IN ('image/png','image/jpeg','image/webp')
    ${lock ? 'ORDER BY id FOR SHARE' : ''}
  `, [tenantId, workspaceId, ids])
  const byId = new Map(rows.map(row => {
    const file = authoredFile.parse(row)
    return [file.fileId, file]
  }))
  const fileIds = new Set<string>()
  for (const { fileId, path, drawing } of references) {
    const file = byId.get(fileId)
    if (!file || drawing && (drawing.name !== file.name || drawing.mime !== file.mime || drawing.size !== file.size)) unavailable(path)
    else fileIds.add(fileId)
  }
  return { issues, fileIds: [...fileIds] }
}
