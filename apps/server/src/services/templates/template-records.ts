import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

export const templateColumns = `id, name, category, locale, CASE WHEN tenant_id IS NULL THEN 'system' ELSE 'tenant' END AS source`

export async function loadTemplate(tx: SqlExecutor, tenantId: string, id: string) {
  const [row] = await tx.query(`SELECT ${templateColumns}, schema FROM core.templates WHERE id = $1 AND (tenant_id = $2 OR tenant_id IS NULL)`, [id, tenantId])
  if (!row) throw new WfError('templates.not_found', 'The template was not found')
  return row
}
