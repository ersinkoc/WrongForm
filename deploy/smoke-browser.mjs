import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { totpCode } from '../packages/kernel/src/identity/totp-code.ts'

const [phase, origin, totpFile] = process.argv.slice(2)
if ((phase !== 'setup' && phase !== 'login') || !origin || !totpFile) {
  throw new Error('Expected the smoke phase, application origin and TOTP state path')
}

const email = 'browser-packaging@example.test'
const password = 'WrongForm browser packaging fixture password'
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const platformPath = '/admin/platform/tenants'

function verificationCode(secret, counter) {
  if (!/^[A-Z2-7]+$/u.test(secret)) throw new Error('Invalid authenticator seed')
  const bits = Array.from(secret, digit => alphabet.indexOf(digit).toString(2).padStart(5, '0')).join('')
  const seed = Buffer.from(Array.from(bits.matchAll(/.{8}/gu), ([byte]) => Number.parseInt(byte, 2)))
  return totpCode(seed, counter)
}

const browser = await chromium.launch()
let step = 'open the administration page'
try {
  const page = await browser.newPage({ locale: 'en-US' })
  page.setDefaultTimeout(15_000)
  await page.goto(new URL(platformPath, origin).href)

  if (phase === 'setup') {
    step = 'open the installation wizard'
    await page.getByRole('heading', { name: 'Set up WrongForm', exact: true }).waitFor()
    step = 'fill the installation fields'
    await page.getByLabel('Installation key').fill(readFileSync(0, 'utf8').trim())
    await page.getByRole('textbox', { name: 'Public URL', exact: true }).fill(origin)
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Packaging test')
    await page.getByLabel('Email address').fill(email)
    await page.getByLabel(/^Password\b/u).fill(password)
    await page.getByLabel('Confirm password').fill(password)
    step = 'submit the first administrator'
    const [submitted] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/setup' && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Create administrator', exact: true }).click(),
    ])
    if (submitted.status() !== 204) throw new Error('Setup request was rejected')
  }

  step = 'sign in with the administrator password'
  await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel(/^Password\b/u).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('heading', { name: 'Verify your identity', exact: true }).waitFor()

  step = 'verify the authenticator'
  const currentCounter = () => Math.floor(Date.now() / 30_000)
  if (phase === 'setup') {
    await page.getByRole('button', { name: 'Set up an authenticator', exact: true }).click()
    const secret = await page.getByLabel('Setup key').inputValue()
    const counter = currentCounter()
    await page.getByLabel('Verification code').fill(verificationCode(secret, counter))
    await page.getByRole('button', { name: 'Confirm setup', exact: true }).click()
    await page.getByRole('heading', { name: 'Recovery codes', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    writeFileSync(totpFile, JSON.stringify({ secret, counter }), { flag: 'wx', mode: 0o600 })
  } else {
    const { secret, counter } = JSON.parse(readFileSync(totpFile, 'utf8'))
    // A fresh login can happen within the enrollment code's validity window.
    const next = Math.max(currentCounter(), counter + 1)
    await page.getByLabel('Verification code').fill(verificationCode(secret, next))
    await page.getByRole('button', { name: 'Verify', exact: true }).click()
  }

  step = 'open the platform after MFA'
  await page.getByRole('heading', { name: 'Platform tenants', exact: true }).waitFor()
  process.stdout.write(`Browser smoke ${phase} passed.\n`)
} catch {
  // Browser error traces can contain the values supplied to fill().
  throw new Error(`Browser smoke failed during ${step}`)
} finally {
  await browser.close()
}
