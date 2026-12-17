import { existsSync, writeFileSync } from 'node:fs'
import { stdout } from 'node:process'
import { setTimeout } from 'node:timers/promises'
import { prepareUpgradeData } from './upgrade-data-probe.mjs'

const verifyUpgradeData = await prepareUpgradeData()

const endpoints = [
  { path: '/readyz', accept: 'application/json' },
  { path: '/admin/login', accept: 'text/html' },
]
const samples = endpoints.map(({ path }) => ({ path, attempts: 0, attemptsDuringUpgrade: 0, errors: 0, firstError: null }))

while (!existsSync('/tmp/upgrade-finished')) {
  const duringUpgrade = existsSync('/tmp/upgrade-start')
  await Promise.all(endpoints.map(async ({ path, accept }, index) => {
    const sample = samples[index]
    sample.attempts++
    if (duringUpgrade) sample.attemptsDuringUpgrade++
    try {
      const response = await fetch('http://wrongform-api:3000' + path, {
        headers: { accept },
        redirect: 'manual',
        signal: AbortSignal.timeout(3000),
      })
      const body = await response.text()
      if (response.status !== 200 || !response.headers.get('content-type')?.startsWith(accept)) {
        throw new Error('Unexpected response status or content type (' + response.status + ')')
      }
      if (path === '/readyz' && JSON.parse(body).status !== 'ready') throw new Error('Service is not ready')
      if (path === '/admin/login' && body.length === 0) throw new Error('Empty login document')
    } catch (error) {
      sample.errors++
      sample.firstError ??= error.message
    }
  }))
  writeFileSync('/tmp/upgrade-ready', '')
  await setTimeout(100)
}

const data = await verifyUpgradeData()
stdout.write(JSON.stringify({ samples, data }) + '\n')
