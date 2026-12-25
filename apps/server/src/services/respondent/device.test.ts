import { emptySchema } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { respondentDevice } from './device.js'

const webkit = 'AppleWebKit/537.36 (KHTML, like Gecko)'
const base = emptySchema('en')
const using = (expression: string) => ({ ...base, submit: { ...base.submit, rules: [
  { when: expression, confirmation: { kind: 'redirect' as const, url: '"https://example.test"' } }] } })
const form = using('$link.device.type == "mobile"')

test.each([
  [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${webkit} Chrome/140.0.0.0 Safari/537.36`, 'Chrome', 'Windows', 'desktop'],
  [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${webkit} Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0`, 'Edge', 'Windows', 'desktop'],
  [`Mozilla/5.0 (X11; Linux x86_64) ${webkit} Chrome/140.0.0.0 Safari/537.36 OPR/124.0.0.0`, 'Opera', 'Linux', 'desktop'],
  [`Mozilla/5.0 (Linux; Android 15; SM-S931B) ${webkit} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`, 'Samsung Internet', 'Android', 'mobile'],
  ['Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0', 'Firefox', 'Linux', 'desktop'],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15', 'Safari', 'macOS', 'desktop'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1', 'Safari', 'iOS', 'mobile'],
  ['Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1', 'Chrome', 'iOS', 'tablet'],
  [`Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${webkit} Chrome/140.0.0.0 Safari/537.36`, 'Chrome', 'ChromeOS', 'desktop'],
])('names the browser without its version: %s', (agent, browser, os, type) => {
  expect(respondentDevice(form, agent)).toEqual({ browser, os, type, name: `${browser}, ${os}` })
})

test('leaves unknown clients empty', () => {
  for (const agent of [undefined, null, '', 'curl/8.5.0', 'x'.repeat(600) + ' Firefox/143.0']) expect(respondentDevice(form, agent)).toEqual({})
})

test('reads the browser only for forms that use it', () => {
  const agent = 'Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0'
  expect(respondentDevice(base, agent)).toBeUndefined()
  expect(respondentDevice(using('$link.url.device == "x"'), agent)).toBeUndefined()
  for (const source of ['$link . device.os == "Linux"', '$link["device"].os == "Linux"', "$link[ 'device' ].os == \"Linux\""]) {
    expect(respondentDevice(using(source), agent), source).toMatchObject({ os: 'Linux' })
  }
})
