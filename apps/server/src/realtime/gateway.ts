import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  commentIdSchema, encodeRealtimeFrame, formIdSchema, MAX_REALTIME_MESSAGE_BYTES, parseRealtimeClientFrame, revisionQuerySchema,
} from '@wrongform/builder-core'
import type { PresenceMember, RealtimeClientMessage, RealtimeServerMessage } from '@wrongform/builder-core'
import { newId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { HookLogger, RequestContextStore, SecretKeyRing } from '@wrongform/kernel'
import { WebSocket, WebSocketServer } from 'ws'
import type { RawData } from 'ws'
import { createClientIpResolver } from '../http/client-ip.js'
import type { HttpIdentity } from '../http/security.js'
import type { createDraftService } from '../services/drafts/draft-service.js'
import { PresenceHub } from './presence.js'
import type { TenantDraftSource } from './tenant-drafts.js'

export type SubscribeRealtime = (receive: (payload: string) => void, reconnect: () => void) => Promise<() => Promise<void>>

type Session = Extract<HttpIdentity, { kind: 'session' }> & { readonly tenantId: string }
type Drafts = Pick<ReturnType<typeof createDraftService>, 'getOps' | 'submitTransaction'>

interface GatewayOptions {
  readonly resolveOrigin: () => Promise<URL>
  readonly requireOriginHostname?: boolean
  readonly trustedProxies?: readonly string[]
  readonly enforceTenantNetwork?: (tenantId: string, clientIp: string | null) => Promise<void>
  readonly requests: RequestContextStore
  readonly authenticate: (request: Request) => Promise<HttpIdentity | null>
  readonly displayName: (userId: string) => Promise<string | undefined>
  readonly drafts: Drafts
  readonly latestSubmissionNumber: (formId: string) => Promise<number>
  readonly subscribeDrafts: SubscribeRealtime
  readonly tenantDraftSource?: (tenantId: string) => Promise<TenantDraftSource | null>
  readonly subscribePresence: SubscribeRealtime
  readonly subscribeNotifications?: SubscribeRealtime
  readonly publishPresence: (payloads: readonly string[]) => Promise<void>
  readonly secretKeys: SecretKeyRing
  readonly logger?: HookLogger
}

const route = '/api/v1/realtime'
const connectionLimit = 256
const formLimit = 8
const pendingLimit = 16

function isSession(identity: HttpIdentity | null): identity is Session {
  return identity?.kind === 'session' && identity.tenantId !== null
}

// Records name the refused control only. Addresses, cookies and frames stay out of the log.
function record({ logger }: GatewayOptions, level: 'warn' | 'error', reason: string, message: string) {
  try { logger?.[level]({ operationId: 'openRealtime', reason }, message) } catch { /* Logging must not affect the connection. */ }
}

async function authenticate(options: GatewayOptions, request: Request, clientIp: string | null) {
  try {
    const identity = await options.authenticate(request)
    if (isSession(identity)) await options.enforceTenantNetwork?.(identity.tenantId, clientIp)
    return identity
  } catch (error) {
    if (error instanceof WfError && ['auth.tenant_network_denied', 'auth.tenant_sso_required', 'auth.tenant_mfa_required', 'auth.tenant_session_expired', 'tenant.suspended'].includes(error.code)) {
      record(options, 'warn', error.code, 'Realtime access denied')
      return null
    }
    throw error
  }
}

function errorCode(error: unknown): string {
  return error instanceof WfError && /^[a-z][a-z0-9_.-]{0,127}$/u.test(error.code) ? error.code : 'realtime.unavailable'
}

function send(socket: WebSocket, message: RealtimeServerMessage): boolean {
  if (socket.readyState !== WebSocket.OPEN) return false
  if (socket.bufferedAmount >= MAX_REALTIME_MESSAGE_BYTES) {
    socket.close(1013, 'Reconnect to sync')
    return false
  }
  const frame = encodeRealtimeFrame(message)
  if (!frame.success) return false
  socket.send(frame.data)
  return true
}

function text(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  return Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8')
}

class DraftConnection {
  readonly #id = newId('wsc')
  readonly #forms = new Map<string, { readonly rev: number; readonly member: PresenceMember }>()
  readonly #dirty = new Set<string>()
  readonly #comments = new Map<string, string>()
  readonly #showPresence = new Set<string>()
  readonly #renewPresence = new Set<string>()
  readonly #messages: { message: RealtimeClientMessage; bytes: number }[] = []
  #presenceTimes: number[] = []
  #pendingBytes = 0
  #watch: { readonly formId: string; readonly latestNumber: number | undefined } | undefined
  #responsesPending = false
  #watchNotifications = false
  #notificationsPending = false
  #running: Promise<void> | undefined
  readonly #idle: NodeJS.Timeout

  constructor(
    readonly socket: WebSocket,
    readonly request: Request,
    readonly clientIp: string | null,
    readonly identity: Session,
    readonly displayName: string,
    readonly options: GatewayOptions,
    readonly presence: PresenceHub,
    dispose: () => void,
  ) {
    this.#idle = setTimeout(() => socket.terminate(), 65_000).unref()
    socket.on('error', () => socket.terminate())
    socket.once('close', () => {
      clearTimeout(this.#idle)
      for (const id of this.#forms.keys()) this.#leave(id)
      this.#messages.length = 0
      this.#pendingBytes = 0
      dispose()
    })
    socket.on('message', (data, binary) => {
      if (socket.readyState !== WebSocket.OPEN) return
      if (binary) {
        record(options, 'warn', 'binary_frame', 'Realtime message rejected')
        socket.close(1003, 'Text frames required')
        return
      }
      const frame = text(data)
      const parsed = parseRealtimeClientFrame(frame)
      if (!parsed.success) {
        record(options, 'warn', 'invalid_message', 'Realtime message rejected')
        socket.close(1008, 'Invalid message')
        return
      }
      if (parsed.data.t === 'presence' && !this.#allowPresence()) return
      const bytes = Buffer.byteLength(frame)
      if (this.#messages.length >= pendingLimit || this.#pendingBytes + bytes > MAX_REALTIME_MESSAGE_BYTES) {
        socket.close(1013, 'Reconnect to sync')
        return
      }
      this.#idle.refresh()
      this.#messages.push({ message: parsed.data, bytes })
      this.#pendingBytes += bytes
      this.#schedule()
    })
  }

  wake(formId?: string, rev?: number) {
    if (formId === undefined) {
      for (const id of this.#forms.keys()) this.#dirty.add(id)
    } else {
      const state = this.#forms.get(formId)
      if (state && (rev === undefined || rev > state.rev)) this.#dirty.add(formId)
    }
    if (this.#dirty.size) this.#schedule()
  }

  showComment(formId: string, commentId: string) {
    if (!this.#forms.has(formId)) return
    this.#comments.set(formId, commentId)
    this.wake(formId)
  }

  showPresence(tenantId: string, formId: string) {
    if (tenantId !== this.identity.tenantId || !this.#forms.has(formId)) return
    this.#showPresence.add(formId)
    this.wake(formId)
  }

  refreshPresence() {
    for (const formId of this.#forms.keys()) this.#renewPresence.add(formId)
    this.wake()
  }

  wakeResponses(formId?: string) {
    if (!this.#watch || (formId !== undefined && formId !== this.#watch.formId)) return
    this.#responsesPending = true
    this.#schedule()
  }

  wakeNotifications(tenantId?: string, userId?: string) {
    if (!this.#watchNotifications || (tenantId !== undefined && (tenantId !== this.identity.tenantId || userId !== this.identity.id))) return
    this.#notificationsPending = true
    this.#schedule()
  }

  async stop() {
    for (const formId of this.#forms.keys()) this.#leave(formId)
    this.socket.terminate()
    await this.#running
  }

  #allowPresence(): boolean {
    const now = performance.now()
    this.#presenceTimes = this.#presenceTimes.filter(time => time > now - 1_000)
    if (this.#presenceTimes.length >= 10) return false
    this.#presenceTimes.push(now)
    return true
  }

  #schedule() {
    this.#running ??= this.#drain().catch(() => this.socket.close(1011, 'Realtime unavailable')).finally(() => {
      this.#running = undefined
      if (this.socket.readyState === WebSocket.OPEN && (this.#messages.length || this.#dirty.size || this.#responsesPending || this.#notificationsPending)) this.#schedule()
    })
  }

  async #drain() {
    while (this.socket.readyState === WebSocket.OPEN) {
      const pending = this.#messages.shift()
      if (pending) this.#pendingBytes -= pending.bytes
      const formId = this.#dirty.values().next().value
      if (!pending && !formId && !this.#responsesPending && !this.#notificationsPending) return
      const session = await authenticate(this.options, this.request, this.clientIp)
      if (this.socket.readyState !== WebSocket.OPEN) return
      if (!isSession(session) || session.id !== this.identity.id || session.tenantId !== this.identity.tenantId) {
        this.socket.close(1008, 'Session changed')
        return
      }
      await this.options.requests.run({
        tenantId: session.tenantId, actor: { kind: 'user', id: session.id }, permissions: session.permissions,
        locale: session.locale ?? 'en', requestId: newId('req'), now: new Date(),
      }, async () => {
        if (pending) await this.#receive(pending.message)
        else if (formId) {
          this.#dirty.delete(formId)
          await this.#history(formId)
        } else if (this.#responsesPending) await this.#responseNotice()
        else {
          this.#notificationsPending = false
          send(this.socket, { t: 'notificationsChanged' })
        }
      })
    }
  }

  #leave(formId: string) {
    this.#forms.delete(formId)
    this.#comments.delete(formId)
    this.#dirty.delete(formId)
    this.#showPresence.delete(formId)
    this.#renewPresence.delete(formId)
    this.presence.leave(this.identity.tenantId, formId, this.#id)
  }

  #resync(formId: string) {
    this.#leave(formId)
    send(this.socket, { t: 'resync', formId })
  }

  async #responseNotice() {
    this.#responsesPending = false
    const watch = this.#watch
    if (!watch) return
    const { formId } = watch
    try {
      const latestNumber = await this.options.latestSubmissionNumber(formId)
      if (watch.latestNumber !== latestNumber && send(this.socket, { t: 'responsesChanged', formId, latestNumber })) {
        this.#watch = { formId, latestNumber }
      }
    } catch (error) {
      this.#watch = undefined
      this.#responsesPending = false
      send(this.socket, { t: 'error', formId, code: errorCode(error) })
    }
  }

  async #history(formId: string, sinceRev?: number) {
    const current = this.#forms.get(formId)
    const rev = sinceRev ?? current?.rev
    if (rev === undefined) return
    const tenantId = this.identity.tenantId
    const commentId = this.#comments.get(formId)
    this.#comments.delete(formId)
    try {
      const history = await this.options.drafts.getOps(formId, rev)
      if (this.socket.readyState !== WebSocket.OPEN) return
      const member: PresenceMember = current?.member ?? {
        connectionId: this.#id, userId: this.identity.id, displayName: this.displayName, selection: [], view: 'design',
      }
      const frame: RealtimeServerMessage = sinceRev !== undefined
        ? { t: 'joined', formId, rev: history.rev, missed: history.items, members: this.presence.roster(tenantId, formId, member) }
        : { t: 'ops', formId, ...history }
      if ((sinceRev !== undefined || history.items.length > 0) && !send(this.socket, frame)) {
        this.#resync(formId)
        return
      }
      this.#forms.set(formId, { rev: history.rev, member })
      const show = this.#showPresence.delete(formId)
      const refresh = this.#renewPresence.delete(formId)
      if (!current || refresh) this.presence.update(tenantId, formId, member)
      if (show && sinceRev === undefined) {
        send(this.socket, { t: 'presence', formId, members: this.presence.roster(tenantId, formId, member) })
      }
      if (commentId !== undefined) send(this.socket, { t: 'comment', formId, commentId })
      if (sinceRev !== undefined) this.#dirty.add(formId)
    } catch (error) {
      const code = errorCode(error)
      if (code === 'conflict.resync_required') this.#resync(formId)
      else {
        this.#leave(formId)
        send(this.socket, { t: 'error', formId, code })
      }
    }
  }

  async #receive(message: RealtimeClientMessage) {
    switch (message.t) {
      case 'ping':
        send(this.socket, { t: 'pong' })
        this.wake()
        this.wakeResponses()
        return
      case 'watchNotifications':
        this.#watchNotifications = true
        send(this.socket, { t: 'notificationsChanged' })
        return
      case 'watchResponses':
        this.#watch = { formId: message.formId, latestNumber: undefined }
        await this.#responseNotice()
        return
      case 'join':
        if (!this.#forms.has(message.formId) && this.#forms.size >= formLimit) {
          send(this.socket, { t: 'error', formId: message.formId, code: 'realtime.form_limit' })
        } else await this.#history(message.formId, message.sinceRev)
        return
      case 'leave':
        this.#leave(message.formId)
        return
      case 'presence': {
        const { formId, selection, view, pageId } = message
        await this.#history(formId)
        const current = this.#forms.get(formId)
        if (!current || this.socket.readyState !== WebSocket.OPEN) return
        const member: PresenceMember = {
          connectionId: this.#id, userId: this.identity.id, displayName: this.displayName, selection, view, ...(pageId && { pageId }),
        }
        this.#forms.set(formId, { rev: current.rev, member })
        this.presence.update(this.identity.tenantId, formId, member)
        return
      }
      case 'tx': {
        const { formId, baseRev, tx } = message
        try {
          if (!this.#forms.has(formId)) throw new WfError('auth.forbidden', 'Join the form before editing')
          const receipt = await this.options.drafts.submitTransaction(formId, { baseRev, tx })
          if (!send(this.socket, { t: 'ack', formId, txId: tx.txId, receipt })) this.#resync(formId)
        } catch (error) {
          send(this.socket, { t: 'reject', formId, txId: tx.txId, code: errorCode(error) })
        }
      }
    }
  }
}

function rejectUpgrade(socket: Duplex, status: string) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

export function createDraftGateway(options: GatewayOptions) {
  const resolveClientIp = createClientIpResolver(options.trustedProxies ?? [])
  return async (server: Server): Promise<() => Promise<void>> => {
    const peers = new Set<DraftConnection>()
    const assignedSource = new WeakMap<DraftConnection, string>()
    const assignedSubscriptions = new Map<string, Promise<() => Promise<void>>>()
    const upgrades = new Map<Duplex, Promise<void>>()
    let stopping = false
    const presence = new PresenceHub(options.secretKeys, options.publishPresence, (tenantId, formId) => {
      if (!stopping) for (const peer of peers) peer.showPresence(tenantId, formId)
    })
    function draftChanged(payload: string, assignment?: string) {
      if (stopping) return
      const separator = payload.indexOf(':')
      if (separator < 0) return
      const id = formIdSchema.safeParse(payload.slice(0, separator))
      if (!id.success) return
      const recipients = [...peers].filter(peer => assignedSource.get(peer) === assignment)
      const value = payload.slice(separator + 1)
      if (value === 'responses') {
        for (const peer of recipients) peer.wakeResponses(id.data)
        return
      }
      const rev = revisionQuerySchema.safeParse(value)
      if (rev.success) {
        for (const peer of recipients) peer.wake(id.data, Number(rev.data))
      } else {
        const comment = commentIdSchema.safeParse(value)
        if (comment.success) for (const peer of recipients) peer.showComment(id.data, comment.data)
      }
    }

    function draftReconnected(assignment?: string) {
      if (stopping) return
      for (const peer of peers) {
        if (assignedSource.get(peer) !== assignment) continue
        peer.wake()
        peer.wakeResponses()
      }
    }

    async function subscribeAssignedDrafts(tenantId: string, source: TenantDraftSource) {
      const key = tenantId + ':' + source.reference
      let subscription = assignedSubscriptions.get(key)
      if (!subscription) {
        subscription = source.subscribe(payload => draftChanged(payload, key), () => draftReconnected(key))
          .catch((error: unknown) => { assignedSubscriptions.delete(key); throw error })
        assignedSubscriptions.set(key, subscription)
      }
      await subscription
      return key
    }

    const subscriptions = await Promise.allSettled([
      options.subscribeDrafts(draftChanged, draftReconnected),
      options.subscribePresence(payload => presence.receive(payload), () => {
        for (const peer of peers) peer.refreshPresence()
      }),
      ...(options.subscribeNotifications ? [options.subscribeNotifications(payload => {
        const [tenantId, userId, remainder] = payload.split(':')
        if (remainder !== undefined || !tenantIdSchema.safeParse(tenantId).success || !userId || !/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u.test(userId)) return
        for (const peer of peers) peer.wakeNotifications(tenantId, userId)
      }, () => {
        for (const peer of peers) peer.wakeNotifications()
      })] : []),
    ])
    const unsubscribe = subscriptions.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
    if (unsubscribe.length !== subscriptions.length) {
      const stopped = await Promise.allSettled(unsubscribe.map(stop => stop()))
      const failures = [...subscriptions, ...stopped].flatMap(result => result.status === 'rejected' ? [result.reason] : [])
      throw new AggregateError(failures, 'Realtime subscriptions could not be opened')
    }
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_REALTIME_MESSAGE_BYTES, perMessageDeflate: false })
    const renew = setInterval(() => { for (const peer of peers) peer.refreshPresence() }, 4_000).unref()
    const expiry = setInterval(() => presence.expire(), 250).unref()

    async function upgrade(incoming: IncomingMessage, socket: Duplex, head: Buffer) {
      if (incoming.url !== route || incoming.method !== 'GET') return rejectUpgrade(socket, '404 Not Found')
      if (peers.size + upgrades.size >= connectionLimit) {
        record(options, 'warn', 'connection_limit', 'Realtime connection refused')
        return rejectUpgrade(socket, '503 Service Unavailable')
      }
      const origin = await options.resolveOrigin()
      if (stopping || socket.destroyed) return
      if (options.requireOriginHostname && URL.parse('https://' + incoming.headers.host)?.hostname !== origin.hostname) {
        return rejectUpgrade(socket, '404 Not Found')
      }
      if (incoming.headers.origin !== origin.origin) {
        record(options, 'warn', 'origin', 'Realtime access denied')
        return rejectUpgrade(socket, '403 Forbidden')
      }
      const cookie = incoming.headers.cookie
      const request = new Request(new URL(route, origin), cookie ? { headers: { cookie } } : {})
      const forwarded = incoming.headers['x-forwarded-for']
      const clientIp = resolveClientIp(incoming.socket.remoteAddress, Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? null)
      const session = await authenticate(options, request, clientIp)
      const name = isSession(session) ? await options.displayName(session.id) : undefined
      if (stopping || socket.destroyed) return
      if (!isSession(session) || name === undefined) return rejectUpgrade(socket, '401 Unauthorized')
      const source = await options.tenantDraftSource?.(session.tenantId)
      if (stopping || socket.destroyed) return
      const assignment = source ? await subscribeAssignedDrafts(session.tenantId, source) : undefined
      if (stopping || socket.destroyed) return
      const displayName = name.trim().slice(0, 200) || 'Editor'
      wss.handleUpgrade(incoming, socket, head, upgraded => {
        const peer = new DraftConnection(upgraded, request, clientIp, session, displayName, options, presence, () => { peers.delete(peer) })
        if (assignment) assignedSource.set(peer, assignment)
        peers.add(peer)
      })
    }

    function onUpgrade(incoming: IncomingMessage, socket: Duplex, head: Buffer) {
      socket.on('error', () => socket.destroy())
      const timer = setTimeout(() => socket.destroy(), 10_000).unref()
      const job = upgrade(incoming, socket, head)
        .catch((error: unknown) => {
          record(options, 'error', errorCode(error), 'Realtime connection failed')
          if (!socket.destroyed) rejectUpgrade(socket, '503 Service Unavailable')
        })
        .finally(() => { clearTimeout(timer); upgrades.delete(socket) })
      upgrades.set(socket, job)
    }

    server.on('upgrade', onUpgrade)
    return async () => {
      stopping = true
      server.off('upgrade', onUpgrade)
      clearInterval(renew)
      clearInterval(expiry)
      for (const socket of upgrades.keys()) socket.destroy()
      const closed = await Promise.allSettled([
        ...unsubscribe.map(stop => stop()), ...upgrades.values(), ...Array.from(peers, peer => peer.stop()), presence.stop(),
        ...Array.from(assignedSubscriptions.values(), pending => pending.then(stop => stop(), () => undefined)),
        new Promise<void>((resolve, reject) => wss.close(error => error ? reject(error) : resolve())),
      ])
      const failures = closed.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
      if (failures.length) throw new AggregateError(failures, 'Realtime shutdown failed')
    }
  }
}
