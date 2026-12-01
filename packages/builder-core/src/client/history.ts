import { createCommandStrategy, defineCommand } from '@oxog/statekeeper'
import type { HistoryEntry } from '@oxog/statekeeper'
import type { FormSchema } from '@wrongform/schema'
import { apply } from '../ops/apply.js'
import type { RevisionedOp } from '../ops/transform.js'
import type { NodeRegistry, Op, Transaction } from '../ops/types.js'
import { historyStep, operationWrites, overlaps, projectHistoryStep } from './history-effects.js'
import type { HistoryStep } from './history-effects.js'

const HISTORY_LIMIT = 100

export type HistoryDirection = 'undo' | 'redo'

export interface BuilderHistoryConflict {
  readonly direction: HistoryDirection
  readonly txId: string
  readonly skipped: readonly string[]
  readonly applied: number
}

interface Plan {
  readonly txId: string
  readonly label?: string
  readonly steps: readonly HistoryStep[]
}

interface Projection {
  readonly schema: FormSchema
  readonly ops: readonly Op[]
  readonly skipped: readonly string[]
}

function invert(schema: FormSchema, steps: readonly HistoryStep[], registry: NodeRegistry | undefined): Projection {
  const ops: Op[] = []
  const skipped = new Set<string>()
  for (const step of steps) {
    const op = projectHistoryStep(schema, step)
    const result = op && apply(schema, op, registry)
    if (!result || !result.success || !result.data.inverse.length) {
      skipped.add(step.opId)
      continue
    }
    schema = result.data.schema
    ops.push(op)
  }
  return { schema, ops, skipped: [...skipped] }
}

export function createBuilderHistory(registry: NodeRegistry | undefined) {
  type Entry = HistoryEntry<Projection | undefined>
  const stacks: Record<HistoryDirection, Entry[]> = { undo: [], redo: [] }
  const plans = new Map<string, Plan>()
  const strategy = createCommandStrategy<Projection | undefined>({ storeInitialState: false })

  function planFor(entry: Entry | undefined) {
    const key = entry?.command?.payload
    return typeof key === 'string' ? plans.get(key) : undefined
  }

  function run(state: Projection | undefined, payload: unknown) {
    const plan = typeof payload === 'string' ? plans.get(payload) : undefined
    return state && plan ? invert(state.schema, plan.steps, registry) : state
  }

  const command = defineCommand<Projection | undefined>({ name: 'builder-edit', execute: run, undo: run })
  strategy.registerCommand(command)

  function forget(entry: Entry | undefined) {
    const key = entry?.command?.payload
    if (typeof key === 'string') plans.delete(key)
  }

  function discard(direction: HistoryDirection) {
    forget(stacks[direction].pop())
  }

  function clear(direction: HistoryDirection) {
    const stack = stacks[direction]
    for (const entry of stack) forget(entry)
    stack.length = 0
  }

  function record(direction: HistoryDirection, key: string, plan: Plan) {
    plans.set(key, plan)
    const stack = stacks[direction]
    stack.push(strategy.createCommandEntry(command, key, undefined, undefined))
    if (stack.length > HISTORY_LIMIT) forget(stack.shift())
  }

  return {
    can(direction: HistoryDirection) { return stacks[direction].length > 0 },
    discard,
    reset() { clear('undo'); clear('redo') },
    prepare(direction: HistoryDirection, schema: FormSchema) {
      const entry = stacks[direction].at(-1)
      const plan = planFor(entry)
      if (!entry || !plan) return undefined
      const state = { schema, ops: [], skipped: [] }
      const projection = direction === 'undo' ? strategy.applyUndo(entry, state) : strategy.applyRedo(entry, state)
      return projection && { txId: plan.txId, label: plan.label, ops: projection.ops, skipped: projection.skipped }
    },
    observe(schema: FormSchema, items: readonly RevisionedOp[], pending: readonly Transaction[],
      compensation?: { readonly txId: string; readonly direction: HistoryDirection }): void {
      if (!items.length || (!plans.size && !pending.length)) return
      const local = new Map(pending.map(tx => [tx.txId, tx]))
      let end = 0
      while (end < items.length) {
        const txId = items[end]!.txId
        const tx = local.get(txId)
        const direction = compensation?.txId === txId ? compensation.direction : undefined
        const owned = direction !== undefined || tx?.source === 'user' || tx?.source === 'ai'
        const steps: HistoryStep[] = []
        while (items[end]?.txId === txId) {
          const item = items[end++]!
          const result = apply(schema, item.op, registry)
          if (!result.success) throw new Error('Invalid confirmed operation')
          const { inverse, schema: next } = result.data
          if (owned) {
            for (const op of inverse.toReversed()) steps.push(historyStep(schema, next, item.opId, op))
          } else if (inverse.length && plans.size) {
            const writes = operationWrites(schema, item.op, true)
            for (const plan of plans.values()) {
              for (const step of plan.steps) {
                if (!step.blocked && step.writes.some(target => writes.some(write => overlaps(write, target)))) step.blocked = true
              }
            }
          }
          schema = next
        }
        if (direction) {
          const original = planFor(stacks[direction].at(-1))
          discard(direction)
          if (original && steps.length) record(direction === 'undo' ? 'redo' : 'undo', txId,
            { ...original, txId, steps: steps.reverse() })
        } else if (owned && steps.length) {
          clear('redo')
          const label = tx?.label
          record('undo', txId, { txId, steps: steps.reverse(), ...(label !== undefined && { label }) })
        }
      }
    },
  }
}
