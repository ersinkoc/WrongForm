import { sql } from 'drizzle-orm'
import { bigint, check, index, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const webhooks = core.table('webhooks', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  name: text('name').notNull(),
  url: text('url').notNull(),
  events: text('events').array().notNull(),
  formIds: text('form_ids').array(),
  status: text('status').notNull().default('paused'),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
}, table => [
  check('webhooks_id_check', sql`${table.id} ~ '^whk_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhooks_name_check', sql`char_length(btrim(${table.name})) BETWEEN 1 AND 120`),
  check('webhooks_url_check', sql`${table.url} LIKE 'https://%' AND char_length(${table.url}) <= 2048`),
  check('webhooks_events_check', sql`cardinality(${table.events}) BETWEEN 1 AND 16`),
  check('webhooks_form_ids_check', sql`${table.formIds} IS NULL OR cardinality(${table.formIds}) BETWEEN 1 AND 100`),
  check('webhooks_status_check', sql`${table.status} IN ('active', 'paused', 'disabled', 'archived')`),
  check('webhooks_revision_check', sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  unique('webhooks_tenant_id_id_key').on(table.tenantId, table.id),
  index('webhooks_visible_idx').on(table.tenantId, table.id).where(sql`${table.status} <> 'archived'`),
  index('webhooks_archived_idx').on(table.tenantId, table.id).where(sql`${table.status} = 'archived'`),
  tenantPolicy(table.tenantId),
]).enableRLS()
