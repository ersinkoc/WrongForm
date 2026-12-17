import { v } from '@oxog/vld'

const sdkEntry = v.object({
  id: v.string().regex(/^[A-Za-z_$][\w$-]*$/u), name: v.string().min(1), declaredName: v.string().min(1),
  imports: v.array(v.string().min(1)).min(1), kind: v.enum(['interface', 'type', 'class', 'function', 'enum', 'namespace', 'variable']),
  description: v.string(), deprecated: v.boolean(), declaration: v.string().min(1),
})
const sdkReference = v.object({ name: v.string().min(1), version: v.string().min(1), entries: v.array(sdkEntry).min(1) })
export type SdkReferenceData = v.infer<typeof sdkReference>
export type SdkReferenceEntry = v.infer<typeof sdkEntry>

export function parseSdkReference(input: unknown): SdkReferenceData { return sdkReference.parse(input) }

export function filterSdkEntries(entries: readonly SdkReferenceEntry[], search: string, entryPoint: string) {
  const query = search.trim().toLowerCase()
  const terms = query ? query.split(/\s+/u) : []
  const available = entryPoint ? entries.filter(entry => entry.imports.includes(entryPoint)) : entries
  const exact = available.filter(({ name }) => name.toLowerCase() === query)
  if (exact.length) return exact
  return available.filter(({ name, declaredName, kind, description, imports }) => {
    const text = `${name} ${declaredName} ${kind} ${description} ${imports.join(' ')}`.toLowerCase()
    return terms.every(term => text.includes(term))
  })
}
