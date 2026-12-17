import { describeForm } from '@wrongform/builder-core'
import type { FormSchema, Node, NodeId } from '@wrongform/builder-core'
import { migrateSchema, WfError } from '@wrongform/kernel'
import type { McpFormSnapshot, McpFormSnapshotInput, TenantContentRouter } from '@wrongform/kernel'
import { loadDraft } from '../drafts/draft-history.js'
import { requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

export function sensitiveNodeIds(schema: FormSchema) {
  return new Set(Object.values(schema.nodes)
    .filter(node => node.kind === 'field' && node.sensitive === true)
    .map(node => node.id))
}

export function projectSchema(schema: FormSchema, hidden: ReadonlySet<NodeId> = sensitiveNodeIds(schema)) {
  if (hidden.size === 0) return { schema, redacted: false }
  const visibleChildren = (children: readonly NodeId[]) => children.filter(id => !hidden.has(id))
  const nodes: [NodeId, Node][] = []
  for (const node of Object.values(schema.nodes)) {
    if (!hidden.has(node.id)) {
      nodes.push([node.id, 'children' in node ? { ...node, children: visibleChildren(node.children) } : node])
    }
  }
  return {
    schema: { ...schema, nodes: Object.fromEntries(nodes),
      pages: schema.pages.map(page => ({ ...page, children: visibleChildren(page.children) })) },
    redacted: true,
  }
}

export function createMcpFormSnapshots(kernel: TenantManagementKernel, content?: Pick<TenantContentRouter, 'read'>) {
  const read = withFormReadScope(kernel, content)
  return async ({ formId, version }: McpFormSnapshotInput): Promise<McpFormSnapshot | null> => {
    const snapshot = await read(async (tx, scope, authority) => {
      if (version === undefined) {
        const { workspaceId, schema, title, rev } = await loadDraft(tx, scope, formId)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
        return { schema, title, locale: scope.locale, source: { kind: 'draft', revision: rev } as const }
      }
      const { title } = await loadForm(tx, scope, formId, 'forms:read', false, authority)
      const [row] = await tx.query(`
        SELECT schema FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND version = $3
      `, [scope.tenantId, formId, version])
      if (!row) return null
      const schema = migrateSchema(row.schema)
      if (!schema.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
      return { schema: schema.data, title, locale: scope.locale, source: { kind: 'published', version } as const }
    }).catch((error: unknown) => {
      if (error instanceof WfError && ['forms.not_found', 'workspace.not_found', 'auth.forbidden'].includes(error.code)) return null
      throw error
    })
    if (!snapshot) return null
    const { schema, redacted } = projectSchema(snapshot.schema)
    const { title, source, locale } = snapshot
    return { formId, title, source, schema, redacted, description: describeForm(schema, locale, { title }) }
  }
}
