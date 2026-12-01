import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  encodeRealtimeFrame, formIdSchema, MAX_REALTIME_MESSAGE_BYTES, parseRealtimeClientFrame, revisionQuerySchema,
} from '@wrongform/builder-core'
import type { RealtimeClientMessage, RealtimeServerMessage } from '@wrongform/builder-core'
import { newId, WfError } from '@wrongform/kernel'
import type { RequestContextStore } from '@wrongform/kernel'
import { WebSocket, WebSocketServer } from 'ws'
import type { RawData } from 'ws'
import type { HttpIdentity } from '../http/security.js'
import type { createDraftService } from '../services/drafts/draft-service.js'

export type SubscribeDraftUpdates = (commit: (payload: string) => void, reconnect: () => void) => Promise<() => Promise<void>>

type Session = Extract<HttpIdentity, { kind: 'session' }> & { readonly tenantId: string }
type Drafts = Pick<ReturnType<typeof createDraftService>, 'getOps' | 'submitTransaction'>

interface GatewayOptions {
  readonly origin: string
  readonly requests: RequestContextStore
  readonly authenticate: (request: Request) => Promise<HttpIdentity | null>
  readonly drafts: Drafts
  readonly subscribe: SubscribeDraftUpdates
}

const route = '/api/v1/realtime'
const connectionLimit = 256
const formLimit = 8
const pendingLimit = 16

