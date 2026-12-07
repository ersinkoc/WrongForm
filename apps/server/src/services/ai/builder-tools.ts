import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChatRequest, AiToolCall, WrongformKernel } from '@wrongform/kernel'
import { withAiCancellation } from './cancellation.js'

type ToolRegistry = WrongformKernel['registries']['aiTools']
type RegisteredTool = ReturnType<ToolRegistry['list']>[number]
type ToolContext = Omit<Parameters<RegisteredTool['run']>[1], 'signal'>

const jsonObject = v.record(v.string(), v.json<AiToolCall['input']>())
const jsonResult = v.json()
const maximumToolBytes = 16_384

export async function builderToolCatalog(tools: ToolRegistry, tenantId: string, enabled: ReadonlySet<string>) {
  const registered = (await tools.forTenant(tenantId))
    .filter(tool => enabled.has(tool.pluginId) && tool.features.includes('builder.chat'))
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'en'))
  const catalog = new Map<string, { tool: RegisteredTool; definition: NonNullable<AiChatRequest['tools']>[number] }>()
  for (const tool of registered) {
    try {
      const inputSchema = jsonObject.parse(tool.inputSchema.toJSONSchema())
      delete inputSchema.$schema
      if (inputSchema.type !== 'object' || Buffer.byteLength(JSON.stringify(inputSchema)) > maximumToolBytes) continue
      const name = 'wf_' + createHash('sha256').update(tool.fullName).digest('hex').slice(0, 40)
      catalog.set(name, { tool, definition: { name, description: tool.description, inputSchema } })
      if (catalog.size === 16) break
    } catch { continue }
  }
  return catalog
}

export function prepareBuilderTool(tool: RegisteredTool, raw: unknown) {
  const input = jsonObject.safeParse(raw)
  if (!input.success || Buffer.byteLength(JSON.stringify(input.data)) > maximumToolBytes) return
  const parsed = tool.inputSchema.safeParse(input.data)
  if (parsed.success) return { modelInput: input.data, toolInput: parsed.data }
}

export async function runBuilderTool(tools: ToolRegistry, tool: RegisteredTool, input: unknown, context: ToolContext, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(10_000)
  const execution = signal ? AbortSignal.any([signal, deadline]) : deadline
  try {
    return await withAiCancellation(execution, async () => {
      const available = await tools.forTenant(context.tenantId)
      execution.throwIfAborted()
      if (!available.includes(tool)) throw new Error('Tool is no longer available')
      const result = jsonResult.parse(await tool.run(input, { ...context, signal: execution }))
      const content = JSON.stringify(result)
      if (Buffer.byteLength(content) > maximumToolBytes) throw new Error('Tool result exceeded the limit')
      return content
    })
  } catch {
    signal?.throwIfAborted()
    throw new WfError('ai.tool_failed', 'The AI tool could not complete the request')
  }
}
