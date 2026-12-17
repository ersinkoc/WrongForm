import { v } from '@oxog/vld'

const text = v.string().min(1)
const wfxReference = v.object({
  grammar: text,
  operators: v.array(v.object({ precedence: v.number().int().positive(), tokens: v.array(text).min(1) })).min(1),
  context: v.array(v.tuple([text, text])).min(1),
  types: v.array(v.tuple([text, text, v.string()])).min(1),
  limits: v.array(v.tuple([text, text, text])).min(1),
  functions: v.array(v.object({ name: v.string().regex(/^[A-Za-z][A-Za-z0-9]*$/u), signature: text, description: v.string() })).min(1),
})

export type WfxReferenceData = v.infer<typeof wfxReference>
export type WfxFunction = WfxReferenceData['functions'][number]

export function parseWfxReference(input: unknown): WfxReferenceData { return wfxReference.parse(input) }

export function filterWfxFunctions(functions: readonly WfxFunction[], search: string) {
  const query = search.trim().toLowerCase()
  if (!query) return functions
  const exact = functions.find(({ name }) => name.toLowerCase() === query)
  if (exact) return [exact]
  const terms = query.split(/\s+/u)
  return functions.filter(({ name, signature, description }) => {
    const text = `${name} ${signature} ${description}`.toLowerCase()
    return terms.every(term => text.includes(term))
  })
}
