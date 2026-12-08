import { once } from 'node:events'
import { parseRealtimeServerFrame } from '@wrongform/builder-core'
import type { RealtimeClientMessage, RealtimeServerMessage } from '@wrongform/builder-core'
import { createIdentitySessions, emptySchema, newId } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { sessionCookies } from '@wrongform/server'
import { expect } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'

export function connectRealtime(port: number, cookie: string, origin: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/v1/realtime`, { headers: { origin, cookie } })
  const answers: RealtimeServerMessage[] = []
  socket.addEventListener('message', ({ data }) => {
    const parsed = parseRealtimeServerFrame(data)
    if (parsed.success) answers.push(parsed.data)
  })
  return {
    socket,
    open: () => once(socket, 'open', { signal: AbortSignal.timeout(5_000) }),
    send: (message: RealtimeClientMessage) => socket.send(JSON.stringify(message)),
    receive: <T extends RealtimeServerMessage['t']>(type: T, filter?: (message: Extract<RealtimeServerMessage, { t: T }>) => boolean) =>
      expect.poll(() => answers.filter((message): message is Extract<RealtimeServerMessage, { t: T }> => message.t === type)
        .findLast(message => !filter || filter(message)), { timeout: 5_000 }),
  }
}

export async function seedRealtimeFormRows(pool: DatabasePool) {
  const tenantId = newId('tnt')
  const workspaceId = newId('ws')
  const roleId = newId('rol')
  const userId = newId('usr')
  const formId = newId('frm')
  await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('realtime-test', 'Realtime test', '{}')")
  await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'realtime-test', 'Realtime', 'active', 'realtime-test')", [tenantId])
  await pool.query("INSERT INTO core.users (id, email, name) VALUES ($1, 'editor@example.test', 'Editor')", [userId])
  await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'editor', 'Editor', ARRAY['forms:read','forms:edit'])", [roleId, tenantId])
  await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')", [newId('mem'), tenantId, userId, roleId])
  await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Workspace')", [workspaceId, tenantId])
  await pool.query(`
    INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
    VALUES ($1, $2, $3, 'Realtime form', 'realtime-form', 'draft', $4::jsonb, $5)
  `, [formId, tenantId, workspaceId, emptySchema('en'), userId])
  return { tenantId, formId, roleId, userId }
}

export async function seedRealtimeForm(pool: DatabasePool, masterKey: Buffer) {
  const { tenantId, formId, roleId, userId } = await seedRealtimeFormRows(pool)
  const database = identityDatabase(pool, ['jobs', 'outbox', 'migrations', 'plugins', 'tenancy'])
  const sessions = createIdentitySessions(database, { masterKey })
  const session = await sessions.issue(userId, { mfaSatisfied: false })
  await sessions.switchTenant(session, tenantId)
  const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
  return { database, tenantId, formId, roleId, cookie, csrfToken: session.csrfToken }
}
