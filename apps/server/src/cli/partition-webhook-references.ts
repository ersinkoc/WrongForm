import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { lockCompletedWebhookCopy } from './partition-webhook-shadow.js'

export const webhookRegistryReferences = [
  { table: 'webhook_delivery_attempts', name: 'webhook_attempts_delivery_key_fkey', column: 'delivery_id' },
  { table: 'webhook_delivery_keys', name: 'webhook_delivery_keys_replay_fkey', column: 'replay_of' },
] as const
type Reference = typeof webhookRegistryReferences[number]
const layoutError = () => new WfError('partition.webhook_reference_layout', 'Incoming webhook delivery references do not match the partition plan')

async function stagedReference(tx: SqlExecutor, { table, name, column }: Reference) {
  const [row] = await tx.query(`
    SELECT c.convalidated AS validated, (c.contype = 'f' AND NOT c.condeferrable
      AND c.confupdtype = 'a' AND c.confdeltype = 'a' AND c.confmatchtype = 's'
      AND c.confrelid = 'core.webhook_delivery_keys'::regclass
      AND ARRAY(SELECT attribute.attname FROM unnest(c.conkey) WITH ORDINALITY AS key(number, position)
        JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = c.conrelid AND attribute.attnum = key.number ORDER BY key.position)
        = ARRAY['tenant_id', $3]::name[]
      AND ARRAY(SELECT attribute.attname FROM unnest(c.confkey) WITH ORDINALITY AS key(number, position)
        JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = c.confrelid AND attribute.attnum = key.number ORDER BY key.position)
        = ARRAY['tenant_id', 'id']::name[]) IS TRUE AS matches
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = pg_catalog.to_regclass($1) AND c.conname = $2 AND c.conparentid = 0
  `, ['core.' + table, name, column])
  if (!row) return null
  if (row.matches !== true || typeof row.validated !== 'boolean') throw layoutError()
  return { validated: row.validated }
}

export async function prepareWebhookRegistryReference(tx: SqlExecutor, reference: Reference) {
  await lockCompletedWebhookCopy(tx)
  await tx.query("SET LOCAL statement_timeout = '2s'")
  if (await stagedReference(tx, reference)) return
  const { table, name, column } = reference
  await tx.query(`ALTER TABLE core.${table} ADD CONSTRAINT ${name}
    FOREIGN KEY (tenant_id, ${column}) REFERENCES core.webhook_delivery_keys (tenant_id, id) NOT VALID`)
}

export async function validateWebhookRegistryReference(tx: SqlExecutor, reference: Reference) {
  await lockCompletedWebhookCopy(tx)
  await tx.query("SET LOCAL statement_timeout = '5min'")
  const state = await stagedReference(tx, reference)
  if (!state) throw layoutError()
  if (!state.validated) await tx.query(`ALTER TABLE core.${reference.table} VALIDATE CONSTRAINT ${reference.name}`)
}
