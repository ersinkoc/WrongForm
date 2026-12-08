import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import { auditSequence } from '../api/schemas/audit.js'

export const auditProofHead = v.string().regex(/^[0-9a-f]{64}$/u)
const count = v.string().regex(/^(?:0|[1-9][0-9]{0,18})$/u)
export const auditProofHeader = v.strictObject({
  version: v.literal(1), tenantId: tenantIdSchema.nullable(), count, sequence: auditSequence.nullable(), head: auditProofHead,
})
export const auditProofEntry = v.strictObject({ payload: v.string(), previousHash: auditProofHead, hash: auditProofHead })
const fields = v.tuple([
  v.string().startsWith('aud_'), tenantIdSchema.nullable(), auditSequence, v.string(), v.json(), v.string(),
  v.string(), v.string().nullable(), v.json(), v.string().nullable(), v.string().nullable(),
])

function json(text: string, line: number): unknown {
  try { return JSON.parse(text) } catch { throw new WfError('audit.proof_format', 'Invalid JSON at line ' + line) }
}

export async function verifyAuditProof(lines: AsyncIterable<string>, expectedHead?: string) {
  let header: v.infer<typeof auditProofHeader> | undefined
  let head = ''
  let seq: string | null = null
  let checked = 0n
  let line = 0
  for await (const text of lines) {
    ++line
    if (!header) {
      const first = auditProofHeader.safeParse(json(text, line))
      if (!first.success) throw new WfError('audit.proof_format', 'Invalid audit proof header')
      header = first.data
      head = createHash('sha256').update('wrongform-audit:' + (header.tenantId ?? 'platform')).digest('hex')
      continue
    }
    const row = auditProofEntry.safeParse(json(text, line))
    if (!row.success) throw new WfError('audit.proof_format', 'Invalid audit record at line ' + line)
    const { payload, previousHash, hash } = row.data
    const decoded = fields.safeParse(json(payload, line))
    if (!decoded.success) throw new WfError('audit.proof_format', 'Invalid audit payload at line ' + line)
    const [, scope, sequence] = decoded.data
    const digest = createHash('sha256').update(Buffer.from(head, 'hex')).update(payload, 'utf8').digest('hex')
    if (scope !== header.tenantId || (seq !== null && BigInt(sequence) <= BigInt(seq)) || previousHash !== head || hash !== digest) {
      throw new WfError('audit.proof_entry', 'Audit chain issue at entry ' + sequence)
    }
    head = hash
    seq = sequence
    ++checked
  }
  if (!header || checked.toString() !== header.count || seq !== header.sequence || head !== header.head) {
    throw new WfError('audit.proof_incomplete', 'The audit proof does not match its header')
  }
  if (expectedHead !== undefined && expectedHead !== head) {
    throw new WfError('audit.proof_head', 'The audit chain does not match the expected head')
  }
  return header
}
