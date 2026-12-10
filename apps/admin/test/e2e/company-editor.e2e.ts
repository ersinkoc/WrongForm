import { expect as playwrightExpect } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import type { withCompanyInstallation } from './company-installation.e2e.ts'

type Installation = Pick<Parameters<Parameters<typeof withCompanyInstallation>[0]>[0],
  'origin' | 'tenant' | 'tenantId' | 'sampleFormId' | 'editorSignIn'>
type EditorStage = 'sign-in' | 'organization-confirmation' | 'forms' | 'editor'
const editorTimeoutMs = 20_000
const expect = playwrightExpect.configure({ timeout: editorTimeoutMs })

export async function withCompanyEditor(fixture: Installation, browser: Browser, exercise?: (page: Page) => Promise<void>,
  observe?: (stage: EditorStage, page: Page) => Promise<void>) {
  const credentials = fixture.editorSignIn
  if (!credentials) throw new Error('Expected organization editor credentials')
  const context = await browser.newContext({ locale: 'en-US', ignoreHTTPSErrors: fixture.origin.protocol === 'https:' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(editorTimeoutMs)
    const login = new URL('/admin/login', fixture.origin)
    login.search = new URLSearchParams({ tenant: fixture.tenant, returnTo: '/admin/forms' }).toString()
    await page.goto(login.href)
    const email = page.getByRole('textbox', { name: 'Email address', exact: true })
    await expect(email).toBeVisible()
    await observe?.('sign-in', page)
    await email.fill(credentials.email)
    await page.getByLabel(/^Password\b/u).fill(credentials.password)
    const signedIn = page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.origin === login.origin && url.pathname === '/api/v1/auth/login' && response.request().method() === 'POST'
    })
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    expect((await signedIn).status()).toBe(200)
    if (fixture.origin.protocol === 'https:') {
      await expect.poll(async () => (await context.cookies(login.origin)).some(
        cookie => cookie.name === '__Host-wf_session' && cookie.secure && cookie.httpOnly,
      )).toBe(true)
    }
    const organization = page.getByRole('button', { name: 'Open this organization', exact: true })
    await expect(organization).toBeVisible()
    await observe?.('organization-confirmation', page)
    await organization.click()
    await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toBeVisible()
    await expect(page.locator('iframe')).toHaveCount(0)
    const profile = await context.request.get(new URL('/api/v1/me', fixture.origin).href)
    expect(profile.status()).toBe(200)
    expect(await profile.json()).toMatchObject({ activeTenantId: fixture.tenantId })
    await observe?.('forms', page)
    await page.goto(new URL('/admin/forms/' + fixture.sampleFormId, fixture.origin).href)
    await page.getByRole('link', { name: 'Open editor', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Design', exact: true })).toBeVisible()
    await expect(page.getByText('Editor unavailable', { exact: true })).toHaveCount(0)
    await observe?.('editor', page)
    await exercise?.(page)
  } finally { await context.close() }
}
