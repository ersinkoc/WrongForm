import { expect, test, vi } from 'vitest'
import { readServerEvents } from './sse.js'
import type { ServerEvent } from './sse.js'

function response(chunks: readonly Uint8Array[], cancel = vi.fn()) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { for (const chunk of chunks) controller.enqueue(chunk) },
    cancel,
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
}

test('reads mixed line endings, split UTF-8, comments and multiline data', async () => {
  const text = '\uFEFF: heartbeat\r\nevent: update\rdata: Tü\r\ndata: değer\r\n\r\ndata:\n\ndata: unfinished'
  const bytes = new TextEncoder().encode(text)
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const events: ServerEvent[] = []
  for await (const event of readServerEvents(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))) {
    events.push(event)
  }
  expect(events).toEqual([{ type: 'update', data: 'Tü\ndeğer' }, { type: 'message', data: '' }])
})

test('cancels the source when the consumer has enough events', async () => {
  const cancel = vi.fn()
  const source = response([new TextEncoder().encode('data: first\n\n')], cancel)
  for await (const event of readServerEvents(source)) {
    expect(event).toEqual({ type: 'message', data: 'first' })
    break
  }
  expect(cancel).toHaveBeenCalledOnce()
  expect(source.body?.locked).toBe(false)
})
