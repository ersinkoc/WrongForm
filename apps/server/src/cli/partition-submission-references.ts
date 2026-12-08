import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { lockCompletedSubmissionCopy } from './partition-submission-shadow.js'

const required = ['documents', 'gdpr_erase_targets', 'submission_correction_requests', 'submission_events', 'submission_insights'] as const
const referenceTable = v.enum([...required, 'submission_events_previous', 'submission_events_next_other'])
type ReferenceTable = v.infer<typeof referenceTable>
const references = v.array(v.strictObject({ table: referenceTable, schema: v.literal('core'), matches: v.literal(true), validated: v.literal(true) }))
const layoutError = () => new WfError('partition.submission_reference_layout', 'Incoming response references do not match the partition plan')

const matchingColumns = `
  c.contype = 'f' AND NOT c.condeferrable AND c.confupdtype = 'a' AND c.confmatchtype = 's'
    AND ARRAY(SELECT attribute.attname FROM unnest(c.conkey) WITH ORDINALITY AS key(number, position)
      JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = c.conrelid AND attribute.attnum = key.number ORDER BY key.position)
      = ARRAY['tenant_id', 'submission_id']::name[]
    AND ARRAY(SELECT attribute.attname FROM unnest(c.confkey) WITH ORDINALITY AS key(number, position)
      JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = c.confrelid AND attribute.attnum = key.number ORDER BY key.position)
      = ARRAY['tenant_id', 'id']::name[]
`

export async function readSubmissionReferences(tx: SqlExecutor) {
  const rows = references.safeParse(await tx.query(`
    SELECT t.relname AS "table", namespace.nspname AS schema, c.convalidated AS validated,
      (${matchingColumns} AND c.confdeltype = CASE WHEN t.relname = 'submission_insights' THEN 'c' ELSE 'a' END::"char") IS TRUE AS matches
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace namespace ON namespace.oid = t.relnamespace
    WHERE c.contype = 'f' AND c.conparentid = 0 AND c.confrelid = 'core.submissions'::regclass
    ORDER BY t.relname
  `))
  if (!rows.success) throw layoutError()
  const tables = new Set(rows.data.map(row => row.table))
  if (tables.size !== rows.data.length || required.some(table => !tables.has(table))) throw layoutError()
  return [...tables]
}

function constraintName(table: ReferenceTable) {
  return table + '_submission_key_fkey'
}

async function stagedReference(tx: SqlExecutor, table: ReferenceTable) {
  const [row] = await tx.query(`
    SELECT c.convalidated AS validated, (${matchingColumns}
      AND c.confrelid = 'core.submission_keys'::regclass AND c.confdeltype = $3::"char") IS TRUE AS matches
    FROM pg_catalog.pg_constraint c WHERE c.conrelid = pg_catalog.to_regclass($1) AND c.conname = $2 AND c.conparentid = 0
  `, ['core.' + table, constraintName(table), table === 'submission_insights' ? 'c' : 'a'])
  if (!row) return null
  if (row.matches !== true || typeof row.validated !== 'boolean') throw layoutError()
  return { validated: row.validated }
}

export async function prepareSubmissionRegistryReference(tx: SqlExecutor, table: ReferenceTable) {
  await lockCompletedSubmissionCopy(tx)
  await tx.query("SET LOCAL statement_timeout = '2s'")
  if (await stagedReference(tx, table)) return
  const onDelete = table === 'submission_insights' ? 'CASCADE' : 'NO ACTION'
  await tx.query(`ALTER TABLE core.${table} ADD CONSTRAINT ${constraintName(table)}
    FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submission_keys (tenant_id, id) ON DELETE ${onDelete} NOT VALID`)
}

export async function validateSubmissionRegistryReference(tx: SqlExecutor, table: ReferenceTable) {
  await lockCompletedSubmissionCopy(tx)
  await tx.query("SET LOCAL statement_timeout = '5min'")
  const reference = await stagedReference(tx, table)
  if (!reference) throw layoutError()
  if (!reference.validated) await tx.query(`ALTER TABLE core.${table} VALIDATE CONSTRAINT ${constraintName(table)}`)
}
