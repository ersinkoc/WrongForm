import { beforeEach, expect, test, vi } from 'vitest'
import type { DatabaseDriver, DatabasePool, DatabasePools, SqlExecutor } from './pools.js'
import { openDedicatedDatabaseTarget } from './routing.js'
import { createTenantContentReader } from './tenant-content-reader.js'

vi.mock('./routing.js', async importOriginal => ({
  ...await importOriginal<typeof import('./routing.js')>(),
  openDedicatedDatabaseTarget: vi.fn(),
}))

const tenant = 'tnt_00000000000000000000000000'
const other = 'tnt_00000000000000000000000001'
const driver = vi.fn<DatabaseDriver>()
const authority = (dbTarget: string): SqlExecutor => ({ query: async () => [{ db_target: dbTarget }] })

function fixture(owner = tenant, status = 'active') {
  const close = vi.fn(async () => {})
  const closeInstaller = vi.fn(async () => {})
  const sql = { query: vi.fn<SqlExecutor['query']>(async () => [{ status }]) }
  const platform = { query: vi.fn<SqlExecutor['query']>(async statement => {
    if (statement.includes('to_regclass')) return [{ present: true }]
    if (statement.includes('core.dedicated_database_owner')) return [{ tenant_id: owner, target_ref: 'tenant-a' }]
    return status === 'active' ? [{ id: owner }] : []
  }) }
  const snapshot = vi.fn()
  const database: DatabasePools = {
    withTenant: async (id, run, options) => {
      snapshot(id, options)
      return run(sql)
    },
    withPlatform: async (_operation, run) => run(platform),
    close,
  }
  const installation: DatabasePool = { ...sql, transaction: async run => run(sql), close: closeInstaller }
  vi.mocked(openDedicatedDatabaseTarget).mockResolvedValue({ installation, database })
  return { database, sql, platform, close, closeInstaller, snapshot }
}

beforeEach(() => { vi.mocked(openDedicatedDatabaseTarget).mockReset() })

test('uses the existing shared transaction and opens no dedicated pool', async () => {
  const { database } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  const primary = authority('shared')
  await expect(router.read(tenant, primary, async tx => tx === primary)).resolves.toBe(true)
  expect(openDedicatedDatabaseTarget).not.toHaveBeenCalled()
  await router.close()
})

test('coalesces target pool startup and checks each read in a tenant snapshot', async () => {
  const { database, sql, close, closeInstaller, snapshot } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  const read = () => router.read(tenant, authority('dedicated:tenant-a'), async tx => tx === sql)
  await expect(Promise.all([read(), read()])).resolves.toEqual([true, true])
  expect(openDedicatedDatabaseTarget).toHaveBeenCalledOnce()
  expect(closeInstaller).toHaveBeenCalledOnce()
  expect(snapshot.mock.calls).toEqual([[tenant, { snapshot: true }], [tenant, { snapshot: true }]])
  await Promise.all([router.close(), router.close()])
  expect(close).toHaveBeenCalledOnce()
  await expect(read()).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
})

test('locks the two placement records and opens a writable tenant transaction', async () => {
  const { database, sql, snapshot } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  const primary = { query: vi.fn<SqlExecutor['query']>(async () => [{ db_target: 'dedicated:tenant-a' }]) }
  const update = vi.fn(async (tx: SqlExecutor) => tx === sql)
  expect(await router.write(tenant, primary, update)).toBe(true)
  expect(primary.query).toHaveBeenCalledWith(expect.stringContaining("status = 'active' FOR SHARE"), [tenant])
  expect(sql.query).toHaveBeenCalledWith('SELECT status FROM core.tenants WHERE id = $1 FOR SHARE', [tenant])
  expect(snapshot).toHaveBeenCalledWith(tenant, undefined)
  expect(update).toHaveBeenCalledExactlyOnceWith(sql)
  await router.close()
})

test.each([{ owner: other, status: 'active' }, { owner: tenant, status: 'suspended' }])(
  'fails closed for an incorrect owner or a suspended target', async ({ owner, status }) => {
    const { database } = fixture(owner, status)
    const router = createTenantContentReader(database, undefined, driver)
    const read = vi.fn()
    await expect(router.read(tenant, authority('dedicated:tenant-a'), read)).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
    expect(read).not.toHaveBeenCalled()
    await router.close()
  },
)

test('retries a failed target connection and preserves errors from the content operation', async () => {
  const { database } = fixture()
  vi.mocked(openDedicatedDatabaseTarget).mockRejectedValueOnce(new Error('Unavailable target'))
  const router = createTenantContentReader(database, undefined, driver)
  const primary = authority('dedicated:tenant-a')
  const read = vi.fn().mockResolvedValueOnce('restored')
  await expect(router.read(tenant, primary, read)).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
  await expect(router.read(tenant, primary, read)).resolves.toBe('restored')
  const applicationError = new Error('Rejected content operation')
  await expect(router.read(tenant, primary, async () => { throw applicationError })).rejects.toBe(applicationError)
  await router.close()
})

