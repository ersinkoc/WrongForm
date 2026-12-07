import { expect, test } from 'vitest'
import { getPrompt, readPrompt } from './builder-prompts.js'

test.each(['builder.generate', 'builder.edit', 'builder.chat'] as const)('loads the versioned system prompt for %s', async feature => {
  const prompt = await getPrompt(feature)
  expect(prompt).toMatchObject({ id: feature, version: feature === 'builder.chat' ? 3 : 1, modelHints: ['tools'] })
  expect(prompt.text).toContain('Apply changes through one propose_changes tool call.')
  expect(prompt.text.includes('Explain the answer in text')).toBe(feature === 'builder.chat')
  expect(prompt.text.includes('Earlier conversation excerpts are context.')).toBe(feature === 'builder.chat')
})

test('rejects mismatched, truncated and malformed prompt definitions', () => {
  const document = '---\n{"id":"builder.edit","version":2,"modelHints":["tools"]}\n---\nUse the catalog.'
  expect(() => readPrompt(document, 'builder.edit', 1)).toThrow(expect.objectContaining({ code: 'ai.prompt_unavailable' }))
  expect(() => readPrompt(document, 'builder.chat', 2)).toThrow(expect.objectContaining({ code: 'ai.prompt_unavailable' }))
  expect(() => readPrompt('---\n{bad-json}\n---\nUse the catalog.', 'builder.chat', 1))
    .toThrow(expect.objectContaining({ code: 'ai.prompt_unavailable' }))
  expect(() => readPrompt('No metadata', 'builder.chat', 1)).toThrow(expect.objectContaining({ code: 'ai.prompt_unavailable' }))
})
