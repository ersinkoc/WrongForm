import { v } from '@oxog/vld'
import { stableJobId, tenantIdSchema, workflowWorkRetrySchema } from '@wrongform/kernel'
import type { EventConsumers, OutboxTransaction, PluginJobQueue, TransactionalEventHandler, WorkerJobQueue } from '@wrongform/kernel'
import { enqueueWorkflowInput } from './advance-job.js'
import type { QueuedInput, RunScope } from './advance-job.js'

const queueName = 'core.workflow.work'
const id = v.string().min(1).max(128)
const tokenId = v.string().regex(/^tok_[1-9][0-9]{0,2}$/u)
const retry = workflowWorkRetrySchema.exactOptional()
const step = v.strictObject({ tokenId, stepId: id, retry })
const timer = v.strictObject({ tokenId, name: id, at: v.iso.datetime({ offset: true }), retry })
const advance = v.strictObject({ inputKey: id })
const source = { tenantId: tenantIdSchema, runId: id, eventId: id, occurredAt: v.iso.datetime({ offset: true }) }
const job = v.union([
  advance.extend({ kind: v.literal('advance'), ...source }),
  step.extend({ kind: v.literal('step'), ...source }),
  timer.extend({ kind: v.literal('timer'), ...source }),
])
export type WorkflowWork = v.infer<typeof job>

export async function acceptWorkflowInput(tx: OutboxTransaction, scope: RunScope, key: string, entry: QueuedInput): Promise<boolean> {
  const inputKey = id.parse(key)
  if (!await enqueueWorkflowInput(tx, scope, inputKey, entry)) return false
  await tx.emit('core.workflow.advance_requested', { inputKey }, { subject: { type: 'workflow_run', id: scope.runId } })
  return true
}

export function registerWorkflowWorkRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>): void {
  function handler(kind: WorkflowWork['kind']): TransactionalEventHandler {
    return async (event, { signal, jobQueue = queue }) => {
      if (!event.tenantId || event.subject.type !== 'workflow_run') return
      const request = job.parse({ ...eventData(kind, event.data), kind, tenantId: event.tenantId,
        runId: event.subject.id, eventId: event.id, occurredAt: event.occurredAt })
      const key = stableJobId('workflow-work', request.tenantId, request.runId, request.eventId)
      const scheduled = request.kind === 'advance' ? undefined : request.retry?.at ?? (request.kind === 'timer' ? request.at : undefined)
      const startAfter = scheduled && new Date(scheduled)
      signal.throwIfAborted()
      await jobQueue.send(queueName, request, {
        id: key, singletonKey: key, retryLimit: 3, retryDelay: 60,
        heartbeatSeconds: 30, expireInSeconds: 300, ...(startAfter && { startAfter }),
      })
    }
  }
  consumers.registerCore('core.workflow.advance_requested', 'queue-workflow-advance', handler('advance'))
  consumers.registerCore('core.workflow.step_requested', 'queue-workflow-step', handler('step'))
  consumers.registerCore('core.workflow.timer_requested', 'queue-workflow-timer', handler('timer'))
}

function eventData(kind: WorkflowWork['kind'], data: unknown) {
  switch (kind) {
    case 'advance': return advance.parse(data)
    case 'step': return step.parse(data)
    case 'timer': return timer.parse(data)
  }
}

export async function startWorkflowWorkQueue(queue: Pick<WorkerJobQueue, 'ensureQueue' | 'work'>,
  run: (work: WorkflowWork, signal: AbortSignal) => Promise<void>, report: () => void): Promise<() => Promise<void>> {
  await queue.ensureQueue(queueName)
  const shutdown = new AbortController()
  const stop = await queue.work(queueName, async ({ data, signal }) => {
    const active = AbortSignal.any([signal, shutdown.signal])
    try {
      active.throwIfAborted()
      await run(job.parse(data), active)
    } catch {
      if (!active.aborted) report()
      throw new Error('Workflow work did not finish')
    }
  })
  return () => { shutdown.abort(); return stop() }
}
