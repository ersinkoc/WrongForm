import { createEmitter } from '@oxog/emitter'
import { expect, test } from 'vitest'

type Events = {
  'submission.created': { id: string }
  'submission.updated': { id: string }
  'form.published': { id: string }
}

test('namespace wildcards in 1.1.0 match colon-delimited names only', () => {
  const emitter = createEmitter<Events & { 'submission:created': { id: string } }>()
  const matching: string[] = []
  const all: string[] = []
  const unsubscribe = emitter.on('submission:*', name => matching.push(name))
  emitter.on('*', name => all.push(name))
  emitter.emit('submission.created', { id: 'first' })
  emitter.emit('submission:created', { id: 'first' })
  emitter.emit('form.published', { id: 'form' })
  unsubscribe()
  emitter.emit('submission:created', { id: 'second' })
  expect(matching).toEqual(['submission:created'])
  expect(all).toEqual(['submission.created', 'submission:created', 'form.published', 'submission:created'])
})

test('emitAsync awaits earlier listeners and preserves result order', async () => {
  const emitter = createEmitter<Events>()
  const seen: string[] = []
  emitter.on('submission.created', async ({ id }) => {
    await Promise.resolve()
    seen.push(id)
    return 'stored'
  })
  emitter.on('submission.created', () => seen.join(','))
  expect(await emitter.emitAsync('submission.created', { id: 'sample' })).toEqual(['stored', 'sample'])
})
