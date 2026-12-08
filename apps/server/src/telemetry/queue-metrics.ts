import { createHash, timingSafeEqual } from 'node:crypto'
import { opaqueTokenSchema } from '@wrongform/kernel'
import type { InspectableJobQueue } from '@wrongform/kernel'
import type { HttpApp } from '../http/adapter.js'

const pageSize = 200

export function createQueueMetrics(queue: InspectableJobQueue, tokenDigest: Uint8Array): HttpApp {
  return {
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      if (request.method !== 'GET' || new URL(request.url).pathname !== '/metrics') {
        return new Response(null, { status: 404, headers })
      }
      const bearer = /^Bearer ([A-Za-z0-9_-]+)$/iu.exec(request.headers.get('authorization') ?? '')?.[1]
      const token = opaqueTokenSchema.safeParse(bearer)
      if (!token.success || !timingSafeEqual(tokenDigest, createHash('sha256').update(token.data).digest())) {
        return new Response(null, { status: 401, headers: { ...headers, 'www-authenticate': 'Bearer' } })
      }
      let total = 0
      let after: string | null = null
      try {
        for (;;) {
          const rows = await queue.listQueueStatus(after, pageSize)
          for (const row of rows) if (!row.paused) total += row.ready
          if (rows.length < pageSize) break
          const next = rows.at(-1)?.id
          if (next === undefined || next === after) throw new Error('Queue pagination did not advance')
          after = next
        }
      } catch {
        return new Response(null, { status: 503, headers })
      }
      return new Response(`# TYPE wrongform_jobs_ready gauge\nwrongform_jobs_ready ${total}\n`, {
        headers: { ...headers, 'content-type': 'text/plain; version=0.0.4; charset=utf-8' },
      })
    },
  }
}
