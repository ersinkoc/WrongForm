import { expect, test, vi } from 'vitest'
import { RequestContextStore } from '../context/request-context.js'
import type { RequestContext } from '../context/request-context.js'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { EventCatalog } from '../events/catalog.js'
import { LocalEventNotifications } from '../events/local.js'
import { can, createPermissionResolver, permissionCatalog, systemRolePermissions } from './authorization.js'

const permissions = [
  'forms:read', 'forms:create', 'forms:edit', 'forms:publish', 'forms:delete', 'forms:comment',
  'blocks:manage', 'links:manage', 'submissions:read', 'submissions:read_sensitive', 'submissions:edit',
  'submissions:comment', 'submissions:delete', 'submissions:export', 'documents:read', 'documents:generate',
  'documents:manage', 'workflows:manage', 'datasets:manage', 'webhooks:manage', 'themes:manage', 'domains:manage',
  'members:manage', 'roles:manage', 'workspaces:manage', 'apikeys:manage', 'plugins:read', 'plugins:manage',
  'tenant:read', 'tenant:manage', 'audit:read', 'ai:use', 'analytics:read', 'analytics:manage', 'gdpr:manage',
]

test('uses the documented matrix for every system role and catalog permission', () => {
  expect(permissionCatalog).toEqual(permissions)
  const expected: Readonly<Record<string, readonly string[]>> = {
    owner: permissions,
    admin: permissions.filter(permission => permission !== 'tenant:manage'),
    editor: [...permissions.filter(permission => permission.startsWith('forms:')),
      'blocks:manage', 'links:manage', 'documents:manage', 'workflows:manage', 'datasets:manage',
      'submissions:read', 'ai:use', 'analytics:read'],
    reviewer: ['forms:read', 'submissions:read', 'submissions:edit', 'submissions:comment', 'documents:read', 'documents:generate', 'analytics:read'],
    viewer: ['forms:read', 'submissions:read', 'analytics:read'],
  }
  for (const [role, granted] of Object.entries(systemRolePermissions)) {
    for (const permission of permissions) {
      expect(can({ tenant: new Set(granted), workspaces: new Map() }, permission), `${role} / ${permission}`)
        .toBe(expected[role]?.includes(permission))
    }
    expect(granted).not.toContain('forms:*')
  }
  expect(Object.keys(systemRolePermissions)).toEqual(Object.keys(expected))
})

const activeRow = {
  status: 'active', permissions: ['forms:read'], workspaces: [
    { id: 'grandchild', parentId: 'child', permissions: [] },
    { id: 'root', parentId: null, permissions: ['forms:edit', 'forms:edit'] },
    { id: 'child', parentId: 'root', permissions: ['forms:publish'] },
    { id: 'other', parentId: 'root', permissions: [] },
    { id: 'isolated', parentId: null, permissions: [] },
    { id: 'loop1', parentId: 'loop2', permissions: ['tenant:manage'] },
    { id: 'loop2', parentId: 'loop1', permissions: [] },
  ],
}

function fixture() {
  const query = vi.fn<SqlExecutor['query']>()
  const db: Pick<DatabasePools, 'withTenant'> = { withTenant(tenantId, run) {
    expect(['tenant', 'other-tenant']).toContain(tenantId)
    return run({ query })
  } }
  const requests = new RequestContextStore()
  const events = new LocalEventNotifications()
  const resolver = createPermissionResolver(db, requests, events)
  const request: RequestContext = {
    requestId: 'req_fixture', actor: null, tenantId: null, now: new Date(0), locale: 'tr',
    permissions: { tenant: new Set(), workspaces: new Map() },
  }
  return { query, events, resolver, request, requests }
}

