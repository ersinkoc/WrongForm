import { once } from 'node:events'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createRendererApp } from '../src/app.js'
import { renderPdf } from '../src/chromium.js'

const token = 'synthetic-renderer-token-for-http-tests'
const options = {
  paper: 'A4', orientation: 'portrait',
  marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, timeoutMs: 30_000,
}
let browser: Browser
beforeAll(async () => { browser = await chromium.launch() })
afterAll(async () => { if (browser) await browser.close() })

function request(app: ReturnType<typeof createRendererApp>, data: object, bearer = token) {
  return app.fetch(new Request('http://renderer.test/pdf', {
    method: 'POST', headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  }))
}

test('prints with request assets and no outbound connections', async () => {
  let externalRequests = 0
  const destination = createServer((_, response) => {
    externalRequests++
    response.writeHead(200).end()
  }).listen(0, '127.0.0.1')
  await once(destination, 'listening')
  const address = destination.address()
  if (!address || typeof address === 'string') throw new Error('Expected the local test listener')
  const url = `http://127.0.0.1:${address.port}/picture.png`
  const app = createRendererApp({ token, render: (input, signal) => renderPdf(browser, input, signal), ready: () => browser.isConnected() })
  const accesses: { path: string; status: number }[] = []
  const originalContexts = browser.newContext.bind(browser)
  browser.newContext = async config => {
    expect(config?.javaScriptEnabled).toBe(false)
    expect(config?.offline).toBe(true)
    const context = await originalContexts(config)
    context.on('response', response => accesses.push({ path: new URL(response.url()).pathname, status: response.status() }))
    return context
  }
  try {
    expect((await app.request('/healthz')).status).toBe(200)
    expect((await request(app, {}, 'incorrect')).status).toBe(401)
    const response = await request(app, { ...options,
      html: '<!doctype html><link rel="stylesheet" href="/print.css"><h1>Hizmet belgesi</h1><img src="' + url + '">',
      assets: { 'print.css': Buffer.from('h1 { color: #224488 }').toString('base64') },
      headerHtml: '<div style="font-size:10px">Başlık <img src="' + url + '"></div>',
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-')
    expect(accesses).toContainEqual({ path: '/print.css', status: 200 })
    const subsequent = await request(app, { ...options, html: '<link rel="stylesheet" href="/print.css">', assets: {} })
    expect(subsequent.status).toBe(200)
    expect(accesses.filter(access => access.path === '/print.css')).toEqual([{ path: '/print.css', status: 200 }])
    expect(externalRequests).toBe(0)
    expect(browser.contexts()).toHaveLength(0)
  } finally {
    browser.newContext = originalContexts
    await new Promise<void>((resolve, reject) => destination.close(error => error ? reject(error) : resolve()))
  }
}, 15_000)

test('serves 50 requests with four isolated Chromium jobs in flight', async () => {
  let active = 0
  let peak = 0
  const app = createRendererApp({ token, ready: () => browser.isConnected(), async render(input, signal) {
    active++
    peak = Math.max(peak, active)
    try { return await renderPdf(browser, input, signal) } finally { active-- }
  } })
  const outcomes = await Promise.all(Array.from({ length: 50 }, (_, index) =>
    request(app, { ...options, html: '<h1>İş ' + index + '</h1>', assets: {} }),
  ))
  expect(outcomes.map(outcome => outcome.status)).toEqual(Array<number>(50).fill(200))
  expect(peak).toBe(4)
  expect(browser.contexts()).toHaveLength(0)
}, 40_000)

test('rejects invalid input and closes an aborted render without blocking the next job', async () => {
  const app = createRendererApp({ token, ready: () => browser.isConnected(), concurrency: 1,
    render: (input, signal) => renderPdf(browser, input, signal),
  })
  expect((await request(app, { ...options, html: '<p>Örnek</p>', assets: { '../style.css': 'eA==' } })).status).toBe(422)
  const timedOut = await request(app, { ...options, html: '<p>Örnek</p>', assets: {}, timeoutMs: 1 })
  expect(timedOut.status).toBe(504)
  const next = await request(app, { ...options, html: '<p>Örnek</p>', assets: {} })
  expect(next.status).toBe(200)
  expect(browser.contexts()).toHaveLength(0)
})
