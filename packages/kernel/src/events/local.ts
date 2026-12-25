import { createEmitter } from '@oxog/emitter'
import type { EventEnvelope } from '@wrongform/plugin-sdk'
import { eventTypeSchema } from './catalog.js'

export type LocalEventNotice = Pick<EventEnvelope, 'id' | 'type' | 'tenantId'>

export class LocalEventNotifications {
  readonly #emitter = createEmitter<Record<string, LocalEventNotice>>({ errorHandling: 'silent', maxListeners: 0 })

  on(type: string, receive: (notice: LocalEventNotice) => void | Promise<void>): () => void {
    const parsed = eventTypeSchema.parse(type)
    let active = true
    const off = this.#emitter.on(parsed, notice => receive(notice))
    return () => {
      if (!active) return
      active = false
      off()
    }
  }

  publish({ id, type, tenantId }: LocalEventNotice): void {
    this.#emitter.emit(type, Object.freeze({ id, type, tenantId }))
  }
}
