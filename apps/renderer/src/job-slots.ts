import { maxPendingJobs, RendererError } from './contracts.js'

export class JobSlots {
  #active = 0
  readonly #waiting = new Set<() => void>()

  constructor(private readonly capacity: number) {}

  async run<Result>(signal: AbortSignal, job: () => Promise<Result>): Promise<Result> {
    await this.#acquire(signal)
    try {
      signal.throwIfAborted()
      return await job()
    } finally {
      const next = this.#waiting.values().next().value
      if (next) {
        this.#waiting.delete(next)
        next()
      } else {
        this.#active--
      }
    }
  }

  #acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.#active < this.capacity) {
      this.#active++
      return Promise.resolve()
    }
    if (this.#waiting.size >= maxPendingJobs) throw new RendererError(503, 'renderer.busy')
    return new Promise((resolve, reject) => {
      const grant = () => {
        signal.removeEventListener('abort', stop)
        resolve()
      }
      const stop = () => {
        this.#waiting.delete(grant)
        reject(signal.reason)
      }
      this.#waiting.add(grant)
      signal.addEventListener('abort', stop, { once: true })
    })
  }
}
