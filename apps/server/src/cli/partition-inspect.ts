import { v } from '@oxog/vld'
import type { DatabasePool } from '@wrongform/kernel'
import { partitionTargets } from '../jobs/partition-targets.js'

const text = v.string().min(1)
const table = v.strictObject({
  table: v.enum(['submissions', 'submission_events', 'audit_log', 'outbox', 'webhook_deliveries']),
  timeColumn: v.enum(['created_at', 'occurred_at']), timeColumnPresent: v.boolean(),
  state: v.enum(['ordinary', 'partitioned', 'missing', 'unsupported']),
  partitionKey: v.string().nullable(), bytes: v.string().regex(/^\d+$/u).nullable(),
  incomingForeignKeys: v.array(v.strictObject({ name: text, schema: text, table: text, validated: v.boolean() })),
  uniqueIndexes: v.array(v.strictObject({ name: text, primary: v.boolean(), includesTimeColumn: v.boolean(), valid: v.boolean() })),
})

export function inspectPartitionTargets(pool: DatabasePool) {
  return pool.transaction(async tx => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    const rows = await tx.query(`
      WITH targets(name, time_name, seq) AS (
        SELECT * FROM unnest($1::text[], $2::text[]) WITH ORDINALITY
      )
      SELECT t.name AS "table", t.time_name AS "timeColumn", a.attnum IS NOT NULL AS "timeColumnPresent",
        CASE WHEN c.oid IS NULL THEN 'missing' WHEN c.relkind = 'r' THEN 'ordinary'
          WHEN c.relkind = 'p' THEN 'partitioned' ELSE 'unsupported' END AS state,
        CASE WHEN c.relkind = 'p' THEN pg_catalog.pg_get_partkeydef(c.oid) END AS "partitionKey",
        CASE WHEN c.relkind IN ('r','p') THEN pg_catalog.pg_total_relation_size(c.oid)::text END AS bytes,
        COALESCE(f.items,'[]'::jsonb) AS "incomingForeignKeys",
        COALESCE(i.items,'[]'::jsonb) AS "uniqueIndexes"
      FROM targets t
      LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'core'
      LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = t.name
      LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = t.time_name AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('name', fk.conname, 'schema', child_ns.nspname, 'table', child.relname,
          'validated', fk.convalidated) ORDER BY child_ns.nspname, child.relname, fk.conname) AS items
        FROM pg_catalog.pg_constraint fk JOIN pg_catalog.pg_class child ON child.oid = fk.conrelid
        JOIN pg_catalog.pg_namespace child_ns ON child_ns.oid = child.relnamespace
        WHERE fk.confrelid = c.oid AND fk.contype = 'f'
      ) f ON true
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('name', idx.relname, 'primary', p.indisprimary, 'valid', p.indisvalid,
          'includesTimeColumn', EXISTS (SELECT 1 FROM unnest(p.indkey) WITH ORDINALITY AS column_key(attnum, position)
            WHERE column_key.attnum = a.attnum AND column_key.position <= p.indnkeyatts)) ORDER BY idx.relname) AS items
        FROM pg_catalog.pg_index p JOIN pg_catalog.pg_class idx ON idx.oid = p.indexrelid
        WHERE p.indrelid = c.oid AND p.indisunique
      ) i ON true
      ORDER BY t.seq
    `, [partitionTargets.map(target => target.table), partitionTargets.map(target => target.column)])
    return { tables: v.array(table).length(5).parse(rows) }
  })
}
