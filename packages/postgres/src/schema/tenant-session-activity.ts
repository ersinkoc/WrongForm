import { primaryKey, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { sessions, tenants } from './identity.js'

export const tenantSessionActivity = core.table('tenant_session_activity', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  sessionId: text('session_id').notNull().references(() => sessions.id),
  lastActiveAt: timestamptz('last_active_at').notNull(),
}, table => [
  primaryKey({ name: 'tenant_session_activity_pkey', columns: [table.tenantId, table.sessionId] }),
  tenantPolicy(table.tenantId),
]).enableRLS()
