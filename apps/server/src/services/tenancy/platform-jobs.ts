import { WfError } from '@wrongform/kernel'
import type { EventDeliveries, InspectableJobQueue, WrongformKernel } from '@wrongform/kernel'
import { deliveryIdSchema, jobsViewSchema, platformJobsSchema, queueIdSchema } from '../../api/schemas/platform-jobs.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { page, pagination, paging } from './pagination.js'
import { noStore, platformPath } from './platform-records.js'

const path = `${platformPath}/jobs` as const

export function createPlatformJobRoutes({ kernel, deliveries, queue }: {
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events'>
  readonly deliveries: Pick<EventDeliveries, 'listDead' | 'retryDead'>
  readonly queue: InspectableJobQueue
}): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Platform job management requires a transactional outbox')

  return [{
    path, method: 'get', operationId: 'listPlatformJobs', summary: 'List queue status or dead event deliveries', authentication: 'platform',
    parameters: [{ in: 'query', name: 'view', required: false, schema: jobsViewSchema }, ...paging],
    responses: { 200: { description: 'Queue or dead delivery page', schema: platformJobsSchema } },
    async handler({ request }) {
      const view = jobsViewSchema.parse(new URL(request.url).searchParams.get('view') ?? 'queues')
      const collection = `jobs-${view}`
      const { limit, after } = pagination(request, collection, view === 'dead' ? deliveryIdSchema : queueIdSchema)
      const rows = view === 'dead' ? await deliveries.listDead(after, limit + 1) : await queue.listQueueStatus(after, limit + 1)
      const result = platformJobsSchema.parse({ view, ...page<{ id: string }>(collection, rows, limit) })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path: `${path}/{id}/retry`, method: 'post', operationId: 'retryPlatformJob', summary: 'Retry a dead event delivery', authentication: 'platform',
    parameters: [{ name: 'id', in: 'path', required: true, schema: deliveryIdSchema }],
    responses: { 202: { description: 'Retry scheduled' } },
    async handler({ params }) {
      const id = deliveryIdSchema.parse(params.id)
      const { tenantId, actor, now, requestId } = kernel.requests.require()
      if (tenantId !== null || actor?.kind !== 'user') throw new WfError('auth.forbidden', 'A platform session is required')
      const scheduled = await deliveries.retryDead(id, async tx => {
        await outbox.bind(tx, { tenantId, actor, now, requestId }).emit('job.retry_requested', {}, { subject: { type: 'job', id } })
      })
      if (!scheduled) throw new WfError('job.not_found', 'The dead delivery was not found')
      return new Response(null, { status: 202, headers: noStore })
    },
  }]
}
