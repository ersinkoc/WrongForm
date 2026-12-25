import type { FieldRendererProps, MapApi, MapPlace } from '@wrongform/plugin-sdk/client'
import { resolveText } from '@wrongform/plugin-sdk/client'
import { Button, Field, Input, Skeleton } from '@wrongform/ui'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { MapView } from './location-map.js'
import { coordinateText, readCoordinates, splitPair } from './location-text.js'
import type { CoordinateText } from './location-text.js'
import { formatLocation, savedLocation } from './types/location.js'
import type { Location, LocationProps, LocationValue } from './types/location.js'

const LocationMap = lazy(() => import('./location-map.js').then(module => ({ default: module.LocationMap })))
const closeZoom = 15

function PlaceSearch({ id, search, t, onChoose }: {
  readonly id: string
  readonly search: NonNullable<MapApi['search']>
  readonly t: FieldRendererProps<unknown, unknown>['t']
  readonly onChoose: (place: MapPlace) => void
}) {
  const [text, setText] = useState('')
  const [state, setState] = useState<{ readonly places: readonly MapPlace[]; readonly message?: string; readonly pending?: boolean }>({ places: [] })
  const active = useRef<AbortController>(undefined)
  useEffect(() => () => active.current?.abort(), [])
  const query = text.trim()
  // Runs only on request: map services do not allow a search for every keystroke.
  async function run() {
    if (query.length < 2 || state.pending) return
    const controller = active.current = new AbortController()
    setState({ places: [], pending: true })
    try {
      const places = await search(query, controller.signal)
      if (!controller.signal.aborted) setState({ places, ...(!places.length && { message: t('form.locationNoPlaces') }) })
    } catch { if (!controller.signal.aborted) setState({ places: [], message: t('form.locationSearchFailed') }) }
  }
  return <div className="grid min-w-0 gap-2">
    <Field id={id + '-search'} label={t('form.locationSearch')}>
      {attributes => <div className="flex min-w-0 gap-2">
        <Input {...attributes} type="search" maxLength={200} value={text} autoComplete="off" style={{ minWidth: 0, flex: '1 1 auto' }}
          onChange={event => setText(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            void run()
          }} />
        <Button variant="secondary" style={{ flexShrink: 0 }} disabled={query.length < 2 || state.pending === true} onClick={() => void run()}>{t('form.locationSearchButton')}</Button>
      </div>}
    </Field>
    {state.places.length > 0 && <ul className="m-0 grid list-none gap-1 p-0">
      {state.places.map((place, index) => <li key={index}>
        <Button variant="ghost" style={{ inlineSize: '100%', justifyContent: 'start', textAlign: 'start', whiteSpace: 'normal' }} onClick={() => {
          setState({ places: [] })
          onChoose(place)
        }}>{place.label}</Button>
      </li>)}
    </ul>}
    <p role="status" className="m-0 text-sm text-(--wf-color-muted) empty:hidden">{state.message}</p>
  </div>
}

