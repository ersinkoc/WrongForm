import { createEmitter } from '@oxog/emitter'
import type { EventEnvelope } from '@wrongform/plugin-sdk'
import { eventTypeSchema } from './catalog.js'

export type LocalEventNotice = Pick<EventEnvelope, 'id' | 'type' | 'tenantId'>

export class LocalEventNotifications {
  readonly #emitter = createEmitter<Record<string, LocalEventNotice>>({ errorHandling: 'silent', maxListeners: 0 })

  on(type: string, receive: (notice: LocalEventNotice) => void | Promise<void>): () => void {
    return this.#emitter.on(eventTypeSchema.parse(type), receive)
  }

  publish({ id, type, tenantId }: LocalEventNotice): void {
    this.#emitter.emit(type, Object.freeze({ id, type, tenantId }))
  }
}
