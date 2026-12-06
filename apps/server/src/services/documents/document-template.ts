import { v } from '@oxog/vld'
import { documentTemplateIdSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'

const storedTemplate = v.strictObject({
  id: documentTemplateIdSchema, kind: v.enum(['auto', 'designed', 'overlay']),
  version: v.number().int().positive(), definition: v.unknown(),
})

type TemplateKernel = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>

export async function resolveDocumentDesigner(tx: SqlExecutor, kernel: TemplateKernel, tenantId: string) {
  const designer = kernel.registries.pdfLayouts.get('pdf-designer/designed')
  if (!designer) return
  const effective = await effectivePluginInstallations(tx, tenantId)
  const installed = effective.get(designer.pluginId)
  return installed && kernel.isCurrentPlugin?.(designer.pluginId, installed.candidate) ? designer : undefined
}

export async function readDocumentTemplate(tx: SqlExecutor, kernel: TemplateKernel, tenantId: string, formId: string, id: string, version?: number) {
  const [stored] = await tx.query(`
    SELECT t.id, t.kind, v.version, v.definition FROM core.document_templates t
    JOIN core.document_template_versions v ON v.tenant_id = t.tenant_id AND v.template_id = t.id
      AND v.version = COALESCE($4::integer, t.current_version)
    WHERE t.tenant_id = $1 AND t.id = $2 AND (t.form_id IS NULL OR t.form_id = $3)
  `, [tenantId, id, formId, version ?? null])
  if (!stored) throw new WfError('documents.not_found', 'The document template version was not found')
  const template = storedTemplate.parse(stored)
  switch (template.kind) {
    case 'auto':
      return { id: template.id, version: template.version, kind: 'auto' as const }
    case 'designed': {
      const layout = await resolveDocumentDesigner(tx, kernel, tenantId)
      if (!layout) throw new WfError('plugin.unavailable', 'The PDF designer is unavailable')
      const plan = layout.plan(template.definition)
      return { id: template.id, version: template.version, kind: 'designed' as const, definition: template.definition, layout, plan }
    }
    default:
      throw new WfError('validation.document_template', 'This template requires a different document renderer')
  }
}
