import { locationSchema } from './types/location.js'
import type { LocationValue } from './types/location.js'

export interface CoordinateText {
  readonly latitude: string
  readonly longitude: string
}

const separator = '; '
const pair = /^(-?\d+(?:\.\d+)?)(?:,\s+|\s*;\s*|\s+)(-?\d+(?:\.\d+)?)$|^(-?\d+\.\d+),(-?\d+\.\d+)$/u

function clean(text: string): string {
  return text.trim().replaceAll('−', '-').replaceAll('°', '')
}

/** Splits a copied pair such as "41.0082, 28.9784". A single comma without spaces and dots is a decimal sign. */
export function splitPair(text: string): CoordinateText | undefined {
  const match = pair.exec(clean(text))
  const latitude = match?.[1] ?? match?.[3]
  const longitude = match?.[2] ?? match?.[4]
  return latitude !== undefined && longitude !== undefined ? { latitude, longitude } : undefined
}

export function coordinateText(value: LocationValue | null): CoordinateText {
  if (value === null) return { latitude: '', longitude: '' }
  if (typeof value === 'object') return { latitude: String(value.latitude), longitude: String(value.longitude) }
  const [latitude = '', longitude = ''] = value.split(separator)
  return { latitude, longitude }
}

function coordinate(text: string): number {
  const number = clean(text).replace(',', '.')
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(number) ? Number(number) : Number.NaN
}

export function readCoordinates({ latitude, longitude }: CoordinateText): LocationValue | null {
  if (!latitude.trim() && !longitude.trim()) return null
  const point = locationSchema.safeParse({ latitude: coordinate(latitude), longitude: coordinate(longitude) })
  return point.success ? point.data : latitude + separator + longitude
}