test('prevents a pending primary lookup from opening a pool after shutdown', async () => {
  const { database } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  let release = () => {}
  const pending = new Promise<Awaited<ReturnType<SqlExecutor['query']>>>(resolve => {
    release = () => resolve([{ db_target: 'dedicated:tenant-a' }])
  })
  const read = router.read(tenant, { query: () => pending }, vi.fn())
  await router.close()
  release()
  await expect(read).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
  expect(openDedicatedDatabaseTarget).not.toHaveBeenCalled()
})

test('references only a committed active key version through the verified target platform connection', async () => {
  const { database, platform, sql } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  const primary = { query: vi.fn<SqlExecutor['query']>(async () => [{ db_target: 'dedicated:tenant-a' }]) }
  await router.referenceFileKey(tenant, primary, 4)
  expect(primary.query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('k.retired_at IS NULL'), [tenant, 4])
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.file_key_references'), [tenant, 4])
  expect(sql.query).not.toHaveBeenCalled()
  await expect(router.referenceFileKey(tenant, { query: async () => [] }, 5)).rejects.toMatchObject({ code: 'encryption.key_unavailable' })
  await expect(router.referenceFileKey(tenant, authority('shared'), 4)).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
  await router.close()
  await expect(router.referenceFileKey(tenant, primary, 4)).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
})

test.each([{ owner: other, status: 'active' }, { owner: tenant, status: 'suspended' }])(
  'does not project a key to another owner or a suspended target', async ({ owner, status }) => {
    const { database, platform } = fixture(owner, status)
    const router = createTenantContentReader(database, undefined, driver)
    await expect(router.referenceFileKey(tenant, authority('dedicated:tenant-a'), 4)).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
    expect(platform.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.file_key_references'), expect.anything())
    await router.close()
  },
)

test('writes a builder conversation through the verified platform connection for the current member', async () => {
  const { database, platform, sql } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  const user = 'usr_00000000000000000000000000'
  const primary = { query: vi.fn<SqlExecutor['query']>(async () => [{ db_target: 'dedicated:tenant-a' }]) }
  const save = vi.fn(async (tx: SqlExecutor) => tx === platform)
  await expect(router.writeBuilderThread(tenant, primary, user, save)).resolves.toBe(true)
  expect(primary.query).toHaveBeenCalledWith(expect.stringContaining("member.status = 'active' AND member.user_active"), [tenant, user])
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.tenant_user_references'), [tenant, user])
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('app.assigned_builder_owner'), [tenant + ':' + user])
  expect(sql.query).not.toHaveBeenCalled()
  const error = new Error('Rejected conversation edit')
  await expect(router.writeBuilderThread(tenant, primary, user, async () => { throw error })).rejects.toBe(error)
  const shared = authority('shared')
  await expect(router.writeBuilderThread(tenant, shared, user, async tx => tx === shared)).resolves.toBe(true)
  await expect(router.writeBuilderThread(tenant, { query: async () => [] }, user, save)).rejects.toMatchObject({ code: 'auth.forbidden' })
  await expect(router.writeBuilderThread(tenant, authority('unknown'), user, save)).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
  await router.close()
  await expect(router.writeBuilderThread(tenant, primary, user, save)).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
})

test.each([{ owner: other, status: 'active' }, { owner: tenant, status: 'suspended' }])(
  'refuses a builder conversation write on another owner or suspended target', async ({ owner, status }) => {
    const { database, platform } = fixture(owner, status)
    const router = createTenantContentReader(database, undefined, driver)
    const save = vi.fn()
    await expect(router.writeBuilderThread(tenant, authority('dedicated:tenant-a'), 'usr_00000000000000000000000000', save))
      .rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
    expect(platform.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.tenant_user_references'), expect.anything())
    expect(save).not.toHaveBeenCalled()
    await router.close()
  },
)

test('closes the newly opened runtime pool if releasing the installation connection fails', async () => {
  const { database, close, closeInstaller } = fixture()
  closeInstaller.mockRejectedValueOnce(new Error('Installation connection teardown failed'))
  const router = createTenantContentReader(database, undefined, driver)
  const read = vi.fn()
  await expect(router.read(tenant, authority('dedicated:tenant-a'), read)).rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
  expect(close).toHaveBeenCalledOnce()
  expect(read).not.toHaveBeenCalled()
  await router.close()
  expect(close).toHaveBeenCalledOnce()
})

test('writes assigned workflow notices only for primary members with the inbox channel enabled', async () => {
  const { database, platform, sql } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  const member = 'usr_00000000000000000000000000'
  const muted = 'usr_00000000000000000000000001'
  const notice = { kind: 'task_assigned', target: { taskId: 'wft', submissionId: 'sub', formId: 'frm' },
    source: 'evt', occurredAt: '2026-12-09T08:30:00Z' } as const
  const primary = { query: vi.fn<SqlExecutor['query']>(async statement => {
    if (statement.includes('core.tenant_member_directory')) return [{ user_id: member }]
    return [{ db_target: 'dedicated:tenant-a' }]
  }) }
  await router.writeAssignedWorkflowNotice(tenant, primary, notice, [])
  expect(primary.query).not.toHaveBeenCalled()
  await router.writeAssignedWorkflowNotice(tenant, primary, notice, [member, muted])
  expect(primary.query).toHaveBeenCalledWith(expect.stringContaining('AND workflow_in_app'), [tenant, [member, muted]])
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.tenant_user_references'), [tenant, [member]])
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('app.assigned_workflow_notices'), [tenant])
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.notifications'),
    [tenant, notice.kind, notice.source, notice.target, notice.occurredAt, [expect.stringMatching(/^ntf_/u)], [member]])
  expect(primary.query).toHaveBeenCalledWith(expect.stringContaining('wf_notifications'), [tenant, [member]])
  expect(sql.query).not.toHaveBeenCalled()
  await router.close()
  await expect(router.writeAssignedWorkflowNotice(tenant, primary, notice, [member]))
    .rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
})

