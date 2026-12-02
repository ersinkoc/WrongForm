import { emptySchema } from '@wrongform/kernel'
import type { AiGenerationBase } from '@wrongform/builder-core'

export function createAiGenerationDraft(locale: string, mode: AiGenerationBase['mode'], pageId?: AiGenerationBase['pageId']) {
  const blank = emptySchema(locale)
  return { ...blank, settings: { ...blank.settings, mode },
    pages: pageId === undefined ? blank.pages : [{ id: pageId, children: [] }] }
}
