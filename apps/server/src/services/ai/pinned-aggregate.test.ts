import { newId, SecretKeyRing } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { openAggregatePlan, sealAggregatePlan } from './pinned-aggregate.js'

test('binds a sealed aggregate to its tenant and form across installation key rotation', () => {
  const first = { version: 1, key: Buffer.alloc(32, 1) }
  const second = { version: 2, key: Buffer.alloc(32, 2) }
  const tenantId = newId('tnt')
  const formId = newId('frm')
  const recipe = {
    question: 'How many responses are in each status?', title: 'Responses by status', chart: 'bar' as const,
    ownerId: newId('usr'), workspaceId: newId('ws'), versionId: newId('fv'),
    query: { metrics: [{ op: 'count' as const, as: 'total' }], limit: 100 },
  }
  const sealed = sealAggregatePlan(new SecretKeyRing(1, [first]), tenantId, formId, recipe) ?? expect.unreachable('Expected a sealed recipe')
  const rotated = new SecretKeyRing(2, [first, second])
  expect(openAggregatePlan(rotated, tenantId, formId, sealed)).toEqual(recipe)
  expect(openAggregatePlan(rotated, newId('tnt'), formId, sealed)).toBeUndefined()
  expect(openAggregatePlan(rotated, tenantId, newId('frm'), sealed)).toBeUndefined()
  expect(openAggregatePlan(rotated, tenantId, formId, { ...sealed, keyVersion: 2 })).toBeUndefined()
  expect(openAggregatePlan(rotated, tenantId, formId, { ...sealed, ciphertext: sealed.ciphertext + 'A' })).toBeUndefined()
})
