import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { auditSequence } from '../api/schemas/audit.js'
import { auditProofEntry, auditProofHeader } from './audit-verify.js'

const batch = v.array(auditProofEntry.extend({ sequence: auditSequence }))

export async function exportAuditProof(sql: SqlExecutor, tenantId: string | null, write: (chunk: string) => Promise<void>) {
  await sql.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
  const [integrity] = await sql.query('SELECT core.audit_chain_first_problem($1)::text AS sequence', [tenantId])
  const problem = v.object({ sequence: auditSequence.nullable() }).parse(integrity).sequence
  if (problem !== null) throw new WfError('audit.proof_entry', 'Audit chain issue at entry ' + problem)

  const [summary] = await sql.query(`
    SELECT count(*)::text AS count, max(seq)::text AS sequence, COALESCE((
      SELECT hash FROM core.audit_chain
      WHERE tenant_key = COALESCE($1, '') AND tenant_id IS NOT DISTINCT FROM $1
      ORDER BY seq DESC LIMIT 1
    ), core.audit_chain_seed($1)) AS head
    FROM core.audit_chain WHERE tenant_key = COALESCE($1, '') AND tenant_id IS NOT DISTINCT FROM $1
  `, [tenantId])
  const header = auditProofHeader.parse({ ...summary, version: 1, tenantId })
  await write(JSON.stringify(header) + '\n')

  let after = '0'
  while (after !== header.sequence && header.sequence !== null) {
    const rows = batch.parse(await sql.query(`
      SELECT a.seq::text AS sequence, core.audit_chain_payload(a) AS payload, c.previous_hash AS "previousHash", c.hash
      FROM core.audit_chain c JOIN core.audit_log a ON a.tenant_id IS NOT DISTINCT FROM c.tenant_id AND a.seq = c.seq
      WHERE c.tenant_key = COALESCE($1, '') AND c.tenant_id IS NOT DISTINCT FROM $1 AND c.seq > $2::bigint
      ORDER BY c.seq LIMIT 500
    `, [tenantId, after]))
    const last = rows.at(-1)
    if (!last) throw new WfError('audit.proof_incomplete', 'The audit export ended before its declared sequence')
    await write(rows.map(({ payload, previousHash, hash }) => JSON.stringify({ payload, previousHash, hash }) + '\n').join(''))
    after = last.sequence
  }
  return header
}
