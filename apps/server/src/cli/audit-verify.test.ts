import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { verifyAuditProof } from './audit-verify.js'

const tenantId = 'tnt_01ARZ3NDEKTSV4RRFFQ69G5FAV'
const seed = createHash('sha256').update('wrongform-audit:' + tenantId).digest('hex')

function entry(seq: string, previousHash: string, scope = tenantId) {
  const payload = JSON.stringify(['aud_01ARZ3NDEKTSV4RRFFQ69G5FAW', scope, seq, '1700012345.000000',
    { type: 'system', id: null }, 'workspace.updated', 'workspace', null, { name: 'İş akışı' }, null, null])
  const hash = createHash('sha256').update(Buffer.from(previousHash, 'hex')).update(payload, 'utf8').digest('hex')
  return { payload, previousHash, hash }
}

async function* lines(...records: unknown[]) {
  for (const record of records) yield JSON.stringify(record)
}

const first = entry('1', seed)
const second = entry('4', first.hash)
const header = { version: 1, tenantId, count: '2', sequence: '4', head: second.hash }

test('verifies UTF-8 bytes, empty scopes and sequence gaps', async () => {
  await expect(verifyAuditProof(lines(header, first, second), second.hash)).resolves.toEqual(header)
  const empty = { ...header, count: '0', sequence: null, head: seed }
  await expect(verifyAuditProof(lines(empty))).resolves.toEqual(empty)
  await expect(verifyAuditProof(lines(header, first, second), seed)).rejects.toMatchObject({ code: 'audit.proof_head' })
})

test('reports the first inconsistent sequence and detects truncated proof exports', async () => {
  await expect(verifyAuditProof(lines(header, { ...first, hash: seed }, second)))
    .rejects.toMatchObject({ code: 'audit.proof_entry', message: expect.stringContaining('1') })
  await expect(verifyAuditProof(lines(header, first, entry('4', first.hash, 'tnt_01ARZ3NDEKTSV4RRFFQ69G5FAX'))))
    .rejects.toMatchObject({ code: 'audit.proof_entry', message: expect.stringContaining('4') })
  await expect(verifyAuditProof(lines(header, first, first))).rejects.toMatchObject({ code: 'audit.proof_entry' })
  await expect(verifyAuditProof(lines(header, first))).rejects.toMatchObject({ code: 'audit.proof_incomplete' })
})
