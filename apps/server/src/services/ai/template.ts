import { toRetryMessage, v } from '@oxog/vld'
import { describeForm } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiChunk, WrongformKernel } from '@wrongform/kernel'
import type { AiGatewayScope } from './gateway.js'
import { loadPrompt } from './versioned-prompt.js'

type Gateway = { chat(scope: AiGatewayScope, input: AiChatRequest): AsyncIterable<AiChunk> }
type Designer = NonNullable<ReturnType<WrongformKernel['registries']['pdfLayouts']['get']>>
interface PdfTemplateInput {
  readonly schema: FormSchema
  readonly title: string
  readonly locale: string
  readonly instruction: string
  readonly layout: Pick<Designer, 'definitionSchema' | 'prepareGeneration' | 'plan'>
  readonly signal?: AbortSignal
}

const jsonObject = v.record(v.string(), v.json())
const meaningfulBody = v.object({ body: v.array(v.unknown()).min(1) })
const maxContextBytes = 65_536
const maxOutputBytes = 65_536

async function readTemplate(stream: AsyncIterable<AiChunk>, layout: PdfTemplateInput['layout'],
  generation: ReturnType<NonNullable<Designer['prepareGeneration']>> | undefined) {
  const fragments: string[] = []
  let bytes = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text') {
      bytes += Buffer.byteLength(chunk.delta)
      if (bytes > maxOutputBytes) return { error: 'Keep the template JSON under 64 KiB.' } as const
      fragments.push(chunk.delta)
    } else if (chunk.type === 'toolCall') {
      return { error: 'Return the template JSON without tools.' } as const
    } else if (chunk.type === 'done') {
      let value: unknown
      try { value = JSON.parse(fragments.join('')) } catch {
        return { error: 'Return one valid template JSON object.' } as const
      }
      const generated = generation?.schema.safeParse(value)
      if (generated && !generated.success) return { error: toRetryMessage(generated).slice(0, 800) } as const
      const result = layout.definitionSchema.safeParse(generation ? generation.toDefinition(generated?.data) : value)
      if (!result.success) return { error: toRetryMessage(result).slice(0, 800) } as const
      if (!meaningfulBody.safeParse(result.data).success) return { error: 'Include at least one block in the body.' } as const
      if (layout.plan(result.data).publishedFileIds.length) return { error: 'Do not introduce a file reference. Use the tenant logo or an image field.' } as const
      return { definition: jsonObject.parse(result.data) } as const
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not finish its template response')
}

export async function proposePdfTemplate(gateway: Gateway, scope: AiGatewayScope, input: PdfTemplateInput) {
  const { schema, title, locale, instruction, layout, signal } = input
  signal?.throwIfAborted()
  const context = JSON.stringify({ locale, print: schema.print, form: describeForm(schema, locale, { title }), instruction })
  if (Buffer.byteLength(context) > maxContextBytes) throw new WfError('validation.ai_request', 'The form context is too large for a template proposal')

  const generation = layout.prepareGeneration?.({ locale, schema, title })
  const version = generation ? 5 : 1
  const prompt = await loadPrompt(new URL(`./prompts/template.generate/${version}.md`, import.meta.url), 'template.generate', version)
  const attemptScope = { ...scope, prompt: { id: prompt.id, version: prompt.version } }
  const hint = generation?.schema ?? layout.definitionSchema
  const responseFormat = { type: 'json_schema' as const, schema: jsonObject.parse(hint.toJSONSchema({ unrepresentable: 'any' })) }
  const messages: AiChatRequest['messages'] = [{ role: 'system', content: prompt.text }, { role: 'user', content: context }]
  let feedback: string | undefined
  for (let attempt = 0; attempt < 3; attempt++) {
    signal?.throwIfAborted()
    const result = await readTemplate(gateway.chat(attemptScope, {
      feature: 'template.generate', stream: false, responseFormat, maxOutputTokens: generation ? 900 : 4_096,
      messages: feedback ? [...messages, { role: 'user', content: 'Correct the previous template. ' + feedback }] : messages,
      ...(signal && { signal }),
    }), layout, generation)
    signal?.throwIfAborted()
    if ('definition' in result) return result.definition
    feedback = result.error
  }
  throw new WfError('ai.proposal_invalid', 'The AI provider could not produce a valid PDF template')
}
