import { Err, Ok } from '@oxog/vld'
import type { CommentTransport } from './comment-protocol.js'
import type { Result } from '@oxog/vld'
import type { RevisionedOp } from '../ops/transform.js'
import { builderReceipt, draftRequestSchema } from './draft-protocol.js'
import type { DraftCheckResult } from './draft-protocol.js'
import type { FormPublicationInput, FormPublicationResponse } from './publication-protocol.js'
import { encodeRealtimeFrame, MAX_PRESENCE_SELECTION, MAX_REALTIME_MESSAGE_BYTES, parseRealtimeServerFrame } from './realtime-protocol.js'
import type { PresenceMember, RealtimeClientMessage } from './realtime-protocol.js'
import type { BuilderDraft, BuilderHistory, BuilderReceipt, BuilderTransport, TransportFailure } from './transport.js'
import { createHttpBuilderTransport } from './transport-http.js'
import type { HttpBuilderTransportOptions } from './transport-http.js'

type Socket = Pick<WebSocket, 'readyState' | 'send' | 'close' | 'onopen' | 'onclose' | 'onerror' | 'onmessage'>
type Submit = Result<BuilderReceipt, TransportFailure>
type TransactionFrame = Extract<RealtimeClientMessage, { t: 'tx' }>
type PresenceFrame = Extract<RealtimeClientMessage, { t: 'presence' }>

export interface BuilderPresence {
  readonly selection: readonly PresenceMember['selection'][number][]
  readonly view: PresenceMember['view']
  readonly pageId?: NonNullable<PresenceMember['pageId']>
}

export interface WebSocketBuilderTransport extends BuilderTransport, CommentTransport {
  subscribeComments(listener: () => void): () => void
  getDraft(signal: AbortSignal): Promise<Result<BuilderDraft, TransportFailure>>
  checkDraft(signal: AbortSignal): Promise<Result<DraftCheckResult, TransportFailure>>
  publishDraft(input: FormPublicationInput, key: string, signal: AbortSignal): Promise<Result<FormPublicationResponse, TransportFailure>>
  getPresence(): readonly PresenceMember[]
  subscribePresence(listener: () => void): () => void
  setPresence(presence: BuilderPresence): void
}

export interface WebSocketBuilderTransportOptions extends HttpBuilderTransportOptions {
  readonly createSocket?: () => Socket
}

const open = 1
const connectionTimeoutMs = 5_000
const heartbeatMs = 25_000
const receiptTimeoutMs = 5_000
const presenceIntervalMs = 100
const firstRetryMs = 1_000
const maxRetryMs = 10_000
const encoder = new TextEncoder()
const emptyPresence: readonly PresenceMember[] = Object.freeze([])

function rejection(code: string): Submit {
  if (code === 'conflict.resync_required') return Err({ code: 'resync_required' })
  let status: number
  if (code === 'auth.unauthenticated') status = 401
  else if (code === 'auth.forbidden' || code === 'tenant.suspended') status = 403
  else if (code.endsWith('.not_found')) status = 404
  else if (code.startsWith('conflict.')) status = 409
  else if (code.startsWith('validation.')) status = 422
  else return Err({ code: 'offline' })
  return Err({ code: 'request_failed', status, apiCode: code })
}

