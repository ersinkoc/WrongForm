import { emptySchema } from '@wrongform/kernel'
import type { AiGenerationBase, Op } from '@wrongform/builder-core'

const sentenceEnd = /[.!?](?=\s|$)|\r?\n/u
const englishTitle = /^(?:build|create)\s+([^"'«»“”].*)$/iu
const turkishTitle = /^([^"'«»“”].*?)(\s+(?:sayfası|formu))?\s+oluştur$/iu

export function createAiGenerationDraft(locale: string, mode: AiGenerationBase['mode'], pageId?: AiGenerationBase['pageId']) {
  const blank = emptySchema(locale)
  return { ...blank, settings: { ...blank.settings, mode },
    pages: pageId === undefined ? blank.pages : [{ id: pageId, children: [] }] }
}

export function normalizeGeneratedPageHeading(op: Op, pageId: AiGenerationBase['pageId'], instruction: string): Op {
  if (op.kind !== 'page.set' || op.pageId !== pageId || op.path.length !== 1 || op.path[0] !== 'title'
    || typeof op.value !== 'string') return op
  const first = instruction.trimStart().split(sentenceEnd, 1)[0]?.trim()
  if (!first) return op
  const proposed = op.value.trim().toLowerCase()
  const mirrorsInstruction = first.toLowerCase() === proposed
  const english = mirrorsInstruction ? englishTitle.exec(first)?.[1] : undefined
  if (english) return { ...op, value: english }
  const [, title, noun] = turkishTitle.exec(first) ?? []
  if (title && (mirrorsInstruction || (title + (noun ?? '')).toLowerCase() === proposed)) return { ...op, value: title }
  return op
}
