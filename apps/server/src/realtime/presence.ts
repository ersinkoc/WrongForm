import { isDeepStrictEqual } from 'node:util'
import { v } from '@oxog/vld'
import { formIdSchema, MAX_PRESENCE_MEMBERS, presenceMemberSchema } from '@wrongform/builder-core'
import type { PresenceMember } from '@wrongform/builder-core'
import { newId, tenantIdSchema } from '@wrongform/kernel'
import type { SecretKeyRing } from '@wrongform/kernel'

const leaseMs = 10_000
const clockToleranceMs = 2_000
const maxNotificationBytes = 6_144
const maxPendingNotifications = 2_048
const address = { tenantId: null, owner: 'core', name: 'builder-realtime-presence' }
const connectionId = v.string().regex(/^wsc_[0-9A-HJKMNP-TV-Z]{26}$/u)
const eventScope = v.strictObject({
  gatewayId: connectionId,
  tenantId: tenantIdSchema,
  formId: formIdSchema,
  expiresAt: v.number().int().positive(),
})
const eventSchema = v.discriminatedUnion('type', [
  eventScope.extend({ type: v.literal('present'), member: presenceMemberSchema }),
  eventScope.extend({ type: v.literal('leave'), connectionId }),
])
type PresenceEvent = v.infer<typeof eventSchema>
type Update = { readonly type: 'present'; readonly member: PresenceMember } | { readonly type: 'leave'; readonly connectionId: string }

interface Room {
  readonly tenantId: string
  readonly formId: string
  readonly local: Map<string, PresenceMember>
  readonly remote: Map<string, { readonly member: PresenceMember; readonly expiresAt: number }>
}

export class PresenceHub {
  readonly #gatewayId = newId('wsc')
  readonly #rooms = new Map<string, Room>()
  readonly #pending = new Map<string, PresenceEvent>()
  #publishing: Promise<void> | undefined

  constructor(
    private readonly keys: Pick<SecretKeyRing, 'encrypt' | 'decrypt'>,
    private readonly publish: (payloads: readonly string[]) => Promise<void>,
    private readonly changed: (tenantId: string, formId: string) => void,
  ) {}

  roster(tenantId: string, formId: string, self: PresenceMember): PresenceMember[] {
    const room = this.#rooms.get(`${tenantId}:${formId}`)
    const members = new Map(room?.local)
    const now = Date.now()
    for (const [id, entry] of room?.remote ?? []) if (entry.expiresAt > now) members.set(id, entry.member)
    members.delete(self.connectionId)
    return [self, ...[...members.values()].slice(0, MAX_PRESENCE_MEMBERS - 1)]
  }

  update(tenantId: string, formId: string, member: PresenceMember) {
    const key = `${tenantId}:${formId}`
    let room = this.#rooms.get(key)
    if (!room) {
      room = { tenantId, formId, local: new Map(), remote: new Map() }
      this.#rooms.set(key, room)
    }
    const previous = room.local.get(member.connectionId)
    room.local.set(member.connectionId, member)
    this.#enqueue(tenantId, formId, member.connectionId, { type: 'present', member })
    if (!isDeepStrictEqual(previous, member)) this.changed(tenantId, formId)
  }

  leave(tenantId: string, formId: string, id: string) {
    const key = `${tenantId}:${formId}`
    const room = this.#rooms.get(key)
    if (!room?.local.delete(id)) return
    if (!room.local.size) this.#rooms.delete(key)
    this.#enqueue(tenantId, formId, id, { type: 'leave', connectionId: id })
    this.changed(tenantId, formId)
  }

  receive(payload: string) {
    const event = this.#open(payload)
    if (!event || event.gatewayId === this.#gatewayId) return
    const now = Date.now()
    if (event.expiresAt <= now || event.expiresAt > now + leaseMs + clockToleranceMs) return
    const room = this.#rooms.get(`${event.tenantId}:${event.formId}`)
    if (!room) return
    if (event.type === 'leave') {
      if (room.remote.delete(event.connectionId)) this.changed(event.tenantId, event.formId)
      return
    }
    const id = event.member.connectionId
    if (room.local.has(id)) return
    const previous = room.remote.get(id)
    if (previous && event.expiresAt < previous.expiresAt) return
    if (!previous && room.remote.size >= MAX_PRESENCE_MEMBERS) return
    room.remote.set(id, { member: event.member, expiresAt: Math.min(now + leaseMs, event.expiresAt) })
    if (!isDeepStrictEqual(previous?.member, event.member)) this.changed(event.tenantId, event.formId)
  }

  expire() {
    const now = Date.now()
    for (const room of this.#rooms.values()) {
      let changed = false
      for (const [id, entry] of room.remote) {
        if (entry.expiresAt <= now) changed = room.remote.delete(id) || changed
      }
      if (changed) this.changed(room.tenantId, room.formId)
    }
  }

  async stop() {
    while (this.#publishing) await this.#publishing
  }

  #open(payload: string): PresenceEvent | undefined {
    if (payload.length > maxNotificationBytes || !/^\d{1,10}:[A-Za-z0-9_-]+$/u.test(payload)) return
    const separator = payload.indexOf(':')
    try {
      const version = Number(payload.slice(0, separator))
      const plaintext = this.keys.decrypt(address, Buffer.from(payload.slice(separator + 1), 'base64url'), version)
      const event = eventSchema.safeParse(JSON.parse(plaintext))
      return event.success ? event.data : undefined
    } catch { return undefined }
  }

  #enqueue(tenantId: string, formId: string, id: string, update: Update) {
    const key = `${tenantId}:${formId}:${id}`
    this.#pending.delete(key)
    if (this.#pending.size >= maxPendingNotifications) {
      const oldest = this.#pending.keys().next().value
      if (oldest) this.#pending.delete(oldest)
    }
    this.#pending.set(key, { ...update, tenantId, formId, gatewayId: this.#gatewayId, expiresAt: Date.now() + leaseMs })
    this.#schedule()
  }

  #schedule() {
    this.#publishing ??= Promise.resolve().then(() => this.#sendPending()).finally(() => {
      this.#publishing = undefined
      if (this.#pending.size) this.#schedule()
    })
  }

  async #sendPending() {
    while (this.#pending.size) {
      const events = [...this.#pending.values()]
      this.#pending.clear()
      const now = Date.now()
      try {
        const payloads = events.filter(event => event.expiresAt > now).map(event => {
          const { keyVersion, ciphertext } = this.keys.encrypt(address, JSON.stringify(event))
          return `${keyVersion}:${Buffer.from(ciphertext).toString('base64url')}`
        }).filter(payload => payload.length <= maxNotificationBytes)
        if (payloads.length) await this.publish(payloads)
      } catch {
        // The next lease refresh recovers ephemeral updates after a PostgreSQL outage.
      }
    }
  }
}
