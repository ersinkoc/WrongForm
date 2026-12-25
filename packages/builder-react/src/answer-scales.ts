import type { Text } from '@wrongform/builder-core'

interface ScaleItem {
  readonly value: string
  readonly label: Text
}

function points(count: number): readonly ScaleItem[] {
  return Array.from({ length: count }, (_, index) => {
    const text = String(index + 1)
    return { value: text, label: { en: text, tr: text, de: text, et: text } }
  })
}

/** Ready-made answer scales. Their labels cover the languages of the bundled locale packages. */
export const answerScales = {
  fivePoints: points(5),
  tenPoints: points(10),
  yesNo: [
    { value: 'yes', label: { en: 'Yes', tr: 'Evet', de: 'Ja', et: 'Jah' } },
    { value: 'no', label: { en: 'No', tr: 'Hayır', de: 'Nein', et: 'Ei' } },
    { value: 'uncertain', label: { en: 'Uncertain', tr: 'Kararsızım', de: 'Unsicher', et: 'Ei oska öelda' } },
  ],
  change: [
    { value: 'increased', label: { en: 'Increased', tr: 'Arttı', de: 'Gestiegen', et: 'Suurenes' } },
    { value: 'same', label: { en: 'Stayed the same', tr: 'Aynı kaldı', de: 'Gleich geblieben', et: 'Jäi samaks' } },
    { value: 'decreased', label: { en: 'Decreased', tr: 'Azaldı', de: 'Gesunken', et: 'Vähenes' } },
  ],
} as const satisfies Readonly<Record<string, readonly ScaleItem[]>>
