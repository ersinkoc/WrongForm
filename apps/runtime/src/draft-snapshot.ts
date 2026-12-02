import { v } from '@oxog/vld'
import type { FormViewProps } from '@wrongform/renderer'
import type { JsonValue, RespondentDraft } from '@wrongform/sdk'

const draftValues = v.record(v.json<JsonValue>())

export function captureDraft(engine: FormViewProps['engine']): RespondentDraft {
  return { pageId: engine.getNavigation().current ?? null, values: draftValues.parse(engine.getState().values) }
}
