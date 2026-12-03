import { randomBytes, randomUUID } from 'node:crypto'
import { hrtime } from 'node:process'

export interface TelemetryRoute {
  readonly path: string
  readonly operationId: string
}

interface HttpObservation {
  readonly method: string
  readonly route: TelemetryRoute | undefined
  readonly status: number
  readonly start: bigint
  readonly end: bigint
}

export interface HttpTelemetry {
  start(method: string): (status: number, route: TelemetryRoute | undefined) => void
  rejectSubmissionSpam(): void
  stop(): Promise<void>
}

const methods = new Set(['CONNECT', 'DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT', 'TRACE'])
const explicitBounds = [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10]
const scope = { name: '@wrongform/server' }

function attribute(key: string, value: string | number) {
  return { key, value: typeof value === 'string' ? { stringValue: value } : { intValue: String(value) } }
}

function attributes({ method, route, status }: HttpObservation) {
  return [attribute('http.request.method', method), attribute('http.response.status_code', status),
    ...(route ? [attribute('http.route', route.path)] : []),
    ...(status >= 500 ? [attribute('error.type', String(status))] : [])]
}

function span(observation: HttpObservation) {
  return {
    name: `wf.http.${observation.route?.operationId ?? 'unmatched'}`, kind: 2,
    traceId: randomBytes(16).toString('hex'), spanId: randomBytes(8).toString('hex'), flags: 1,
    startTimeUnixNano: String(observation.start), endTimeUnixNano: String(observation.end),
    attributes: attributes(observation), status: { code: observation.status >= 500 ? 2 : 0 },
  }
}

function durationMetric(batch: readonly HttpObservation[], start: bigint, end: bigint) {
  const groups = new Map<string, { first: HttpObservation; count: number; sum: number; buckets: bigint[] }>()
  for (const observation of batch) {
    const key = JSON.stringify([observation.method, observation.route?.path, observation.status])
    let group = groups.get(key)
    if (!group) {
      group = { first: observation, count: 0, sum: 0, buckets: Array<bigint>(explicitBounds.length + 1).fill(0n) }
      groups.set(key, group)
    }
    const seconds = Number(observation.end - observation.start) / 1e9
    const bound = explicitBounds.findIndex(limit => seconds <= limit)
    const index = bound === -1 ? explicitBounds.length : bound
    group.count++
    group.sum += seconds
    group.buckets[index] = (group.buckets[index] ?? 0n) + 1n
  }
  return {
    name: 'http.server.request.duration', unit: 's',
    histogram: { aggregationTemporality: 1, dataPoints: Array.from(groups.values(), group => ({
      attributes: attributes(group.first), startTimeUnixNano: String(start), timeUnixNano: String(end),
      count: String(group.count), sum: group.sum, explicitBounds, bucketCounts: group.buckets.map(String),
    })) },
  }
}

async function post(endpoint: URL, payload: object) {
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    redirect: 'error', signal: AbortSignal.timeout(2_000),
  })
  await response.body?.cancel()
  return response.status === 200
}

export function createHttpTelemetry(endpoint: string, version: string, reportFailure: () => void): HttpTelemetry {
  const base = new URL(endpoint)
  base.pathname = base.pathname.replace(/\/+$/u, '').replace(/\/v1\/(?:traces|metrics)$/u, '') + '/'
  const traces = new URL('v1/traces', base)
  const metrics = new URL('v1/metrics', base)
  const resource = { attributes: [attribute('service.name', 'wrongform'), attribute('service.version', version),
    attribute('service.instance.id', randomUUID())] }
  const epoch = BigInt(Date.now()) * 1_000_000n - hrtime.bigint()
  const now = () => epoch + hrtime.bigint()
  let intervalStart = now()
  const queue: HttpObservation[] = []
  let rejectedSpam = 0
  let pending: Promise<void> | undefined
  let stopping: Promise<void> | undefined

  function flush() {
    if (!pending && (queue.length > 0 || rejectedSpam > 0)) {
      const batch = queue.splice(0)
      const ended = now()
      const points: object[] = batch.length > 0 ? [durationMetric(batch, intervalStart, ended)] : []
      if (rejectedSpam > 0) {
        points.push({ name: 'submission.rejected_spam', unit: '{response}',
          sum: { aggregationTemporality: 1, isMonotonic: true, dataPoints: [
            { startTimeUnixNano: String(intervalStart), timeUnixNano: String(ended), asInt: String(rejectedSpam) },
          ] } })
        rejectedSpam = 0
      }
      pending = Promise.allSettled([
        ...(batch.length > 0 ? [post(traces, { resourceSpans: [{ resource, scopeSpans: [{ scope, spans: batch.map(span) }] }] })] : []),
        post(metrics, { resourceMetrics: [{ resource, scopeMetrics: [{ scope, metrics: points }] }] }),
      ]).then(results => {
        if (results.some(result => result.status !== 'fulfilled' || !result.value)) reportFailure()
      }).finally(() => { pending = undefined })
      intervalStart = ended
    }
    return pending
  }

  const timer = setInterval(() => { void flush() }, 1_000).unref()
  return {
    start(method) {
      const start = now()
      return (status, route) => {
        if (!stopping && queue.length < 256) queue.push({ start, end: now(), method: methods.has(method) ? method : '_OTHER', status, route })
      }
    },
    rejectSubmissionSpam() {
      if (!stopping) rejectedSpam++
    },
    stop() {
      return stopping ??= (async () => {
        clearInterval(timer)
        await pending
        await flush()
      })()
    },
  }
}
