import { timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { defaultConcurrency, maxBodyBytes, maxJobMs, pdfRequestSchema, RendererError } from './contracts.js'
import type { PdfRequest } from './contracts.js'
import { JobSlots } from './job-slots.js'

interface RendererOptions {
  readonly token: string
  readonly concurrency?: number
  readonly ready: () => boolean
  readonly render: (input: PdfRequest, signal: AbortSignal) => Promise<Uint8Array>
}

async function readJson(request: Request, signal: AbortSignal): Promise<unknown> {
  const reader = request.body?.getReader()
  if (!reader) throw new RendererError(422, 'validation.invalid_json')
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    for (;;) {
      const chunk = await reader.read()
      signal.throwIfAborted()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > maxBodyBytes) throw new RendererError(413, 'http.body_too_large')
      text += decoder.decode(chunk.value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } catch (error) {
    cancel()
    if (error instanceof RendererError || signal.aborted) throw error
    throw new RendererError(422, 'validation.invalid_json')
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

export function createRendererApp({ token, ready, render, concurrency = defaultConcurrency }: RendererOptions) {
  const app = new Hono()
  const slots = new JobSlots(concurrency)
  const expected = Buffer.from('Bearer ' + token)
  app.use('*', async (context, next) => {
    await next()
    context.header('cache-control', 'no-store')
  })
  app.get('/healthz', context => ready() ? context.json({ status: 'ok' }) : context.json({ status: 'unavailable' }, 503))
  app.post('/pdf', async context => {
    const supplied = Buffer.from(context.req.header('authorization') ?? '')
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return context.json({ code: 'auth.unauthenticated' }, 401, { 'WWW-Authenticate': 'Bearer' })
    }
    const mediaType = context.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
    if (mediaType !== 'application/json') return context.json({ code: 'http.unsupported_media_type' }, 415)
    if (Number(context.req.header('content-length')) > maxBodyBytes) return context.json({ code: 'http.body_too_large' }, 413)

    const deadline = AbortSignal.any([context.req.raw.signal, AbortSignal.timeout(maxJobMs)])
    let signal = deadline
    try {
      return await slots.run(deadline, async () => {
        const input = pdfRequestSchema.safeParse(await readJson(context.req.raw, deadline))
        if (!input.success) return context.json({ code: 'validation.failed' }, 422)
        signal = AbortSignal.any([deadline, AbortSignal.timeout(input.data.timeoutMs)])
        const bytes = await render(input.data, signal)
        signal.throwIfAborted()
        return new Response(Uint8Array.from(bytes), { headers: { 'content-type': 'application/pdf' } })
      })
    } catch (error) {
      if (signal.aborted) return context.json({ code: 'renderer.timed_out' }, 504)
      if (error instanceof RendererError) return context.json({ code: error.code }, error.status)
      return context.json({ code: 'renderer.unavailable' }, 503)
    }
  })
  return app
}