test('expands grants through rooted workspaces and evaluates tenant and workspace scope', async () => {
  const { query, resolver } = fixture()
  query.mockResolvedValueOnce([activeRow])
  const grants = await resolver.resolvePermissions('user', 'tenant')
  if (!grants) expect.unreachable('Expected an active member')
  expect(query.mock.lastCall?.[1]).toEqual(['user', 'tenant'])
  expect(grants.tenant).toEqual(new Set(['forms:read']))
  expect(grants.workspaces).toEqual(new Map([
    ['root', new Set(['forms:edit'])], ['child', new Set(['forms:edit', 'forms:publish'])],
    ['grandchild', new Set(['forms:edit', 'forms:publish'])], ['other', new Set(['forms:edit'])],
  ]))
  expect(can(grants, 'forms:read', { workspaceId: 'isolated' })).toBe(true)
  expect(can(grants, 'forms:edit')).toBe(false)
  expect(can(grants, 'forms:edit', {})).toBe(false)
  expect(can(grants, 'forms:publish', { workspaceId: 'root' })).toBe(false)
  expect(can(grants, 'forms:publish', { workspaceId: 'grandchild' })).toBe(true)
  expect(can(grants, 'tenant:manage', { workspaceId: 'loop1' })).toBe(false)
})

test('distinguishes missing membership, suspended tenants and invalid database data', async () => {
  const { query, resolver } = fixture()
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...activeRow, status: 'suspended', workspaces: [] }])
    .mockResolvedValueOnce([{ ...activeRow, status: 'invalid' }])
  await expect(resolver.resolvePermissions('user', 'tenant')).resolves.toBeNull()
  await expect(resolver.resolvePermissions('user', 'tenant')).rejects.toMatchObject({ code: 'tenant.suspended' })
  await expect(resolver.resolvePermissions('user', 'tenant')).rejects.toMatchObject({ code: 'db.invalid_permissions' })
})

test('shares in-flight reads inside the request and refreshes after authorization notices or a failed read', async () => {
  const { query, events, resolver, request, requests } = fixture()
  await requests.run(request, async () => {
    query.mockResolvedValueOnce([activeRow])
    const first = resolver.resolvePermissions('user', 'tenant')
    const nested = await requests.run({ ...request, actor: { kind: 'user', id: 'user' }, tenantId: 'tenant' }, async () =>
      resolver.resolvePermissions('user', 'tenant'))
    expect(nested).toEqual(await first)
    expect(query).toHaveBeenCalledTimes(1)
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([])
    await expect(resolver.resolvePermissions('other-user', 'tenant')).resolves.toBeNull()
    await expect(resolver.resolvePermissions('user', 'other-tenant')).resolves.toBeNull()
    await expect(resolver.resolvePermissions('other-user', 'tenant')).resolves.toBeNull()
    expect(query).toHaveBeenCalledTimes(3)

    const catalog = new EventCatalog()
    for (const [type, payload] of [
      ['member.updated', { userId: 'user', roleKey: 'viewer' }],
      ['role.updated', { key: 'viewer' }],
      ['workspace.grants_changed', { workspaceId: 'child' }],
      ['tenant.suspended', { slug: 'tenant', planId: 'plan' }],
    ] as const) {
      expect(catalog.parse(type, payload)).toEqual({ data: payload, version: 1 })
      events.publish({ id: 'event', type, tenantId: 'tenant' })
      query.mockResolvedValueOnce([activeRow])
      expect(await resolver.resolvePermissions('user', 'tenant')).toEqual(nested)
    }
    expect(query).toHaveBeenCalledTimes(7)
    events.publish({ id: 'event', type: 'role.updated', tenantId: 'tenant' })
    const problem = new Error('database unavailable')
    query.mockRejectedValueOnce(problem).mockResolvedValueOnce([activeRow])
    await expect(resolver.resolvePermissions('user', 'tenant')).rejects.toBe(problem)
    await expect(resolver.resolvePermissions('user', 'tenant')).resolves.toEqual(nested)
  })
  query.mockResolvedValueOnce([])
  await requests.run({ ...request }, async () => {
    await expect(resolver.resolvePermissions('user', 'tenant')).resolves.toBeNull()
  })
  expect(query).toHaveBeenCalledTimes(10)
  resolver.stop()
})