test('declines shared placement or a suspended target and skips an empty opted-in recipient set', async () => {
  const { database, platform } = fixture(tenant, 'suspended')
  const router = createTenantContentReader(database, undefined, driver)
  const member = 'usr_00000000000000000000000000'
  const notice = { kind: 'task_assigned', target: { taskId: 'wft', submissionId: 'sub', formId: 'frm' },
    source: 'evt', occurredAt: '2026-12-09T08:30:00Z' } as const
  await expect(router.writeAssignedWorkflowNotice(tenant, authority('shared'), notice, [member]))
    .rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
  const primary = (eligible: boolean) => ({ query: vi.fn<SqlExecutor['query']>(async statement =>
    statement.includes('core.tenant_member_directory') ? (eligible ? [{ user_id: member }] : []) : [{ db_target: 'dedicated:tenant-a' }]) })
  await expect(router.writeAssignedWorkflowNotice(tenant, primary(false), notice, [member])).resolves.toBeUndefined()
  expect(platform.query).not.toHaveBeenCalled()
  await expect(router.writeAssignedWorkflowNotice(tenant, primary(true), notice, [member]))
    .rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
  expect(platform.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.notifications'), expect.anything())
  await router.close()
})

test('opens the target digest writer only for active members subscribed to the daily email', async () => {
  const { database, platform } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  const member = 'usr_00000000000000000000000000'
  const primary = { query: vi.fn<SqlExecutor['query']>(async () => [{ db_target: 'dedicated:tenant-a' }]) }
  const store = vi.fn(async (sql: SqlExecutor) => sql === platform)
  await expect(router.writeAssignedWorkflowDigest(tenant, primary, member, store)).resolves.toBe(true)
  expect(primary.query).toHaveBeenCalledWith(expect.stringContaining('member.workflow_email AND member.workflow_daily_digest'), [tenant, member])
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.tenant_user_references'), [tenant, member])
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('app.assigned_workflow_digest_owner'), [tenant + ':' + member])
  primary.query.mockResolvedValueOnce([])
  await expect(router.writeAssignedWorkflowDigest(tenant, primary, member, store)).resolves.toBeUndefined()
  expect(store).toHaveBeenCalledOnce()
  await router.close()
  await expect(router.writeAssignedWorkflowDigest(tenant, primary, member, store))
    .rejects.toMatchObject({ code: 'db.tenant_target_unavailable' })
})

test('binds note mentions to the same assigned transaction and refreshes the eligible recipients', async () => {
  const { database, platform } = fixture()
  const router = createTenantContentReader(database, undefined, driver)
  const author = 'usr_00000000000000000000000000'
  const member = 'usr_00000000000000000000000001'
  const notice = { target: { noteId: 'evt', submissionId: 'sub', formId: 'frm' },
    source: 'event', occurredAt: '2026-12-09T08:30:00Z' } as const
  const primary = { query: vi.fn<SqlExecutor['query']>(async statement => {
    if (statement.includes('SELECT user_id')) return [{ user_id: member }]
    return [{ db_target: 'dedicated:tenant-a' }]
  }) }
  const receipt = await router.writeSubmissionNote(tenant, primary, author, async (sql, notify) => {
    expect(sql).toBe(platform)
    await notify?.(notice, [member])
    return notice.target.noteId
  })
  expect(receipt).toBe(notice.target.noteId)
  expect(platform.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO core.notifications'),
    [tenant, 'note_mentioned', notice.source, notice.target, notice.occurredAt, [expect.stringMatching(/^ntf_/u)], [member]])
  expect(primary.query).toHaveBeenCalledWith(expect.stringContaining('wf_notifications'), [tenant, [member]])
  const shared = authority('shared')
  await expect(router.writeSubmissionNote(tenant, shared, author, async (sql, notify) => sql === shared && notify === undefined))
    .resolves.toBe(true)
  primary.query.mockImplementation(async statement => statement.includes('SELECT user_id') ? [] : [{ db_target: 'dedicated:tenant-a' }])
  await router.writeSubmissionNote(tenant, primary, author, async (_sql, notify) => notify?.(notice, [member]))
  expect(primary.query.mock.calls.filter(([statement]) => statement.includes('wf_notifications'))).toHaveLength(1)
  await router.close()
})
