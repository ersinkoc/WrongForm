import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { DataSourceOptions } from '@wrongform/renderer'
import type { LoadFieldOptions } from '@wrongform/renderer'
import { createRespondentClient } from '@wrongform/sdk/respondent'

function deferredResponse() {
  let finish: (value: Response) => void = () => {}
  const response = new Promise<Response>(resolve => { finish = resolve })
  return { response, finish }
}

test('cancels the older dataset query and applies only the latest field options', async () => {
  const last = deferredResponse()
  const first = deferredResponse()
  const requests: { init: RequestInit | undefined; url: string }[] = []
  vi.stubGlobal('fetch', vi.fn<typeof fetch>((url, init) => {
    requests.push({ init, url: String(url) })
    return requests.length === 1 ? first.response : last.response
  }))
  const setOptions = vi.fn(() => ({ cells: [], nodes: [], values: [] }))
  const engine: Parameters<typeof DataSourceOptions>[0]['engine'] = {
    getOptionsRequest: () => ({ kind: 'dataset', key: 'offices' }),
    getState: () => ({ values: { country: 'EE', office: '1' }, cells: new Map(), nodes: new Map(), pages: new Map(), vars: {}, remote: [], diagnostics: [] }),
    setOptions,
    subscribe: () => () => {},
  }
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const client = createRespondentClient()
  const loadOptions: LoadFieldOptions = (path, request, signal) => request.kind === 'dataset'
    ? client.searchDatasetOptions('rs_fixture', 'fixture', { path, q: request.q, values: request.values }, signal)
    : client.readOptions('rs_fixture', 'fixture', request.id, path, request.params, signal)
  function show(query: string) {
    flushSync(() => root.render(<DataSourceOptions engine={engine} path={['office']} loadOptions={loadOptions}
      query={query} t={key => key} />))
  }
  try {
    show('Ta')
    await expect.poll(() => requests.length).toBe(1)
    show('Tal')
    await expect.poll(() => requests.length).toBe(2)
    expect(requests[0]?.init?.signal?.aborted).toBe(true)
    expect(requests[1]?.url).toMatch(/\/rs_fixture\/data-sources\/core\/dataset$/u)
    expect(JSON.parse(String(requests[1]?.init?.body))).toEqual({ path: ['office'], q: 'Tal', values: { country: 'EE', office: '1' } })
    const options = [{ value: '1', label: { en: 'Tallinn' } }]
    last.finish(Response.json(options))
    await expect.poll(() => setOptions.mock.calls.length).toBe(1)
    first.finish(Response.json([{ value: '2', label: { en: 'Tartu' } }]))
    await first.response
    expect(setOptions).toHaveBeenCalledExactlyOnceWith(['office'], { kind: 'dataset', key: 'offices', options })
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
