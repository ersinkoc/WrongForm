import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

export const templateColumns = `id, name, category, locale, CASE WHEN tenant_id IS NULL THEN 'system' ELSE 'tenant' END AS source`

export async function loadTemplate(tx: SqlExecutor, tenantId: string, id: string, authority = tx) {
  const [local] = await tx.query(`SELECT ${templateColumns}, schema FROM core.templates
    WHERE id = $1 AND (tenant_id = $2 OR ($3::boolean AND tenant_id IS NULL))`, [id, tenantId, tx === authority])
  const row = local ?? (tx === authority ? undefined : (await authority.query(`SELECT ${templateColumns}, schema FROM core.templates
    WHERE id = $1 AND tenant_id IS NULL`, [id]))[0])
  if (!row) throw new WfError('templates.not_found', 'The template was not found')
  return row
}
