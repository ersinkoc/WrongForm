import { serve } from '@hono/node-server'
import { readFile } from 'node:fs/promises'
import { createServer as createHttpsServer } from 'node:https'
import { createSecureContext } from 'node:tls'
import { chromium } from 'playwright-core'
import type { Browser } from 'playwright-core'
import { createRendererApp } from './app.js'
import { renderPdf } from './chromium.js'
import { defaultConcurrency, maxJobMs, rendererConfigSchema } from './contracts.js'

async function start() {
  let startupStage = 'configuration'
  let launchedBrowser: Browser | undefined
  try {
    const path = process.env.WRONGFORM_RENDERER_TOKEN_FILE
    const certificateFile = process.env.WRONGFORM_RENDERER_TLS_CERT_FILE
    const keyFile = process.env.WRONGFORM_RENDERER_TLS_KEY_FILE
    const config = rendererConfigSchema.parse({
      token: path ? (await readFile(path, 'utf8')).trim() : process.env.WRONGFORM_RENDERER_TOKEN,
      host: process.env.WRONGFORM_RENDERER_HOST ?? '127.0.0.1',
      port: Number(process.env.WRONGFORM_RENDERER_PORT ?? 3000),
      concurrency: Number(process.env.WRONGFORM_RENDERER_CONCURRENCY ?? defaultConcurrency),
      ...(certificateFile !== undefined || keyFile !== undefined ? { tls: { certificateFile, keyFile } } : {}),
    })
    startupStage = 'TLS configuration'
    const tls = config.tls && {
      cert: await readFile(config.tls.certificateFile), key: await readFile(config.tls.keyFile), minVersion: 'TLSv1.2' as const,
    }
    if (tls) createSecureContext(tls)
    startupStage = 'Chromium sandbox startup'
    const browser = await chromium.launch({ chromiumSandbox: true, timeout: maxJobMs })
    launchedBrowser = browser
    startupStage = 'HTTP listener startup'
    let stopping = false
    const app = createRendererApp({
      token: config.token, concurrency: config.concurrency, ready: () => !stopping && browser.isConnected(),
      render: (input, signal) => renderPdf(browser, input, signal),
    })
    const listener = { fetch: app.fetch, hostname: config.host, port: config.port }
    const server = tls
      ? serve({ ...listener, createServer: createHttpsServer, serverOptions: { ...tls, requestTimeout: maxJobMs } })
      : serve({ ...listener, serverOptions: { requestTimeout: maxJobMs } })
    const stop = () => {
      if (stopping) return
      stopping = true
      server.close()
      void browser.close().catch(() => { process.exitCode = 1 })
    }
    server.once('error', () => {
      process.stderr.write('PDF renderer could not complete HTTP listener startup.\n')
      process.exitCode = 1
      stop()
    })
    browser.once('disconnected', () => {
      if (stopping) return
      process.stderr.write('PDF renderer lost its Chromium process.\n')
      process.exitCode = 1
      stop()
    })
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  } catch {
    process.stderr.write(`PDF renderer could not complete ${startupStage}.\n`)
    process.exitCode = 1
    await launchedBrowser?.close().catch(() => {})
  }
}

await start()
