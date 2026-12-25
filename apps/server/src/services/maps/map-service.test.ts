import { v } from '@oxog/vld'
import type { createSafeFetch, MapProviderDef } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createMapService } from './map-service.js'

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1])
const places = [{ label: 'Kadıköy', latitude: 40.99, longitude: 29.02 }, { label: 'Broken', latitude: 140, longitude: 29 }]
const provider: MapProviderDef<{ host: string }> = {
  name: 'fixture', configSchema: v.strictObject({ host: v.string() }),
  attribution: () => ({ text: 'Fixture' }), maxZoom: () => 4,
  tileUrl: ({ z, x, y }, { host }) => `${host}/${z}/${x}/${y}.png`,
  search: ({ host }) => ({ minIntervalMs: 1_000, url: ({ text }) => `${host}/search?q=${encodeURIComponent(text)}`, places: body => v.array(v.any()).parse(body) }),
}

function setup(answer: (url: string) => Response | Promise<Response>) {
  const fetch = vi.fn<ReturnType<typeof createSafeFetch>>(async url => answer(url))
  let time = 0
  const service = createMapService({ provider: provider as MapProviderDef, config: { host: 'https://map.example.test' }, version: '1.2.3',
    publicUrl: 'https://forms.example.test/path', fetch, now: () => time, wait: async ms => { time += ms } })
  return { fetch, service, search: service.search ?? expect.unreachable('Expected a search'), pass(ms: number) { time += ms } }
}

test('identifies the installation, shares and stores tiles for a week', async () => {
  const { service, fetch, pass } = setup(() => new Response(png))
  expect(service.info).toEqual({ attribution: { text: 'Fixture' }, maxZoom: 4, search: true })
  const tile = { z: 2, x: 3, y: 1 }
  const [first] = await Promise.all([service.tile(tile), service.tile(tile)])
  expect(first).toEqual({ bytes: png, mime: 'image/png' })
  pass(6 * 86_400_000)
  await service.tile(tile)
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledWith('https://map.example.test/2/3/1.png', expect.objectContaining({ redirect: 'error', headers: {
    'User-Agent': 'WrongForm/1.2.3 (+https://forms.example.test)', Referer: 'https://forms.example.test/', Accept: 'image/png,image/jpeg,image/webp' } }))
  pass(2 * 86_400_000)
  await service.tile(tile)
  expect(fetch).toHaveBeenCalledTimes(2)
  for (const missing of [{ z: 5, x: 0, y: 0 }, { z: 1, x: 2, y: 0 }]) await expect(service.tile(missing)).rejects.toMatchObject({ code: 'validation.map_tile' })
})

test('hides provider failures and does not store them', async () => {
  const answers = [() => new Response('<svg/>'), () => new Response(null, { status: 403 }), () => { throw new Error('secret address') }, () => new Response(png)]
  const { service } = setup(() => (answers.shift() ?? expect.unreachable('Unexpected request'))())
  const tile = { z: 0, x: 0, y: 0 }
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(service.tile(tile)).rejects.toMatchObject({ code: 'plugin.unavailable', message: 'The map service is unavailable' })
  }
  expect((await service.tile(tile)).mime).toBe('image/png')
})

test('spaces searches, reuses answers, drops invalid places and refuses a long queue', async () => {
  const { search, fetch } = setup(() => Response.json(places))
  expect(await search('  Kadıköy  iskele ', 'tr')).toEqual([places[0]])
  await search('KADIKÖY İSKELE', 'tr')
  expect(fetch).toHaveBeenCalledOnce()
  const started: number[] = []
  let time = 0
  const waiting: Array<() => void> = []
  const queued = createMapService({ provider: provider as MapProviderDef, config: { host: 'https://map.example.test' }, version: '1', publicUrl: 'https://forms.example.test',
    fetch: async () => { started.push(time); return Response.json([]) }, now: () => time,
    wait: ms => new Promise<void>(resolve => { waiting[ms / 1_000] = resolve }) })
  const run = Array.from({ length: 10 }, (_, index) => queued.search?.('place ' + index, 'en') ?? expect.unreachable('Expected a search'))
  await expect(run[9]).rejects.toMatchObject({ code: 'plugin.unavailable' })
  for (let second = 1; second <= 8; second++) { time = second * 1_000; waiting[second]?.(); await run[second] }
  expect(started).toEqual([0, 1_000, 2_000, 3_000, 4_000, 5_000, 6_000, 7_000, 8_000])
})

test('stops at startup for an unknown provider, invalid settings or a plain HTTP address', () => {
  const options = { version: '1', publicUrl: 'https://forms.example.test' }
  expect(() => createMapService({ ...options, provider: undefined, config: {} })).toThrow(expect.objectContaining({ code: 'plugin.unavailable' }))
  for (const config of [{}, { host: 'http://map.example.test' }]) {
    expect(() => createMapService({ ...options, provider: provider as MapProviderDef, config })).toThrow(expect.objectContaining({ code: 'validation.map_configuration' }))
  }
})
