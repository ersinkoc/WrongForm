import { expect, test, vi } from 'vitest'
import { compareTenantMoveInventories, readTenantMoveInventory } from './tenant-move-inventory.js'

const forms = { schema: 'core', name: 'forms', tenantPolicy: true, foreignKeys: ['core.workspaces', 'core.themes'] }
const kv = { schema: 'plugin_antiabuse', name: 'kv', tenantPolicy: true, foreignKeys: [] }

test('classifies live data, primary identities and partition maintenance without reading tenant rows', async () => {
  const query = vi.fn(async () => [
    { schema: 'core', name: 'users', tenantPolicy: false, foreignKeys: [] },
    { schema: 'core', name: 'memberships', tenantPolicy: true, foreignKeys: ['core.users'] },
    { schema: 'core', name: 'password_recovery_challenges', tenantPolicy: false, foreignKeys: ['core.users'] },
    { schema: 'core', name: 'google_sheets_oauth_states', tenantPolicy: true, foreignKeys: ['core.tenants'] },
    { schema: 'core', name: 'google_sheets_form_mappings', tenantPolicy: true, foreignKeys: ['core.tenants'] },
    { schema: 'core', name: 'google_sheets_row_reservations', tenantPolicy: true, foreignKeys: ['core.tenants'] },
    { schema: 'core', name: 'submissions_next', tenantPolicy: false, foreignKeys: [] },
    forms,
    kv,
  ])
  await expect(readTenantMoveInventory({ query })).resolves.toEqual([
    { schema: 'core', name: 'users', scope: 'primary', foreignKeys: [] },
    { schema: 'core', name: 'memberships', scope: 'primary', foreignKeys: ['core.users'] },
    { schema: 'core', name: 'password_recovery_challenges', scope: 'primary', foreignKeys: ['core.users'] },
    { schema: 'core', name: 'google_sheets_oauth_states', scope: 'primary', foreignKeys: ['core.tenants'] },
    { schema: 'core', name: 'google_sheets_form_mappings', scope: 'primary', foreignKeys: ['core.tenants'] },
    { schema: 'core', name: 'google_sheets_row_reservations', scope: 'primary', foreignKeys: ['core.tenants'] },
    { schema: 'core', name: 'submissions_next', scope: 'maintenance', foreignKeys: [] },
    { schema: 'core', name: 'forms', scope: 'tenant', foreignKeys: ['core.themes', 'core.workspaces'] },
    { schema: 'plugin_antiabuse', name: 'kv', scope: 'tenant', foreignKeys: [] },
  ])
  expect(query).toHaveBeenCalledOnce()
  expect(query).toHaveBeenCalledWith(expect.stringContaining('NOT relation.relispartition'))
})

test.each([
  { row: { ...forms, name: 'new_forms' }, code: 'db.tenant_move_unknown_relation' },
  { row: { ...forms, tenantPolicy: false }, code: 'db.tenant_move_relation_unscoped' },
  { row: { ...kv, tenantPolicy: false }, code: 'db.tenant_move_relation_unscoped' },
])('rejects catalog entries with $code', async ({ row, code }) => {
  await expect(readTenantMoveInventory({ query: async () => [row] })).rejects.toMatchObject({ code })
})

test('compares live tenant roots and dependencies across physical databases', async () => {
  const source = await readTenantMoveInventory({ query: async () => [forms, kv,
    { schema: 'core', name: 'submissions_previous', tenantPolicy: false, foreignKeys: [] },
    { schema: 'core', name: 'submission_events_next_other', tenantPolicy: false, foreignKeys: [] }] })
  const target = await readTenantMoveInventory({ query: async () => [kv, forms] })
  expect(() => compareTenantMoveInventories(source, target)).not.toThrow()
  expect(() => compareTenantMoveInventories(source, target.slice(1)))
    .toThrow(expect.objectContaining({ code: 'db.tenant_move_inventory_mismatch' }))
  const changed = await readTenantMoveInventory({ query: async () => [kv,
    { ...forms, foreignKeys: ['core.workspaces'] }] })
  expect(() => compareTenantMoveInventories(source, changed))
    .toThrow(expect.objectContaining({ code: 'db.tenant_move_inventory_mismatch' }))
  const foreignTargetChanged = await readTenantMoveInventory({ query: async () => [kv,
    { ...forms, foreignKeys: ['core.tenants', 'core.workspaces'] }] })
  expect(() => compareTenantMoveInventories(source, foreignTargetChanged))
    .toThrow(expect.objectContaining({ code: 'db.tenant_move_inventory_mismatch' }))
  const unknown = await readTenantMoveInventory({ query: async () => [kv, { ...forms, name: 'themes' }] })
  expect(() => compareTenantMoveInventories(source, unknown))
    .toThrow(expect.objectContaining({ code: 'db.tenant_move_inventory_mismatch' }))
})
