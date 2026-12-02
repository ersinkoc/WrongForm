import { builderAiEventSchema } from '@wrongform/builder-core'
import type { BuilderAiEvent } from '@wrongform/builder-core'
import { readServerEvents } from '@wrongform/plugin-sdk'

export async function* readBuilderAiEvents(response: Response): AsyncIterable<BuilderAiEvent> {
  for await (const event of readServerEvents(response)) {
    const data: unknown = JSON.parse(event.data)
    const parsed = builderAiEventSchema.safeParse(data)
    if (!parsed.success || event.type !== parsed.data.type) throw new Error('Invalid builder AI event')
    yield parsed.data
    if (parsed.data.type === 'done' || parsed.data.type === 'error') return
  }
  throw new Error('Incomplete builder AI stream')
}