function browserSocket(): Socket {
  const url = new URL('/api/v1/realtime', globalThis.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return new WebSocket(url)
}

export function createWebSocketBuilderTransport({ createSocket = browserSocket, ...options }: WebSocketBuilderTransportOptions): WebSocketBuilderTransport {
  const { formId } = options
  const http = createHttpBuilderTransport(options)
  const listeners = new Set<() => void>()
  const presenceListeners = new Set<() => void>()
  const commentListeners = new Set<() => void>()
  const pending = new Map<string, (result: Submit) => void>()
  const history: { readonly items: readonly RevisionedOp[]; readonly bytes: number }[] = []
  let historyBytes = 0
  let socket: Socket | undefined
  let requestedRev: number | undefined
  let joiningFrom: number | undefined
  let head: number | undefined
  let needsDraft = false
  let members = emptyPresence
  let localPresence: PresenceFrame | undefined
  let presenceChanged = false
  let retryMs = firstRetryMs
  let stopPolling: (() => void) | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let connectTimer: ReturnType<typeof setTimeout> | undefined
  let pulseTimer: ReturnType<typeof setInterval> | undefined
  let pongTimer: ReturnType<typeof setTimeout> | undefined
  let presenceTimer: ReturnType<typeof setTimeout> | undefined

  function notify() {
    for (const listener of listeners) listener()
  }

  function notifyComments() {
    for (const listener of commentListeners) listener()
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

  function showPresence(next: readonly PresenceMember[]) {
    if (!members.length && !next.length) return
    members = next
    for (const listener of presenceListeners) listener()
  }

  function publishPresence() {
    const active = socket
    if (!active || head === undefined || !localPresence || !presenceChanged || presenceTimer !== undefined) return
    if (!send(active, localPresence)) return
    presenceChanged = false
    presenceTimer = setTimeout(() => {
      presenceTimer = undefined
      publishPresence()
    }, presenceIntervalMs)
  }

  function submitSocket(active: Socket, message: TransactionFrame, signal: AbortSignal): Promise<Submit> {
    return new Promise(resolve => {
      const { txId } = message.tx
      const abort = () => settle(Err({ code: 'offline' }))
      const timeout = setTimeout(() => unavailable(active), receiptTimeoutMs)
      function settle(result: Submit) {
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
        pending.delete(txId)
        resolve(result)
      }
      pending.set(txId, settle)
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted || !send(active, message)) abort()
    })
  }

  function detach(active: Socket) {
    socket = undefined
    head = joiningFrom = undefined
    history.length = 0
    historyBytes = 0
    clearTimeout(connectTimer)
    clearInterval(pulseTimer)
    clearTimeout(pongTimer)
    clearTimeout(presenceTimer)
    presenceTimer = undefined
    active.onopen = active.onclose = active.onerror = active.onmessage = null
    active.close()
    for (const settle of pending.values()) settle(Err({ code: 'offline' }))
    showPresence(emptyPresence)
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
        showPresence(message.members)
        presenceChanged = true
        publishPresence()
        notify()
        notifyComments()
        return
      case 'ops':
        if (head === undefined) return
        record(message.rev, message.items, wire)
        notify()
        return
      case 'ack': {
        const settle = pending.get(message.txId)
        if (!settle) return
        record(message.receipt.rev, message.receipt.applied, wire)
        settle(Ok(builderReceipt(message.receipt)))
        return
      }
      case 'reject':
        pending.get(message.txId)?.(rejection(message.code))
        return
      case 'presence':
        if (head !== undefined) showPresence(message.members)
        return
      case 'comment':
        if (head !== undefined) notifyComments()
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
    checkDraft: http.checkDraft,
    publishDraft: http.publishDraft,
    commentCounts: http.commentCounts,
    listComments: http.listComments,
    createComment: http.createComment,
    resolveComment: http.resolveComment,
    subscribeComments(listener) {
      commentListeners.add(listener)
      return () => { commentListeners.delete(listener) }
    },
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
    async submit(transaction, signal) {
      if (signal.aborted) return Err({ code: 'offline' })
      const active = socket
      if (active && head !== undefined && !pending.has(transaction.txId)) {
        const { baseRev, ...tx } = transaction
        const request = draftRequestSchema.safeParse({ baseRev, tx })
        if (request.success) {
          const result = await submitSocket(active, { t: 'tx', formId, ...request.data }, signal)
          if (result.success || result.error.code !== 'offline' || signal.aborted) return result
        }
      }
      return http.submit(transaction, signal)
    },
    getPresence: () => members,
    subscribePresence(listener) {
      presenceListeners.add(listener)
      return () => { presenceListeners.delete(listener) }
    },
    setPresence({ selection, view, pageId }) {
      localPresence = { t: 'presence', formId, selection: selection.slice(0, MAX_PRESENCE_SELECTION), view, ...(pageId && { pageId }) }
      presenceChanged = true
      publishPresence()
    },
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
        localPresence = undefined
        presenceChanged = false
        retryMs = firstRetryMs
      }
    },
  }
}
