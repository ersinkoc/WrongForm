import { v } from '@oxog/vld'
import type { MapProviderDef } from '@wrongform/plugin-sdk'

const https = (value: string) => {
  const url = URL.parse(value)
  return url !== null && url.protocol === 'https:' && !url.username && !url.password && !url.hash
}
const settings = v.strictObject({
  tileUrl: v.string().max(2_048).refine(value => ['{z}', '{x}', '{y}'].every(part => value.split(part).length === 2)
    && https(value) && !/[{}]/u.test(URL.parse(value)?.hostname ?? '{'), 'Expected an HTTPS tile address with {z}, {x} and {y}.'),
  searchUrl: v.string().max(2_048).refine(https, 'Expected the HTTPS address of a Nominatim search service.').exactOptional(),
  searchIntervalMs: v.number().int().min(0).max(60_000).default(1_000),
  attribution: v.strictObject({ text: v.string().trim().min(1).max(500), url: v.string().refine(https, 'Expected an HTTPS address.').exactOptional() })
    .default(() => ({ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' })),
  maxZoom: v.number().int().min(1).max(22).default(19),
})
type Settings = v.infer<typeof settings>

const coordinate = v.string().regex(/^-?\d{1,3}(?:\.\d+)?$/u)
const results = v.array(v.object({ lat: coordinate, lon: coordinate, display_name: v.string().min(1) }))

export const osmProvider: MapProviderDef<Settings> = {
  name: 'osm', configSchema: settings,
  attribution: ({ attribution }) => attribution,
  maxZoom: ({ maxZoom }) => maxZoom,
  tileUrl: ({ z, x, y }, { tileUrl }) => tileUrl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)),
  search({ searchUrl, searchIntervalMs }) {
    if (searchUrl === undefined) return
    return {
      minIntervalMs: searchIntervalMs,
      url({ text, locale, limit }) {
        const url = new URL(searchUrl)
        url.searchParams.set('q', text)
        url.searchParams.set('format', 'jsonv2')
        url.searchParams.set('limit', String(limit))
        url.searchParams.set('accept-language', locale)
        return url.href
      },
      places: body => results.parse(body).map(({ lat, lon, display_name: label }) => ({
        label: label.slice(0, 500), latitude: Number(lat), longitude: Number(lon),
      })),
    }
  },
}
