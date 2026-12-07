import { v } from '@oxog/vld'
import { digitizeCases } from '@wrongform/ai-evals/digitize-cases'
import { digitizeFieldType } from '@wrongform/kernel'
import { referenceEvalCheckpoint } from './reference-eval-checkpoint.js'

const pages = v.array(v.object({ sections: v.array(v.object({ items: v.array(v.object({
  label: v.string().min(1), inferredType: digitizeFieldType, bbox: v.unknown().exactOptional(),
})) })) }))
const result = v.strictObject({ elapsedMs: v.number().int().nonnegative(), pages })

const inputs = [
  new URL('../../../tooling/ai-evals/datasets/digitize/source.ts', import.meta.url),
  new URL('../../../apps/server/src/services/ai/prompts/digitize/2.md', import.meta.url),
]

export function digitizeCheckpoint(output: string, model: { readonly model: string; readonly digest: string }, resume: boolean) {
  return referenceEvalCheckpoint({ output, label: 'digitization', model, resume, cases: digitizeCases, inputs }, raw => result.parse(raw))
}