function isSession(identity: HttpIdentity | null): identity is Session {
  return identity?.kind === 'session' && identity.tenantId !== null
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
  readonly #forms = new Map<string, number>()
  readonly #dirty = new Set<string>()
  readonly #messages: { message: RealtimeClientMessage; bytes: number }[] = []
  #pendingBytes = 0
  #running: Promise<void> | undefined
  readonly #idle: NodeJS.Timeout

  constructor(
    readonly socket: WebSocket,
    readonly request: Request,
    readonly identity: Session,
    readonly options: GatewayOptions,
    dispose: () => void,
  ) {
    this.#idle = setTimeout(() => socket.terminate(), 65_000).unref()
    socket.on('error', () => socket.terminate())
    socket.once('close', () => {
      clearTimeout(this.#idle)
      this.#forms.clear()
      this.#dirty.clear()
      this.#messages.length = 0
      this.#pendingBytes = 0
      dispose()
    })
    socket.on('message', (data, binary) => {
      if (socket.readyState !== WebSocket.OPEN) return
      if (binary) { socket.close(1003, 'Text frames required'); return }
      const frame = text(data)
      const parsed = parseRealtimeClientFrame(frame)
      if (!parsed.success) { socket.close(1008, 'Invalid message'); return }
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
      const delivered = this.#forms.get(formId)
      if (delivered !== undefined && (rev === undefined || rev > delivered)) this.#dirty.add(formId)
    }
    if (this.#dirty.size) this.#schedule()
  }

  async stop() {
    this.socket.terminate()
    await this.#running
  }

  #schedule() {
    this.#running ??= this.#drain().catch(() => this.socket.close(1011, 'Realtime unavailable')).finally(() => {
      this.#running = undefined
      if (this.socket.readyState === WebSocket.OPEN && (this.#messages.length || this.#dirty.size)) this.#schedule()
    })
  }

  async #drain() {
    while (this.socket.readyState === WebSocket.OPEN) {
      const pending = this.#messages.shift()
      if (pending) this.#pendingBytes -= pending.bytes
      const formId = this.#dirty.values().next().value
      if (!pending && !formId) return
      const session = await this.options.authenticate(this.request)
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
        }
      })
    }
  }

  #resync(formId: string) {
    this.#forms.delete(formId)
    this.#dirty.delete(formId)
    send(this.socket, { t: 'resync', formId })
  }

  async #history(formId: string, sinceRev?: number) {
    const rev = sinceRev ?? this.#forms.get(formId)
    if (rev === undefined) return
    try {
      const history = await this.options.drafts.getOps(formId, rev)
      if (this.socket.readyState !== WebSocket.OPEN) return
      const frame: RealtimeServerMessage = sinceRev !== undefined
        ? { t: 'joined', formId, rev: history.rev, missed: history.items, members: [] }
        : { t: 'ops', formId, ...history }
      if ((sinceRev !== undefined || history.items.length > 0) && !send(this.socket, frame)) {
        this.#resync(formId)
        return
      }
      this.#forms.set(formId, history.rev)
      if (sinceRev !== undefined) this.#dirty.add(formId)
    } catch (error) {
      const code = errorCode(error)
      if (code === 'conflict.resync_required') this.#resync(formId)
      else {
        this.#forms.delete(formId)
        this.#dirty.delete(formId)
        send(this.socket, { t: 'error', formId, code })
      }
    }
  }

  async #receive(message: RealtimeClientMessage) {
    switch (message.t) {
      case 'ping':
        send(this.socket, { t: 'pong' })
        this.wake()
        return
      case 'join':
        if (!this.#forms.has(message.formId) && this.#forms.size >= formLimit) {
          send(this.socket, { t: 'error', formId: message.formId, code: 'realtime.form_limit' })
        } else await this.#history(message.formId, message.sinceRev)
        return
      case 'leave':
        this.#forms.delete(message.formId)
        this.#dirty.delete(message.formId)
        return
      case 'presence':
        send(this.socket, { t: 'error', formId: message.formId, code: 'realtime.presence_unavailable' })
        return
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
  return async (server: Server): Promise<() => Promise<void>> => {
    const peers = new Set<DraftConnection>()
    const upgrades = new Map<Duplex, Promise<void>>()
    let stopping = false
    const unsubscribe = await options.subscribe(payload => {
      const separator = payload.indexOf(':')
      if (separator < 0) return
      const id = formIdSchema.safeParse(payload.slice(0, separator))
      const rev = revisionQuerySchema.safeParse(payload.slice(separator + 1))
      if (id.success && rev.success) for (const peer of peers) peer.wake(id.data, Number(rev.data))
    }, () => { for (const peer of peers) peer.wake() })
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_REALTIME_MESSAGE_BYTES, perMessageDeflate: false })

    async function upgrade(incoming: IncomingMessage, socket: Duplex, head: Buffer) {
      if (incoming.url !== route || incoming.method !== 'GET') return rejectUpgrade(socket, '404 Not Found')
      if (incoming.headers.origin !== options.origin) return rejectUpgrade(socket, '403 Forbidden')
      if (peers.size + upgrades.size >= connectionLimit) return rejectUpgrade(socket, '503 Service Unavailable')
      const cookie = incoming.headers.cookie
      const request = new Request(options.origin + route, cookie ? { headers: { cookie } } : {})
      const session = await options.authenticate(request)
      if (stopping || socket.destroyed) return
      if (!isSession(session)) return rejectUpgrade(socket, '401 Unauthorized')
      wss.handleUpgrade(incoming, socket, head, upgraded => {
        const peer = new DraftConnection(upgraded, request, session, options, () => { peers.delete(peer) })
        peers.add(peer)
      })
    }

    function onUpgrade(incoming: IncomingMessage, socket: Duplex, head: Buffer) {
      socket.on('error', () => socket.destroy())
      const timer = setTimeout(() => socket.destroy(), 10_000).unref()
      const job = upgrade(incoming, socket, head)
        .catch(() => { if (!socket.destroyed) rejectUpgrade(socket, '503 Service Unavailable') })
        .finally(() => { clearTimeout(timer); upgrades.delete(socket) })
      upgrades.set(socket, job)
    }

    server.on('upgrade', onUpgrade)
    return async () => {
      stopping = true
      server.off('upgrade', onUpgrade)
      for (const socket of upgrades.keys()) socket.destroy()
      await Promise.all([
        unsubscribe(), ...upgrades.values(), ...Array.from(peers, peer => peer.stop()),
        new Promise<void>((resolve, reject) => wss.close(error => error ? reject(error) : resolve())),
      ])
    }
  }
}
