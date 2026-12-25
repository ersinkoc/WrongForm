import { expect, test } from 'vitest'
import { osmProvider } from './provider.js'

const tileUrl = 'https://tiles.example.test/{z}/{x}/{y}.png'
const config = (input: object) => osmProvider.configSchema.parse({ tileUrl, ...input })

test('builds tile and search addresses and reads coordinates from the answer', () => {
  const selected = config({ searchUrl: 'https://search.example.test/search?key=secret' })
  expect(osmProvider.tileUrl({ z: 3, x: 4, y: 2 }, selected)).toBe('https://tiles.example.test/3/4/2.png')
  expect(osmProvider.attribution(selected)).toEqual({ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' })
  const search = osmProvider.search?.(selected) ?? expect.unreachable('Expected a place search')
  expect(search.minIntervalMs).toBe(1_000)
  expect(search.url({ text: 'Kadıköy & Moda', locale: 'tr', limit: 5 }))
    .toBe('https://search.example.test/search?key=secret&q=Kad%C4%B1k%C3%B6y+%26+Moda&format=jsonv2&limit=5&accept-language=tr')
  expect(search.places([{ lat: '40.9903', lon: '29.0205', display_name: 'Kadıköy', extra: true }]))
    .toEqual([{ label: 'Kadıköy', latitude: 40.9903, longitude: 29.0205 }])
  expect(() => search.places({ error: 'busy' })).toThrow()
  expect(osmProvider.search?.(config({}))).toBeUndefined()
})

test.each([
  { tileUrl: 'http://tiles.example.test/{z}/{x}/{y}.png' }, { tileUrl: 'https://tiles.example.test/{z}/{x}.png' },
  { tileUrl: 'https://{x}.example.test/{z}/{y}.png' }, { tileUrl: 'https://user:pass@tiles.example.test/{z}/{x}/{y}.png' },
  { searchUrl: 'http://search.example.test' }, { attribution: { text: '' } }, { maxZoom: 30 },
])('rejects an unsafe or incomplete configuration %#', input => {
  expect(osmProvider.configSchema.safeParse({ tileUrl, ...input }).success).toBe(false)
})
