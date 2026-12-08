import { issueScimCredential, newId, runCoreMigrations } from '@wrongform/kernel'
import { addScimGroup, addScimUser, changeScimGroup, changeScimUser, listScimGroups, readScimGroup } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('changes directory groups atomically and retires links to closed resources', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 54))
    const [editor] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
    const actorId = typeof editor?.id === 'string' ? editor.id : expect.unreachable('Expected an editor')
    const credential = await database.withTenant(tenantId, tx => issueScimCredential(tx, { tenantId, actorId, expiresAt: null, name: 'Directory' }))
    const scope = { tenantId, credentialId: credential.id }
    await pool.query(`
      INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,'viewer','Viewer','{}',true)
    `, [newId('rol'), tenantId])
    await pool.query(`
      INSERT INTO core.tenant_domains (id,tenant_id,hostname,verification_token_hash,verified_at)
      VALUES ($1,$2,'example.test',$3,statement_timestamp())
    `, [newId('dom'), tenantId, 'a'.repeat(64)])
    const addUser = (userName: string) => database.withPlatform('identity', tx => addScimUser(tx, scope, { userName, active: true }))
    const first = await addUser('first@example.test') ?? expect.unreachable('Expected a directory user')
    const second = await addUser('second@example.test') ?? expect.unreachable('Expected another directory user')
    const insertGroup = (displayName: string, members: readonly string[]) =>
      database.withTenant(tenantId, tx => addScimGroup(tx, scope, { displayName, members: [...members] }))
    const created = await insertGroup('Operations', [first.id]) ?? expect.unreachable('Expected a directory group')
    expect(created).toMatchObject({ displayName: 'Operations', members: [first.id] })
    await expect(insertGroup('OPERATIONS', [])).rejects.toMatchObject({ code: 'conflict.scim_group_key' })
    const read = () => database.withTenant(tenantId, tx => readScimGroup(tx, tenantId, created.id))
    const page = (filter: string | null = null, count = 200, startIndex = 1) =>
      database.withTenant(tenantId, tx => listScimGroups(tx, tenantId, { filter, count, startIndex }))
    expect(await page('OPERATIONS')).toEqual({ items: [created], totalResults: 1, startIndex: 1 })
    expect(await page('Unknown')).toEqual({ items: [], totalResults: 0, startIndex: 1 })
    expect(await page(null, 0)).toEqual({ items: [], totalResults: 1, startIndex: 1 })
    expect(await page(null, 200, 2)).toEqual({ items: [], totalResults: 1, startIndex: 2 })

    const modify = (operation: 'add' | 'replace' | 'remove', ids: string[], displayName?: string) =>
      database.withTenant(tenantId, tx => changeScimGroup(tx, scope, created.id, {
        ...(displayName !== undefined && { displayName }), members: [{ operation, ids }],
      }))
    expect(await modify('add', [second.id], 'Team')).toMatchObject({ resource: { displayName: 'Team', members: [first.id, second.id].sort() } })
    await expect(modify('replace', [newId('scu')])).rejects.toMatchObject({ code: 'validation.scim_group_member' })
    expect(await read()).toMatchObject({ members: [first.id, second.id].sort() })
    expect(await modify('remove', [first.id])).toMatchObject({ resource: { members: [second.id] } })
    expect(await modify('add', [first.id])).toMatchObject({ resource: { members: [first.id, second.id].sort() } })

    await database.withPlatform('identity', tx => changeScimUser(tx, scope, first.id, {}, true))
    expect(await read()).toMatchObject({ members: [second.id] })
    expect(await addUser('first@example.test')).toMatchObject({ id: first.id })
    expect(await read()).toMatchObject({ members: [second.id] })
    const close = () => database.withTenant(tenantId, tx => changeScimGroup(tx, scope, created.id, {}, true))
    expect(await close()).toEqual({ id: created.id, resource: null })
    expect(await read()).toBeNull()
    expect(await page()).toEqual({ items: [], totalResults: 0, startIndex: 1 })
    expect(await close()).toBeNull()
    expect(await insertGroup('TEAM', [])).toMatchObject({ id: created.id, members: [] })
    expect(await modify('replace', [first.id])).toMatchObject({ resource: { members: [first.id] } })
    const events = await pool.query(`SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action LIKE 'scim.group_%'`, [tenantId])
    expect(events.length).toBeGreaterThan(0)
    expect(events.every(event => JSON.stringify(event.data) === '{}')).toBe(true)
  })
})
