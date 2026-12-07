import { expect, test } from 'vitest'
import { aiFeatureTargetsSchema } from './ai-settings.js'

const target = { provider: 'fixture-ai/chat', model: 'image-model' }

test('accepts sparse feature targets and rejects unknown feature keys', () => {
  expect(aiFeatureTargetsSchema.parse({})).toEqual({})
  expect(aiFeatureTargetsSchema.parse({ digitize: target })).toEqual({ digitize: target })
  expect(aiFeatureTargetsSchema.safeParse({ unrelated: target }).success).toBe(false)
  expect(aiFeatureTargetsSchema.safeParse({ digitize: { ...target, provider: 'not-a-contribution' } }).success).toBe(false)
})
