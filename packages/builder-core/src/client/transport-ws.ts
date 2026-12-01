import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import type { RevisionedOp } from '../ops/transform.js'
import { encodeRealtimeFrame, MAX_REALTIME_MESSAGE_BYTES, parseRealtimeServerFrame } from './realtime-protocol.js'
import type { RealtimeClientMessage } from './realtime-protocol.js'
import type { BuilderDraft, BuilderHistory, BuilderTransport, TransportFailure } from './transport.js'
import { createHttpBuilderTransport } from './transport-http.js'
import type { HttpBuilderTransportOptions } from './transport-http.js'

type Socket = Pick<WebSocket, 'readyState' | 'send' | 'close' | 'onopen' | 'onclose' | 'onerror' | 'onmessage'>

export interface WebSocketBuilderTransportOptions extends HttpBuilderTransportOptions {
  readonly createSocket?: () => Socket
}

const open = 1
const connectionTimeoutMs = 5_000
const heartbeatMs = 25_000
const firstRetryMs = 1_000
const maxRetryMs = 10_000
const encoder = new TextEncoder()

function browserSocket(): Socket {
  const url = new URL('/api/v1/realtime', globalThis.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return new WebSocket(url)
}

export function createWebSocketBuilderTransport({ createSocket = browserSocket, ...options }: WebSocketBuilderTransportOptions):
  BuilderTransport & { getDraft(signal: AbortSignal): Promise<Result<BuilderDraft, TransportFailure>> } {
  const { formId } = options
  const http = createHttpBuilderTransport(options)
  const listeners = new Set<() => void>()
  const history: { readonly items: readonly RevisionedOp[]; readonly bytes: number }[] = []
  let historyBytes = 0
  let socket: Socket | undefined
  let requestedRev: number | undefined
  let joiningFrom: number | undefined
  let head: number | undefined
  let needsDraft = false
  let retryMs = firstRetryMs
  let stopPolling: (() => void) | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let connectTimer: ReturnType<typeof setTimeout> | undefined
  let pulseTimer: ReturnType<typeof setInterval> | undefined
  let pongTimer: ReturnType<typeof setTimeout> | undefined

  function notify() {
    for (const listener of listeners) listener()
  }

  function poll() {
    if (listeners.size) stopPolling ??= http.subscribe?.(notify)
  }

  function send(active: Socket, message: RealtimeClientMessage): boolean {
    if (active.readyState !== open) return false
    const encoded = encodeRealtimeFrame(message)
    if (!encoded.success) return false
    try { active.send(encoded.data); return true } catch { return false }
  }

  function detach(active: Socket) {
    socket = undefined
    head = joiningFrom = undefined
    history.length = 0
    historyBytes = 0
    clearTimeout(connectTimer)
    clearInterval(pulseTimer)
    clearTimeout(pongTimer)
    active.onopen = active.onclose = active.onerror = active.onmessage = null
    active.close()
  }

  function retry() {
    if (!listeners.size || needsDraft) return
    retryTimer = setTimeout(connect, retryMs)
    retryMs = Math.min(maxRetryMs, retryMs * 2)
  }

  function unavailable(active: Socket) {
    if (socket !== active) return
    const wasReady = head !== undefined
    detach(active)
    poll()
    retry()
    if (wasReady) notify()
  }

  function join() {
    const active = socket
    if (!active || active.readyState !== open || requestedRev === undefined || joiningFrom !== undefined) return
    joiningFrom = requestedRev
    if (!send(active, { t: 'join', formId, sinceRev: joiningFrom })) unavailable(active)
  }

  function record(rev: number, items: readonly RevisionedOp[], wire: string) {
    head = Math.max(head ?? 0, rev)
    if (!items.length) return
    const bytes = encoder.encode(wire).byteLength
    history.push({ items, bytes })
    historyBytes += bytes
    while (historyBytes > MAX_REALTIME_MESSAGE_BYTES) historyBytes -= history.shift()?.bytes ?? 0
  }

  function buffered(sinceRev: number): BuilderHistory | undefined {
    if (head === undefined || sinceRev > head || head - sinceRev > 1_000) return
    const items: RevisionedOp[] = []
    let rev = sinceRev
    for (const chunk of history) {
      for (const item of chunk.items) {
        if (item.rev !== rev + 1) continue
        items.push(item)
        rev = item.rev
      }
    }
    if (rev === head) return { rev, items }
  }

  function receive(active: Socket, wire: unknown) {
    if (socket !== active) return
    if (typeof wire !== 'string') { unavailable(active); return }
    const parsed = parseRealtimeServerFrame(wire)
    if (!parsed.success) { unavailable(active); return }
    const message = parsed.data
    if ('formId' in message && message.formId !== undefined && message.formId !== formId) return
    switch (message.t) {
      case 'joined':
        if (head !== undefined || joiningFrom !== message.rev - message.missed.length) { unavailable(active); return }
        clearTimeout(connectTimer)
        retryMs = firstRetryMs
        stopPolling?.()
        stopPolling = undefined
        record(message.rev, message.missed, wire)
        pulseTimer = setInterval(() => {
          if (!send(active, { t: 'ping' })) { unavailable(active); return }
          pongTimer = setTimeout(() => unavailable(active), connectionTimeoutMs)
        }, heartbeatMs)
        notify()
        return
      case 'ops':
        if (head === undefined) return
        record(message.rev, message.items, wire)
        notify()
        return
      case 'pong':
        clearTimeout(pongTimer)
        return
      case 'resync':
        needsDraft = true
        detach(active)
        poll()
        notify()
        return
      case 'error':
        unavailable(active)
    }
  }

  function connect() {
    if (!listeners.size || socket || needsDraft) return
    let active: Socket
    try { active = createSocket() } catch { retry(); return }
    socket = active
    active.onopen = join
    active.onclose = active.onerror = () => unavailable(active)
    active.onmessage = event => receive(active, event.data)
    connectTimer = setTimeout(() => unavailable(active), connectionTimeoutMs)
    join()
  }

  return {
    async getOps(sinceRev, signal) {
      if (signal.aborted) return Err({ code: 'offline' })
      requestedRev = sinceRev
      if (needsDraft) return Err({ code: 'resync_required' })
      join()
      const recent = buffered(sinceRev)
      return recent ? Ok(recent) : http.getOps(sinceRev, signal)
    },
    async getDraft(signal) {
      const result = await http.getDraft(signal)
      if (result.success && !signal.aborted) {
        needsDraft = false
        requestedRev = result.data.rev
        clearTimeout(retryTimer)
        if (socket) detach(socket)
        poll()
        connect()
      }
      return result
    },
    submit: http.submit,
    subscribe(remoteChanged) {
      listeners.add(remoteChanged)
      if (listeners.size === 1) { poll(); connect() }
      return () => {
        listeners.delete(remoteChanged)
        if (listeners.size) return
        stopPolling?.()
        stopPolling = undefined
        clearTimeout(retryTimer)
        if (socket) {
          if (head !== undefined) send(socket, { t: 'leave', formId })
          detach(socket)
        }
        requestedRev = undefined
        needsDraft = false
        retryMs = firstRetryMs
      }
    },
  }
}
