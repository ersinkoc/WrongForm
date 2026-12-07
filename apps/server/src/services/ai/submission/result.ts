import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { AiChunk } from '@wrongform/kernel'

const outputLimit = 16_384
export const analysisJsonSchema = v.record(v.string(), v.json())

export function invalidAnalysisResult() {
  return new WfError('ai.proposal_invalid', 'The AI provider returned an invalid response analysis result')
}

export async function readAnalysisResult(stream: AsyncIterable<AiChunk>): Promise<unknown> {
  const fragments: string[] = []
  let bytes = 0
  for await (const chunk of stream) {
    if (chunk.type === 'text') {
      bytes += Buffer.byteLength(chunk.delta)
      if (bytes > outputLimit) throw invalidAnalysisResult()
      fragments.push(chunk.delta)
    } else if (chunk.type === 'toolCall') {
      throw invalidAnalysisResult()
    } else if (chunk.type === 'done') {
      try { return JSON.parse(fragments.join('')) } catch { throw invalidAnalysisResult() }
    }
  }
  throw new WfError('ai.provider_failed', 'The AI provider did not finish its response analysis')
}
