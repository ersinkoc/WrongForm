import type { BuilderChatMessage } from '@wrongform/builder-core'
import { expect, test } from 'vitest'
import { builderThreadContext } from './builder-threads.js'

const pair = (question: string, reply: string): BuilderChatMessage[] => [
  { role: 'user', content: question }, { role: 'assistant', content: reply },
]
const history = (messages: BuilderChatMessage[]) => ({ id: 'fixture', revision: '1', messages })

test('keeps short conversations as individual messages', () => {
  const messages = pair('Her formun onayı gerekli mi?', 'Ekip talebi onay gerektirir.')
  expect(builderThreadContext(undefined, 'New question')).toEqual([])
  expect(builderThreadContext(history(messages), 'How is it approved?')).toEqual(messages)
})

test('selects older relevant excerpts chronologically and keeps the recent six turns intact', () => {
  const previous = [
    ...pair('Satın alma talebi', 'Bir harcama kodu ekleyin. ' + 'Örnek '.repeat(100)),
    ...Array.from({ length: 6 }, (_, index) => pair('Earlier topic ' + index, 'Earlier reply ' + index)).flat(),
  ]
  const recent = Array.from({ length: 6 }, (_, index) => pair('Recent topic ' + index, 'Recent reply ' + index)).flat()
  const messages = [...previous, ...recent]
  const [recap, ...context] = builderThreadContext(history(messages), 'Satın alma için ne yazmıştık?')
  expect(context).toEqual(recent)
  expect(recap?.role).toBe('user')
  const content = recap?.content ?? ''
  expect(content).toContain('Bir harcama kodu ekleyin.')
  expect(content).not.toContain('Earlier topic 0')
  expect(content.indexOf('Satın alma talebi')).toBeLessThan(content.indexOf('Earlier topic 1'))
  expect(content.match(/"question":/gu)).toHaveLength(6)
  expect(content).toContain('…')
  expect(content).not.toContain('Örnek '.repeat(100))
  expect(messages).toEqual([...previous, ...recent])
})
