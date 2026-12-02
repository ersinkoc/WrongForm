import { expect, test } from 'vitest'
import { readBuilderAiEvents } from './events.js'

const stream = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })

async function read(body: string) {
  const events = []
  for await (const event of readBuilderAiEvents(stream(body))) events.push(event)
  return events
}

test('reads an attempt and completed message from the AI event stream', async () => {
  await expect(read([
    'event: attempt\ndata: {"type":"attempt","number":1}\n\n',
    'event: text\ndata: {"type":"text","delta":"Contact details"}\n\n',
    'event: done\ndata: {"type":"done"}\n\n',
  ].join(''))).resolves.toEqual([
    { type: 'attempt', number: 1 }, { type: 'text', delta: 'Contact details' }, { type: 'done' },
  ])
})

test('requires a valid terminal event and matching labels', async () => {
  await expect(read('event: attempt\ndata: {"type":"attempt","number":1}\n\n')).rejects.toThrow('Incomplete')
  await expect(read('event: text\ndata: {"type":"done"}\n\n')).rejects.toThrow('Invalid')
  await expect(read('event: error\ndata: {"type":"error","code":"quota.ai_tokens"}\n\n'))
    .resolves.toEqual([{ type: 'error', code: 'quota.ai_tokens' }])
})
