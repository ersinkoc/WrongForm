import type { FieldRendererProps, MapApi } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { LocationControl } from './location-control.js'
import type { LocationProps, LocationValue } from './types/location.js'

const state = { visible: true, enabled: true, readonly: false, required: true, value: null, issues: [] }
const exact: LocationProps = { precision: 'exact', showMap: true, currentLocation: true }

async function image() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  canvas.getContext('2d')?.fillRect(0, 0, 256, 256)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('No image'))))
}
const map = (overrides: Partial<MapApi> = {}): MapApi => ({ attribution: { text: '© Map', url: 'https://map.example.test/' }, maxZoom: 19, tile: image, ...overrides })

function Sample({ props = exact, mode = 'fill', api }: { readonly props?: LocationProps; readonly mode?: FieldRendererProps<unknown, unknown>['mode']; readonly api?: MapApi }) {
  const [value, setValue] = useState<LocationValue | null>(null)
  return <main>
    <h1 id="site-label">Site</h1>
    <LocationControl props={props} value={value} state={state} mode={mode} locale="en"
      node={{ id: 'nd_01', kind: 'field', type: 'core-fields/location', typeVersion: 1, props: { ...props }, layout: { span: 12 }, key: 'site', label: { en: 'Site' } }}
      ids={{ input: 'site', label: 'site-label', description: 'site-description', error: 'site-error' }}
      t={(key, params) => key.replace('form.location', '') + (params ? ' ' + Object.values(params).join(' ') : '')}
      uploads={{ async upload() { throw new Error('No file field') } }} dataSource={async () => []}
      onChange={setValue} onBlur={() => {}} {...(api && { map: api })} />
    <output>{JSON.stringify(value)}</output>
  </main>
}

let cleanup = () => {}
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function render(element: React.ReactNode) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  cleanup = () => { root.unmount(); host.remove() }
  flushSync(() => root.render(element))
  return { value: (): unknown => JSON.parse(host.querySelector('output')?.textContent ?? 'null') }
}

test('takes typed and pasted coordinates without a map provider', async () => {
  const { value } = render(<Sample />)
  await expect.element(page.getByRole('application')).not.toBeInTheDocument()
  const latitude = page.getByRole('textbox', { name: /Latitude/u })
  await expect.element(latitude).toHaveAccessibleDescription(/Hint/u)
  await latitude.fill('95')
  expect(value()).toBe('95; ')
  await userEvent.clear(latitude)
  expect(value()).toBeNull()
  await latitude.fill('41.0082, 28.9784')
  expect(value()).toEqual({ latitude: 41.0082, longitude: 28.9784 })
  await expect.element(page.getByRole('textbox', { name: /Longitude/u })).toHaveValue('28.9784')
})

test('moves, zooms and selects with the keyboard and with a click', async () => {
  const tile = vi.fn(image)
  const { value } = render(<Sample api={map({ tile })} />)
  const view = page.getByRole('application', { name: 'Map Site' })
  await expect.element(view).toHaveAccessibleDescription('MapKeys')
  await expect.element(page.getByRole('link', { name: '© Map' })).toHaveAttribute('rel', 'noopener noreferrer')
  await expect.poll(() => tile.mock.calls.length).toBeGreaterThan(0)
  const element = view.element() as HTMLElement
  element.focus()
  await userEvent.keyboard('{Enter}')
  expect(value()).toEqual({ latitude: 25, longitude: 15 })
  await userEvent.keyboard('{+}{ArrowRight}{ArrowUp}{Enter}')
  const moved = value() as { latitude: number; longitude: number }
  expect(moved.latitude).toBeGreaterThan(25)
  expect(moved.longitude).toBeCloseTo(15 + 40 / 1_024 * 360, 5)
  await expect.element(page.getByText(/^Selected /u)).toBeVisible()
  const { width } = element.getBoundingClientRect()
  await view.click({ position: { x: width / 2 - 64, y: 144 } })
  expect((value() as { longitude: number }).longitude).toBeCloseTo(moved.longitude - 64 / 1_024 * 360, 0)
})

test('drags the map without selecting a point', async () => {
  const { value } = render(<Sample api={map()} />)
  const view = page.getByRole('application')
  await expect.element(view).toBeVisible()
  await userEvent.dragAndDrop(view, view, { sourcePosition: { x: 200, y: 200 }, targetPosition: { x: 120, y: 200 } })
  expect(value()).toBeNull()
  ;(view.element() as HTMLElement).focus()
  await userEvent.keyboard('{Enter}')
  expect((value() as { longitude: number }).longitude).toBeCloseTo(15 + 80 / 512 * 360, 0)
})

test('keeps the field usable when the map or the search fails', async () => {
  const search = vi.fn<NonNullable<MapApi['search']>>(async () => [{ label: 'Kadıköy, İstanbul', latitude: 40.9903, longitude: 29.0205 }])
  search.mockRejectedValueOnce(new Error('offline'))
  const { value } = render(<Sample api={map({ tile: async () => { throw new Error('offline') }, search })} />)
  await expect.element(page.getByText('MapFailed')).toBeVisible()
  const box = page.getByRole('searchbox', { name: 'Search' })
  await box.fill('Kadıköy')
  expect(search).not.toHaveBeenCalled()
  await userEvent.keyboard('{Enter}')
  await expect.element(page.getByText('SearchFailed')).toBeVisible()
  await page.getByRole('button', { name: 'SearchButton' }).click()
  await page.getByRole('button', { name: 'Kadıköy, İstanbul' }).click()
  expect(value()).toEqual({ latitude: 40.9903, longitude: 29.0205 })
  await page.getByRole('textbox', { name: /Latitude/u }).fill('10')
  expect(value()).toEqual({ latitude: 10, longitude: 29.0205 })
})

test('saves only the area of the current location and explains a refusal', async () => {
  const locate = vi.spyOn(navigator.geolocation, 'getCurrentPosition').mockImplementationOnce((_done, fail) => {
    fail?.({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: '' } as GeolocationPositionError)
  }).mockImplementation(done => done({ coords: { latitude: 41.00823, longitude: 28.97841, accuracy: 8 } } as GeolocationPosition))
  const { value } = render(<Sample props={{ ...exact, precision: 'approximate' }} />)
  const button = page.getByRole('button', { name: 'Current' })
  await button.click()
  await expect.element(page.getByText('Denied')).toBeVisible()
  expect(value()).toBeNull()
  await button.click()
  const saved = value() as Record<string, number>
  expect(Object.keys(saved)).toEqual(['latitude', 'longitude'])
  expect(saved.latitude).toBe(41.005)
  expect(saved.longitude).not.toBe(28.97841)
  expect(locate).toHaveBeenLastCalledWith(expect.any(Function), expect.any(Function), expect.objectContaining({ enableHighAccuracy: false }))
})

test('shows a placeholder while designing', async () => {
  render(<Sample mode="design" api={map()} />)
  await expect.element(page.getByText('MapDesign')).toBeVisible()
  await expect.element(page.getByRole('button')).not.toBeInTheDocument()
})
