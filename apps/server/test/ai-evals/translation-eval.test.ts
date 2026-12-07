import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { v } from '@oxog/vld'
import { translationTextIssues } from '@wrongform/builder-core/ai'
import type { TranslationSource } from '@wrongform/builder-core/ai'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { translateBuilderTexts } from '../../src/services/ai/translate.js'
import { translationFixtures, translationLocales } from './translation-fixtures.js'

const inputSchema = v.object({
  rows: v.array(v.object({ id: v.number(), source: v.string() })).max(100),
  targetLocale: v.enum(translationLocales),
})

test.runIf(process.env.WRONGFORM_AI_EVAL_RECORDED_TRANSLATION === '1')('evaluates 300 source texts in three target languages', async () => {
  const sources: TranslationSource[] = translationFixtures.map(({ id, source }) => ({ id, path: ['fixture', id], source, translations: {} }))
  expect(new Set(sources.map(({ source }) => source)).size).toBe(300)
  const fixtures = new Map(translationFixtures.map(fixture => [fixture.source, fixture]))
  const entries = new Map(sources.map(entry => [entry.id, entry]))
  const stopped = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Recorded translation must stay local'))
  try {
    let calls = 0
    const gateway = {
      async *chat(_scope: object, request: AiChatRequest): AsyncIterable<AiChunk> {
        expect(request.feature).toBe('builder.translate')
        expect(request.responseFormat?.type).toBe('json_schema')
        const input = inputSchema.parse(JSON.parse(String(request.messages[1]?.content)))
        const rows = input.rows.map(({ id, source }) => ({
          id, text: fixtures.get(source)?.expected[input.targetLocale] ?? expect.unreachable('Expected a recorded translation'),
        }))
        calls++
        yield { type: 'text', delta: JSON.stringify({ rows }) }
        yield { type: 'done' }
      },
    }

    const outcomes = []
    for (const targetLocale of translationLocales) {
      const result = await translateBuilderTexts(gateway, { tenantId: 'fixture', requestId: 'translation-eval' },
        { entries: sources, sourceLocale: 'en', targetLocale })
      for (const { id, text } of result) {
        const { source } = entries.get(id) ?? expect.unreachable('Expected the source text')
        const issues = translationTextIssues(source, text)
        const ratio = [...text].length / [...source].length
        outcomes.push({ id, locale: targetLocale, interpolationPreserved: !issues.includes('translation.interpolations_changed'),
          linksPreserved: !issues.includes('translation.link_targets_changed'), lengthWarning: ratio < 0.5 || ratio > 1.5 })
      }
    }

    expect(outcomes).toHaveLength(900)
    expect(outcomes.every(row => row.interpolationPreserved && row.linksPreserved)).toBe(true)
    expect(stopped).not.toHaveBeenCalled()
    const path = process.env.WRONGFORM_AI_EVAL_REPORT
    if (path) {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, JSON.stringify({ feature: 'builder.translate', mode: 'recorded', sourceCount: sources.length,
        modelCalls: calls, rows: outcomes }, null, 2) + '\n')
    }
  } finally { stopped.mockRestore() }
})
