import { sql } from 'drizzle-orm'
import { check, index, primaryKey, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy } from './common.js'
import { tenants, users } from './identity.js'

export const tenantUserReferences = core.table('tenant_user_references', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  userId: text('user_id').notNull(),
  primaryUserId: text('primary_user_id').references(() => users.id, { onDelete: 'cascade' }),
}, table => [
  primaryKey({ columns: [table.tenantId, table.userId] }),
  check('tenant_user_references_primary_id_match', sql`${table.primaryUserId} = ${table.userId}`),
  index('tenant_user_references_primary_id_idx').on(table.primaryUserId).where(sql`${table.primaryUserId} IS NOT NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()
