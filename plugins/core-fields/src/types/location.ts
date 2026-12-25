import { v } from '@oxog/vld'
import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldTypeDef } from '@wrongform/plugin-sdk/client'

const propsSchema = v.strictObject({
  precision: v.enum(['exact', 'approximate']).default('exact'),
  showMap: v.boolean().default(true),
  currentLocation: v.boolean().default(true),
})
export type LocationProps = v.infer<typeof propsSchema>

const coordinate = (limit: number) => v.number().min(-limit).max(limit).refine(Number.isFinite, 'Expected a finite coordinate.')
export const locationSchema = v.strictObject({
  latitude: coordinate(90), longitude: coordinate(180),
  accuracy: v.number().min(0).max(40_000_000).refine(Number.isFinite, 'Expected a finite distance.').exactOptional(),
})
export type Location = v.infer<typeof locationSchema>
/** Text that is not a complete coordinate pair stays in the answer until it is corrected. */
export type LocationValue = Location | string

const cellDegrees = 0.01
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0

/** The square of about 1 km around a point. Every point of a square gives the same square, so the original point cannot be recovered. */
export function locationCell({ latitude, longitude }: Pick<Location, 'latitude' | 'longitude'>) {
  const rows = 180 / cellDegrees
  const south = Math.min(rows - 1, Math.floor((latitude + 90) / cellDegrees)) * cellDegrees - 90
  const columns = Math.max(1, Math.round(360 / cellDegrees * Math.cos((south + cellDegrees / 2) * Math.PI / 180)))
  const width = 360 / columns
  const west = Math.floor((longitude + 180) / width) % columns * width - 180
  return { south, west, north: south + cellDegrees, east: west + width,
    center: { latitude: round(south + cellDegrees / 2), longitude: round(west + width / 2) } }
}

export function savedLocation(point: Location, precision: LocationProps['precision']): Location {
  if (precision === 'approximate') return locationCell(point).center
  return { latitude: round(point.latitude), longitude: round(point.longitude),
    ...(point.accuracy !== undefined && { accuracy: Math.round(point.accuracy) }) }
}

export function formatLocation({ latitude, longitude }: Location): string {
  return `${latitude}, ${longitude}`
}

export const locationField: Extract<FieldTypeDef<LocationProps, LocationValue>, { kind: 'field' }> = {
  name: 'location', version: 1, kind: 'field', category: 'locale', icon: 'text', pii: true,
  label: { en: 'Location', tr: 'Konum' }, propsSchema, defaultProps: { precision: 'exact', showMap: true, currentLocation: true },
  exprType: { kind: 'record', fields: { latitude: 'number', longitude: 'number', accuracy: 'number' } },
  valueSchema: () => locationSchema.meta({ examples: [{ latitude: 41.0082, longitude: 28.9784 }] }),
  normalize(raw, { precision }) {
    const point = locationSchema.safeParse(raw).data
    // An invalid answer must reach the value schema instead of looking empty.
    return point ? savedLocation(point, precision) : (raw ?? null) as LocationValue | null
  },
  usesMap: ({ showMap }) => showMap,
  fieldPrint: value => typeof value === 'object' ? formatLocation(value) : undefined,
  export: {
    columns: node => ([['latitude', 'latitude', 'enlem'], ['longitude', 'longitude', 'boylam'], ['accuracy', 'accuracy (m)', 'doğruluk (m)']] as const)
      .map(([suffix, en, tr]) => ({ suffix, label: {
        en: `${resolveText(node.label ?? {}, 'en', 'tr') || node.key} · ${en}`, tr: `${resolveText(node.label ?? {}, 'tr', 'en') || node.key} · ${tr}`,
      } })),
    cells: value => typeof value === 'object' ? [value.latitude, value.longitude, value.accuracy ?? null] : [null, null, null],
  },
  ai: { description: 'A geographic point with latitude and longitude, picked on a map, read from the device or typed.',
    propsHint: 'Use approximate precision when an area of about 1 km is enough. Use address for a postal address.' },
}
