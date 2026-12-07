import type { DigitizeField, DigitizeFieldType } from './datasets/digitize/cases.ts'

export interface DetectedField {
  readonly label: string
  readonly inferredType: DigitizeFieldType
  readonly bbox?: unknown
}

function normalized(label: string, language: string) {
  return label.normalize('NFKC').toLocaleLowerCase(language).replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim()
}

export function scoreDigitizeFields(expected: readonly DigitizeField[], detected: readonly DetectedField[], language: string) {
  const remaining = expected.map(([label, type]) => ({ label: normalized(label, language), type }))
  let matched = 0
  let correctTypes = 0
  let boxedMatches = 0
  for (const field of detected) {
    const index = remaining.findIndex(item => item.label === normalized(field.label, language))
    if (index < 0) continue
    const [item] = remaining.splice(index, 1)
    matched++
    if (item?.type === field.inferredType) correctTypes++
    if (field.bbox) boxedMatches++
  }
  return { expected: expected.length, detected: detected.length, matched, correctTypes, boxedMatches }
}

export function digitizeAccuracy({ expected, detected, matched, correctTypes }: ReturnType<typeof scoreDigitizeFields>) {
  return {
    fieldF1: expected + detected ? (2 * matched) / (expected + detected) : 1,
    typeAccuracy: matched ? correctTypes / matched : 0,
  }
}
