import { expect, test } from 'vitest'
import { coordinateText, readCoordinates, splitPair } from '../location-text.js'
import { locationCell, locationField, locationSchema, savedLocation } from './location.js'
import type { Location } from './location.js'

const exact = { precision: 'exact', showMap: true, currentLocation: true } as const
const approximate = { ...exact, precision: 'approximate' } as const

test('accepts only coordinates inside the world', () => {
  for (const [latitude, longitude, valid] of [[90, 180, true], [-90, -180, true], [90.000001, 0, false], [0, -180.1, false], [Number.NaN, 0, false], [0, Infinity, false]] as const) {
    expect(locationSchema.safeParse({ latitude, longitude }).success, `${latitude}, ${longitude}`).toBe(valid)
  }
  const invalid = { latitude: 100, longitude: 0 } as Location
  expect(locationField.normalize?.(invalid, exact)).toEqual(invalid)
  expect(locationField.normalize?.(null, exact)).toBeNull()
})

test('rounds an exact point and keeps its accuracy', () => {
  expect(locationField.normalize?.({ latitude: 41.00823456789, longitude: -0.0000001, accuracy: 12.7 }, exact)).toEqual({ latitude: 41.008235, longitude: 0, accuracy: 13 })
})

test('saves the same area for every point in it and never changes it again', () => {
  const points = [[0, 0], [41.0082, 28.9784], [-33.8568, 151.2153], [89.9999, 12], [-90, -180], [90, 180], [64.1466, -21.9426], [0.004, 179.9999]] as const
  for (const [latitude, longitude] of points) {
    const saved = savedLocation({ latitude, longitude, accuracy: 3 }, 'approximate')
    expect(Object.keys(saved)).toEqual(['latitude', 'longitude'])
    expect(locationSchema.safeParse(saved).success).toBe(true)
    expect(locationField.normalize?.(saved, approximate)).toEqual(saved)
    const { south, north, west, east } = locationCell({ latitude, longitude })
    for (const [up, across] of [[0.1, 0.1], [0.9, 0.9], [0.1, 0.9]] as const) {
      expect(savedLocation({ latitude: south + (north - south) * up, longitude: west + (east - west) * across }, 'approximate')).toEqual(saved)
    }
    const width = (east - west) * 111_320 * Math.cos(saved.latitude * Math.PI / 180)
    if (Math.abs(latitude) < 85) expect(width).toBeGreaterThan(1_000)
    if (Math.abs(latitude) < 85) expect(width).toBeLessThan(1_250)
  }
})

test('exports separate columns and prints the coordinates', () => {
  const value = { latitude: 41.0082, longitude: 28.9784 }
  const node: Parameters<NonNullable<typeof locationField.export>['columns']>[0] = { id: 'nd_01', kind: 'field', type: 'core-fields/location', typeVersion: 1, props: {}, layout: { span: 12 }, key: 'site', label: { en: 'Site', tr: 'Alan' } }
  expect(locationField.export?.columns(node, exact).map(column => column.label.tr)).toEqual(['Alan · enlem', 'Alan · boylam', 'Alan · doğruluk (m)'])
  expect(locationField.export?.cells(value, exact, 'en')).toEqual([41.0082, 28.9784, null])
  expect(locationField.fieldPrint?.(value, exact, { locale: 'tr', defaultLocale: 'en', showEmpty: false })).toBe('41.0082, 28.9784')
})

test('reads typed and pasted coordinates and keeps unfinished text invalid', () => {
  expect(readCoordinates({ latitude: '41,0082', longitude: ' −28.9784° ' })).toEqual({ latitude: 41.0082, longitude: -28.9784 })
  expect(readCoordinates({ latitude: '', longitude: ' ' })).toBeNull()
  for (const text of [{ latitude: '41', longitude: '' }, { latitude: '91', longitude: '0' }, { latitude: 'north', longitude: '1e1' }]) {
    const kept = readCoordinates(text)
    expect(coordinateText(kept)).toEqual(text)
    expect(locationSchema.safeParse(kept).success).toBe(false)
  }
  for (const pasted of ['41.0082, 28.9784', '41.0082,28.9784', '41.0082 28.9784', '41.0082; 28.9784']) expect(splitPair(pasted)).toEqual({ latitude: '41.0082', longitude: '28.9784' })
  for (const single of ['41,0082', '41.0082', '41,', '-']) expect(splitPair(single)).toBeUndefined()
})
