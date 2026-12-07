import { v } from '@oxog/vld'
import { digitizeFieldHint, nodeTypeSchema } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { enabledFields } from '../../builder-catalog/contributions.js'
import type { ExtractedItem, mergePageExtractions } from './page-extraction.js'

type Extraction = ReturnType<typeof mergePageExtractions>
type FieldKind = ExtractedItem['inferredType']
type FieldType = v.infer<typeof nodeTypeSchema>
type ReviewIssue = 'unavailable-type' | 'ambiguous-type' | 'missing-options' | 'missing-table-columns'
const metadata = v.object({ ai: v.object({ digitize: digitizeFieldHint }) })
const choices = new Set<FieldKind>(['select', 'radio', 'checkboxes'])

interface Candidate {
  readonly type: FieldType
  readonly version: number
  readonly country?: string
  readonly sensitive: boolean
}

function fieldCandidates(registries: WrongformKernel['registries'], enabled: ReadonlySet<string>) {
  const hints = new Map<FieldKind, Map<FieldType, Candidate>>()
  for (const { entry, kind, version, propsSchema } of enabledFields(registries, enabled)) {
    const hint = metadata.safeParse(entry).data?.ai.digitize
    const type = nodeTypeSchema.safeParse(entry.fullName).data
    if (!hint || !type) continue
    if (hint.type === 'table') {
      const defaults = v.object({ defaultProps: v.record(v.string(), v.json()) }).safeParse(entry).data?.defaultProps
      if (kind !== 'repeat' || !defaults || !propsSchema.safeParse({ ...defaults, display: 'table' }).success) continue
    } else if (kind !== 'field') continue

    const matches = hints.get(hint.type) ?? new Map<FieldType, Candidate>()
    if ((matches.get(type)?.version ?? 0) >= version) continue
    matches.set(type, { type, version, ...(hint.country && { country: hint.country }),
      sensitive: hint.type === 'id-number' || ('pii' in entry && entry.pii === true) })
    hints.set(hint.type, matches)
  }
  return hints
}

function region(locale: string) {
  try { return new Intl.Locale(locale).region } catch { return undefined }
}

function preferred(candidates: readonly Candidate[], country: string | undefined) {
  if (candidates.length === 1) return candidates[0]
  if (country) {
    const regional = candidates.filter(candidate => candidate.country === country)
    if (regional.length) return regional.length === 1 ? regional[0] : undefined
  }
  const generic = candidates.filter(candidate => candidate.country === undefined)
  return generic.length === 1 ? generic[0] : undefined
}

function extractIssue(item: ExtractedItem, available: readonly Candidate[], selected: Candidate | undefined): ReviewIssue | undefined {
  if (item.inferredType === 'table' && !item.tableColumns?.length) return 'missing-table-columns'
  if (choices.has(item.inferredType) && !item.options?.length) return 'missing-options'
  if (!selected) return available.length ? 'ambiguous-type' : 'unavailable-type'
}

export function prepareDigitizeForm(extraction: Extraction, registries: WrongformKernel['registries'],
  enabled: ReadonlySet<string>, tenantLocale: string) {
  const hints = fieldCandidates(registries, enabled)
  const country = region(tenantLocale)
  const labels = (kind: FieldKind) => Array.from(hints.get(kind)?.values() ?? [])
  const text = preferred(labels('text'), country)
  return { ...extraction, sections: extraction.sections.map((section, sectionIndex) => ({
    ...section, items: section.items.map((item, index) => {
      const candidates = labels(item.inferredType)
      const matched = preferred(candidates, country)
      const issue = extractIssue(item, candidates, matched)
      const field = issue ? (item.inferredType === 'table' ? undefined : text) : matched
      return { ...item, sourceId: `${sectionIndex + 1}:${index + 1}`,
        ...(field && { target: { type: field.type, version: field.version } }),
        ...(field && item.inferredType === 'table' && { repeatDisplay: 'table' as const }),
        ...(issue && { issue }), sensitive: item.inferredType === 'id-number' || field?.sensitive === true,
      }
    }),
  })) }
}
