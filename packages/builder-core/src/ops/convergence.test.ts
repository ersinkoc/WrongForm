import type { FormSchema, NodeId, PageId } from '@wrongform/schema'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { apply, rebase, transformTx } from '../index.js'
import type { Op, RevisionedOp, Transaction } from '../index.js'
import { draft, field, transaction } from './fixtures/draft.js'

interface Client {
  confirmed: FormSchema
  view: FormSchema
  revision: number
  pending: readonly Transaction[]
  flight: string | undefined
}

interface Reply {
  readonly revision: number
  readonly txId: string
}

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const names = ['first', 'second', 'third'] as const

function choose<T>(values: readonly T[], value: number): T {
  const selected = values[value % values.length]
  if (selected === undefined) throw new Error('Empty selection in test scenario')
  return selected
}

function edits(form: FormSchema, actor: number, sequence: number, choice: number, slot: number): Op[] {
  const page = choose(form.pages, slot)
  const nodes = Object.values(form.nodes)
  const node = nodes[slot % nodes.length]
  const name = choose(names, slot)
  const suffix = `${alphabet[actor + 10]}${alphabet[sequence]}`
  const nodeId: NodeId = `nd_${suffix}`
  const pageId: PageId = `pg_${suffix}`
  const parent = node?.kind === 'section' ? { node: node.id } : { page: page.id }
  const siblings = node?.kind === 'section' ? node.children : page.children
  const index = slot % (siblings.length + 1)
  const insert: Op = { kind: 'node.insert', node: field(nodeId), descendants: [], parent, index }

  switch (choice) {
    case 0: return [insert]
    case 1: return [insert, { kind: 'node.set', nodeId, path: ['label'], value: { en: suffix } }]
    case 2: return node ? [{ kind: 'node.delete', nodeId: node.id }] : [insert]
    case 3: return node ? [{ kind: 'node.move', nodeId: node.id, parent, index }] : [insert]
    case 4: return node ? [{ kind: 'node.set', nodeId: node.id, path: ['label'], value: { en: suffix } }] : [insert]
    case 5: return [{ kind: 'page.insert', page: { id: pageId, children: [] }, index: slot % (form.pages.length + 1) },
      { ...insert, parent: { page: pageId }, index: 0 }]
    case 6: return [{ kind: 'page.delete', pageId: page.id }]
    case 7: return [{ kind: 'page.move', pageId: page.id, index: slot % form.pages.length }]
    case 8: return [{ kind: 'variable.upsert', variable: { name, value: String(slot) },
      index: slot % (form.variables.length + 1) }]
    case 9: return [{ kind: 'variable.delete', name }]
    default: return [{ kind: 'form.set', path: ['print', 'showQr'], value: slot % 2 === 0 }]
  }
}

function scenario(schedule: readonly { actor: number; kind: number; choice: number; slot: number }[]) {
  const base = draft()
  const clients: Client[] = Array.from({ length: 3 }, () => ({
    confirmed: base, view: base, revision: 0, pending: [], flight: undefined,
  }))
  const saved = [base]
  const history: RevisionedOp[] = []
  const inFlight: Transaction[] = []
  const replies: Reply[] = []
  // Broadcasts contain whole commits. Gaps are buffered by the transport.
  const commitEnds = [0]
  let server = base
  let concurrent = 0
  let rejected = 0

  function edit(client: Client, actor: number, sequence: number, choice: number, slot: number) {
    const ops = edits(client.view, actor, sequence, choice, slot)
    let updated = client.view
    for (const op of ops) {
      const applied = apply(updated, op)
      if (!applied.success) return
      updated = applied.data.schema
    }
    client.pending = [...client.pending, transaction(`client-${actor}-${sequence}`, ops, client.revision)]
    client.view = updated
  }

  function send(client: Client) {
    const head = client.pending[0]
    if (client.flight !== undefined || !head) return
    client.flight = head.txId
    inFlight.push(head)
  }

  function submit(slot: number) {
    if (inFlight.length === 0) return
    const [tx] = inFlight.splice(slot % inFlight.length, 1)
    if (!tx) throw new Error('Missing queued submission')
    const snapshot = saved[tx.baseRev]
    if (!snapshot) throw new Error('Missing transaction base revision')
    if (tx.baseRev < history.length) concurrent += 1
    const updated = transformTx(snapshot, tx, history.slice(tx.baseRev))
    if (updated.success) {
      for (const envelope of updated.data.transaction.ops) {
        const applied = apply(server, envelope.op)
        if (!applied.success) throw new Error('Transformed operation could not be committed')
        server = applied.data.schema
        history.push({ ...envelope, rev: history.length + 1, txId: tx.txId })
        saved.push(server)
      }
      expect(updated.data.schema).toEqual(server)
    } else {
      expect(updated.error.code).toBe('op_rejected')
      rejected += 1
    }
    replies.push({ txId: tx.txId, revision: history.length })
    if (commitEnds.at(-1) !== history.length) commitEnds.push(history.length)
  }

  function deliver(client: Client, to: number) {
    if (to < client.revision) return
    const reply = replies.find(item => item.txId === client.flight && item.revision <= to)
    const result = rebase(client.confirmed, client.revision, client.pending, history.slice(client.revision, to),
      undefined, reply ? [reply.txId] : [])
    if (!result.success) throw new Error('A contiguous broadcast requested a resync')
    if (to === client.revision && !reply) expect(result.data.schema).toEqual(client.view)
    client.confirmed = result.data.confirmed
    client.view = result.data.schema
    client.revision = result.data.revision
    client.pending = result.data.pending
    if (reply) client.flight = undefined
  }

  schedule.forEach(({ actor, kind, choice, slot }, sequence) => {
    const client = choose(clients, actor)
    if (kind <= 2) edit(client, actor, sequence, choice, slot)
    else if (kind === 3) send(client)
    else if (kind === 4) submit(slot)
    else deliver(client, choose(commitEnds, slot))
  })

  for (let round = 0; round <= schedule.length; round++) {
    for (const client of clients) send(client)
    while (inFlight.length) submit(round)
    for (const client of clients) deliver(client, history.length)
    if (clients.every(client => client.pending.length === 0 && !client.flight)) break
  }
  for (const client of clients) {
    expect(client.pending).toEqual([])
    expect(client.flight).toBeUndefined()
    expect(client.revision).toBe(history.length)
    expect(client.confirmed).toEqual(server)
    expect(client.view).toEqual(server)
  }
  return { concurrent, rejected }
}

test('three editors converge after arbitrary interleavings of edits, sends, commits and deliveries', () => {
  let concurrent = 0
  let rejected = 0
  fc.assert(fc.property(fc.array(fc.record({
    actor: fc.integer({ min: 0, max: 2 }),
    kind: fc.integer({ min: 0, max: 5 }),
    choice: fc.integer({ min: 0, max: 10 }),
    slot: fc.nat(64),
  }), { minLength: 12, maxLength: 28 }), schedule => {
    const result = scenario(schedule)
    concurrent += result.concurrent
    rejected += result.rejected
  }), { numRuns: 2_000, seed: 230195 })
  expect(concurrent).toBeGreaterThan(0)
  expect(rejected).toBeGreaterThan(0)
}, 60_000)
