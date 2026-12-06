import { levenshtein } from '@oxog/strkit'
import { PDFCheckBox, PDFDropdown, PDFName, PDFOptionList, PDFRadioGroup, PDFTextField } from 'pdf-lib'
import type { PDFDocument } from 'pdf-lib'

export interface OverlayAcroField {
  readonly name: string
  readonly kind: 'text' | 'checkbox' | 'choice' | 'unsupported'
  readonly readOnly: boolean
  readonly options?: readonly string[]
}

export interface OverlayBindingCandidate {
  readonly key: string
  readonly label?: string
}

const overlayFieldLimit = 500

export function listOverlayFields(document: PDFDocument): OverlayAcroField[] {
  const acro = document.catalog.getAcroForm()
  if (!acro || acro.dict.has(PDFName.of('XFA'))) return []
  const seen = new Set<string>()
  return document.getForm().getFields().slice(0, overlayFieldLimit).flatMap((field): OverlayAcroField[] => {
    const name = field.getName()
    if (!name || name.length > 512 || name.includes('\0') || seen.has(name)) return []
    seen.add(name)
    const base = { name, readOnly: field.isReadOnly() }
    if (field instanceof PDFTextField) return [{ ...base, kind: 'text' }]
    if (field instanceof PDFCheckBox) return [{ ...base, kind: 'checkbox' }]
    if (field instanceof PDFDropdown || field instanceof PDFOptionList || field instanceof PDFRadioGroup) {
      return [{ ...base, kind: 'choice', options: field.getOptions().slice(0, 100).filter(option => option.length <= 512) }]
    }
    return [{ ...base, kind: 'unsupported' }]
  })
}

function normalizedName(name: string) {
  return name.slice(0, 512).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/gu, 'i').replace(/[^\p{L}\p{N}]+/gu, '')
}

function withinDistance(target: string, value: string, maxDistance: number) {
  return value && Math.abs(target.length - value.length) <= maxDistance ? levenshtein(target, value) : Infinity
}

export function suggestOverlayField(field: OverlayAcroField, candidates: readonly OverlayBindingCandidate[]): string | undefined {
  if (field.readOnly || field.kind === 'unsupported') return
  const target = normalizedName(field.name.split('.').at(-1) ?? '')
  if (!target) return
  const entries = candidates.slice(0, overlayFieldLimit).map(candidate => ({
    candidate, key: normalizedName(candidate.key), label: normalizedName(candidate.label ?? ''),
  }))
  const keys = entries.filter(entry => entry.key === target)
  if (keys.length > 0) return keys.length === 1 ? keys[0]?.candidate.key : undefined
  const labels = entries.filter(entry => entry.label === target)
  if (labels.length > 0) return labels.length === 1 ? labels[0]?.candidate.key : undefined
  if (target.length < 4 || target.length > 48) return
  const maxDistance = Math.min(3, Math.floor(target.length / 4))
  let bestDistance = maxDistance + 1
  let best: string | undefined
  for (const { candidate, key, label } of entries) {
    const distance = Math.min(withinDistance(target, key, maxDistance), withinDistance(target, label, maxDistance))
    if (distance > maxDistance) continue
    if (distance === bestDistance) best = undefined
    else if (distance < bestDistance) { bestDistance = distance; best = candidate.key }
  }
  return best
}
