import type { FormViewProps } from '@wrongform/renderer'

export function observeContribution<Request extends object, Result>(engine: Pick<FormViewProps['engine'], 'subscribe'>, handlers: {
  readonly read: () => Request | undefined
  readonly blocking: (request: Request) => void
  readonly send: (request: Request, signal: AbortSignal) => Promise<Result>
  readonly apply: (request: Request, result: Result, signal: AbortSignal) => void
  readonly failed: (request: Request, signal: AbortSignal) => void
  readonly reset: () => void
}) {
  let signature: string | undefined
  let controller: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let failed = false

  function cancel() {
    clearTimeout(timer)
    controller?.abort()
  }

  function update() {
    const request = handlers.read()
    const next = request && JSON.stringify(request)
    if (next === signature) return
    signature = next
    cancel()
    failed = false
    if (!request) {
      handlers.reset()
      return
    }
    const operation = new AbortController()
    controller = operation
    timer = setTimeout(() => { void check(request, operation.signal) }, 300)
    handlers.blocking(request)
  }

  async function check(request: Request, signal: AbortSignal) {
    if (signal.aborted) return
    try {
      if (!navigator.onLine) throw new Error('Offline')
      const result = await handlers.send(request, signal)
      if (!signal.aborted) handlers.apply(request, result, signal)
    } catch {
      if (signal.aborted) return
      failed = true
      handlers.failed(request, signal)
    }
  }

  function reconnect() {
    if (!failed) return
    signature = undefined
    update()
  }

  const unsubscribe = engine.subscribe(update)
  window.addEventListener('online', reconnect)
  update()
  return () => {
    unsubscribe()
    cancel()
    window.removeEventListener('online', reconnect)
  }
}