export function LocationControl(field: FieldRendererProps<LocationProps, LocationValue>) {
  const { ids, locale, defaultLocale, mode, node, props, state, t, value, map } = field
  const { precision, showMap, currentLocation } = props
  const editable = mode === 'fill' && state.enabled && !state.readonly
  const point = value !== null && typeof value === 'object' ? value : undefined
  const [draft, setDraft] = useState<CoordinateText>()
  const [view, setView] = useState<MapView>(() => point ? { center: point, zoom: Math.min(closeZoom, map?.maxZoom ?? closeZoom) }
    : { center: { latitude: 25, longitude: 15 }, zoom: 1 })
  const [notice, setNotice] = useState('')
  const [finding, setFinding] = useState(false)
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [])
  if (mode === 'readonly') return <p className="m-0 text-sm [overflow-wrap:anywhere]">
    {point ? formatLocation(point) + (point.accuracy === undefined ? '' : ` (±${point.accuracy} m)`) : '—'}
  </p>

  function show(center: Location, zoom = view.zoom) {
    setView({ center, zoom: Math.min(map?.maxZoom ?? zoom, zoom) })
  }
  function choose(next: Location, focusMap: boolean) {
    if (!editable) return
    request.current++
    setFinding(false)
    const saved = savedLocation(next, precision)
    setDraft(undefined)
    setNotice(t('form.locationSelected', { point: formatLocation(saved) }))
    if (focusMap) show(saved, Math.max(view.zoom, closeZoom))
    field.onChange(saved)
  }
  function edit(next: CoordinateText) {
    request.current++
    setFinding(false)
    setNotice('')
    setDraft(next)
    const entered = readCoordinates(next)
    const saved = entered !== null && typeof entered === 'object' ? savedLocation(entered, precision) : entered
    if (saved !== null && typeof saved === 'object') show(saved, Math.max(view.zoom, 10))
    field.onChange(saved)
  }
  function locate() {
    const attempt = ++request.current
    setNotice('')
    setFinding(true)
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (request.current === attempt) choose({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }, true)
    }, error => {
      if (request.current !== attempt) return
      setFinding(false)
      setNotice(t(error.code === error.PERMISSION_DENIED ? 'form.locationDenied' : 'form.locationFailed'))
    }, { enableHighAccuracy: precision === 'exact', timeout: 15_000, maximumAge: 0 })
  }

  const text = draft ?? coordinateText(value)
  const hintId = ids.input + '-hint'
  const described = [field.control?.['aria-describedby'], hintId].filter(Boolean).join(' ')
  const label = resolveText(node.label ?? {}, locale, defaultLocale ?? 'en') || node.key
  return <div role="group" aria-labelledby={ids.label} className="@container grid min-w-0 gap-3" onBlur={event => {
    if (!editable || event.currentTarget.contains(event.relatedTarget)) return
    setDraft(undefined)
    field.onBlur()
  }}>
    {editable && showMap && map?.search && <PlaceSearch id={ids.input} search={map.search} t={t}
      onChoose={place => choose({ latitude: place.latitude, longitude: place.longitude }, true)} />}
    {editable && currentLocation && 'geolocation' in navigator && <div>
      <Button variant="secondary" disabled={finding} onClick={locate}>{t(finding ? 'form.locationFinding' : 'form.locationCurrent')}</Button>
    </div>}
    {editable && showMap && map && <Suspense fallback={<Skeleton style={{ blockSize: 288 }} />}>
      <LocationMap map={map} view={view} setView={setView} point={point} precision={precision} id={ids.input} describedBy={undefined}
        label={t('form.locationMap', { label })} t={t} onPick={next => choose(next, false)} />
    </Suspense>}
    {mode === 'design' && showMap && <p className="m-0 rounded-lg border border-dashed border-(--wf-color-border) px-3 py-8 text-center text-sm text-(--wf-color-muted)">
      {t('form.locationMapDesign')}
    </p>}
    <div className="grid min-w-0 items-start gap-3 @min-[26rem]:grid-cols-2">
      {(['latitude', 'longitude'] as const).map(part => <Field key={part} {...(part === 'latitude' && { id: ids.input })}
        label={t(part === 'latitude' ? 'form.locationLatitude' : 'form.locationLongitude')} required={state.required}>
        {attributes => <Input {...attributes} type="text" autoComplete="off" maxLength={64} value={text[part]} disabled={!state.enabled} readOnly={!editable}
          aria-describedby={described} aria-invalid={field.control?.['aria-invalid']} placeholder={part === 'latitude' ? '41.0082' : '28.9784'}
          onChange={event => {
            const entered = event.currentTarget.value
            if (editable) edit(splitPair(entered) ?? { ...text, [part]: entered })
          }} />}
      </Field>)}
    </div>
    <small id={hintId} className="text-(--wf-color-muted)">
      {t('form.locationHint')}{precision === 'approximate' && ' ' + t('form.locationApproximate')}
    </small>
    <p role="status" className="m-0 text-sm text-(--wf-color-muted) empty:hidden">{notice}</p>
  </div>
}
