import { v } from '@oxog/vld'
import type { DatabasePools, PluginJobQueue, WorkerJobQueue } from '@wrongform/kernel'

const name = 'core.analytics.prepare-partitions'
const cronPayload = v.strictObject({ kind: v.literal('cron') })
const result = v.strictObject({ created: v.number().int().min(0), skipped: v.number().int().min(0) })
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

export async function startAnalyticsPartitionWorker(queue: Queue, database: Pick<DatabasePools, 'withPlatform'>,
  enabled: boolean, reportSkipped: (count: number) => void) {
  if (!enabled) {
    await queue.configureCron(name, null, 'core')
    return async () => {}
  }
  await queue.ensureQueue(name)
  await queue.configureCron(name, '23 2 * * *', 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    signal.throwIfAborted()
    const { skipped } = await database.withPlatform('jobs', async tx => {
      await tx.query("SET LOCAL statement_timeout = '2s'")
      const [row] = await tx.query('SELECT created, skipped FROM plugin_analytics.prepare_event_partitions()')
      return result.parse(row)
    })
    if (skipped) reportSkipped(skipped)
  })
}
