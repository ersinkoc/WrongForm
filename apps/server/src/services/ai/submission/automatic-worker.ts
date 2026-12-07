import { v } from '@oxog/vld'
import type { AiFeature, SqlExecutor, WorkerJobQueue } from '@wrongform/kernel'

const attempt = v.strictObject({ id: v.string(), model: v.string() })

export async function completedAnalysisAttempt(tx: SqlExecutor, tenantId: string, requestId: string, feature: AiFeature) {
  const [raw] = await tx.query(`
    SELECT id, model FROM core.ai_jobs WHERE tenant_id = $1 AND request_id = $2 AND feature = $3 AND status = 'completed'
    ORDER BY completed_at DESC, id DESC LIMIT 1
  `, [tenantId, requestId, feature])
  return attempt.parse(raw)
}

export async function startAutomaticAnalysisWorker(queue: WorkerJobQueue, name: string,
  run: (input: unknown, signal: AbortSignal) => Promise<void>, report: () => void) {
  await queue.ensureQueue(name)
  const shutdown = new AbortController()
  const stop = await queue.work(name, async ({ data, signal }) => {
    const active = AbortSignal.any([signal, shutdown.signal])
    try { await run(data, active) } catch {
      if (!active.aborted) report()
      throw new Error('Queued submission analysis did not finish')
    }
  })
  return () => {
    shutdown.abort()
    return stop()
  }
}
