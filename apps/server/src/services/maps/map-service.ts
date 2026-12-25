import { v } from '@oxog/vld'
import { createSafeFetch, WfError } from '@wrongform/kernel'
import type { MapPlace, MapProviderDef, MapTile } from '@wrongform/kernel'
import { mapPlaceSchema, respondentMapSchema } from '../../api/schemas/respondent.js'

type Fetch = ReturnType<typeof createSafeFetch>
export type MapPlaces = readonly v.infer<typeof mapPlaceSchema>[]
export interface MapImage { readonly bytes: Uint8Array<ArrayBuffer>; readonly mime: string }

export interface MapService {
  readonly info: v.infer<typeof respondentMapSchema>
  tile(tile: MapTile): Promise<MapImage>
  search?(text: string, locale: string): Promise<MapPlaces>
}

const dayMs = 86_400_000
const maxAnswerBytes = 1_048_576
const maxSearchWaitMs = 8_000
const placeLimit = 5

function unavailable(): never {
  throw new WfError('plugin.unavailable', 'The map service is unavailable')
}

/** Keeps recently used answers and lets simultaneous callers share one request. */
function createCache<Value>({ ttlMs, maximum, weight, now }: {
  readonly ttlMs: number
  readonly maximum: number
  readonly weight: (value: Value) => number
  readonly now: () => number
}) {
  const stored = new Map<string, { readonly value: Value; readonly expiresAt: number }>()
  const pending = new Map<string, Promise<Value>>()
  let total = 0
  function drop(key: string) {
    const entry = stored.get(key)
    if (entry && stored.delete(key)) total -= weight(entry.value)
  }
  return (key: string, load: () => Promise<Value>): Promise<Value> => {
    const entry = stored.get(key)
    if (entry && entry.expiresAt > now()) {
      stored.delete(key)
      stored.set(key, entry)
      return Promise.resolve(entry.value)
    }
    const current = pending.get(key)
    if (current) return current
    const work = load().then(value => {
      drop(key)
      stored.set(key, { value, expiresAt: now() + ttlMs })
      total += weight(value)
      for (const oldest of stored.keys()) {
        if (total <= maximum) break
        drop(oldest)
      }
      return value
    }).finally(() => { pending.delete(key) })
    pending.set(key, work)
    return work
  }
}

function imageMime(bytes: Uint8Array): string | undefined {
  const starts = (signature: readonly number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte)
  if (starts([0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
}

function httpsHost(address: string): string {
  const url = URL.parse(address)
  if (url?.protocol !== 'https:') throw new WfError('validation.map_configuration', 'The map provider needs HTTPS addresses')
  return url.host
}

/**
 * Requests tiles and places for every form of the installation. The configured hosts are fixed at startup, and the
 * shared transport refuses private addresses and redirects.
 */
export function createMapService({ provider, config, publicUrl, version, fetch, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: {
  readonly provider: MapProviderDef | undefined
  readonly config: unknown
  readonly publicUrl: string
  readonly version: string
  readonly fetch?: Fetch
  readonly now?: () => number
  readonly wait?: (ms: number) => Promise<unknown>
}): MapService {
  if (!provider) throw new WfError('plugin.unavailable', 'The configured map provider is not installed')
  const parsed = provider.configSchema.safeParse(config)
  if (!parsed.success) throw new WfError('validation.map_configuration', 'Invalid map provider configuration')
  const settings = parsed.data
  const search = provider.search?.(settings)
  const info = respondentMapSchema.parse({ attribution: provider.attribution(settings), maxZoom: provider.maxZoom(settings), search: search !== undefined })
  const tileHost = httpsHost(provider.tileUrl({ z: 0, x: 0, y: 0 }, settings))
  const searchHost = search && httpsHost(search.url({ text: 'x', locale: 'en', limit: 1 }))
  const send = fetch ?? createSafeFetch([tileHost, ...(searchHost ? [searchHost] : [])].map(host => new URL('https://' + host).hostname.replace(/^\[|\]$/gu, '')), { maximumBytes: maxAnswerBytes })
  const origin = new URL(publicUrl).origin
  // Public map services ask applications to identify themselves and the site that shows the map.
  const headers = { 'User-Agent': `WrongForm/${version} (+${origin})`, Referer: origin + '/' }

  async function read(address: () => string, host: string, accept: string) {
    try {
      const target = address()
      if (httpsHost(target) !== host) return unavailable()
      const response = await send(target, { headers: { ...headers, Accept: accept }, redirect: 'error', timeoutMs: 8_000 })
      if (response.status !== 200) {
        void response.body?.cancel().catch(() => {})
        return unavailable()
      }
      return new Uint8Array(await response.arrayBuffer())
    } catch { return unavailable() }
  }

  const tiles = createCache<MapImage>({ ttlMs: 7 * dayMs, maximum: 64 * 1_048_576, weight: image => image.bytes.byteLength, now })
  const answers = createCache<MapPlaces>({ ttlMs: dayMs, maximum: 500, weight: () => 1, now })
  let nextSearchAt = 0
  return {
    info,
    async tile({ z, x, y }) {
      if (z > info.maxZoom || x >= 2 ** z || y >= 2 ** z) throw new WfError('validation.map_tile', 'The map tile does not exist')
      return tiles(`${z}/${x}/${y}`, async () => {
        const bytes = await read(() => provider.tileUrl({ z, x, y }, settings), tileHost, 'image/png,image/jpeg,image/webp')
        const mime = imageMime(bytes)
        return mime ? { bytes, mime } : unavailable()
      })
    },
    ...(search && searchHost && {
      async search(text: string, locale: string) {
        const query = text.trim().replace(/\s+/gu, ' ')
        return answers(JSON.stringify([locale, query.toLocaleLowerCase(locale)]), async () => {
          const at = Math.max(now(), nextSearchAt)
          const delay = at - now()
          if (delay > maxSearchWaitMs) return unavailable()
          nextSearchAt = at + search.minIntervalMs
          if (delay > 0) await wait(delay)
          const body = await read(() => search.url({ text: query, locale, limit: placeLimit }), searchHost, 'application/json')
          try {
            return search.places(JSON.parse(new TextDecoder().decode(body))).slice(0, placeLimit).flatMap(({ label, latitude, longitude }: MapPlace) => {
              const place = mapPlaceSchema.safeParse({ label, latitude, longitude })
              return place.success ? [place.data] : []
            })
          } catch { return unavailable() }
        })
      },
    }),
  }
}
