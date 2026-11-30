import { sql } from 'drizzle-orm'
import { customType, jsonb, pgPolicy, pgSchema, timestamp } from 'drizzle-orm/pg-core'
import type { PgColumn } from 'drizzle-orm/pg-core'

export const core = pgSchema('core')
export const citext = customType<{ data: string }>({ dataType: () => 'core.citext' })
export const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' })

export function jsonObject(name: string) {
  return jsonb(name).$type<Readonly<Record<string, unknown>>>()
}

export function timestamptz(name: string) {
  return timestamp(name, { withTimezone: true })
}

export function tenantPolicy(column: PgColumn) {
  const predicate = sql`${column} = NULLIF(current_setting('app.tenant_id', true), '')`
  return pgPolicy('tenant_isolation', { using: predicate, withCheck: predicate })
}
