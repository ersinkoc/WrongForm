import { stat } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect } from 'vitest'

const repositorySources = new URL('https://github.com/ersinkoc/WrongForm/blob/main/')
const checkout = new URL('../../../', import.meta.url)

async function checkPage(page: Page, url: string, expectedFragments: readonly string[], gallery: boolean) {
  const response = await page.goto(url)
  expect(response?.ok(), url).toBe(true)
  await page.locator(gallery ? '#gallery-main' : 'main article').first().waitFor({ timeout: 5000 })

  const links = new Map<string, boolean>()
  async function collectLinks(selector: string) {
    const anchors = await page.locator(selector).evaluateAll(elements => elements.map(element => {
      const link = element as HTMLAnchorElement
      return { href: link.href, download: link.hasAttribute('download') }
    }))
    for (const { href, download } of anchors) links.set(href, download)
  }

  await collectLinks('a[href]')
  for (const fragment of expectedFragments) {
    expect(links.has(`${url}#${fragment}`), `Missing navigation link to ${url}#${fragment}`).toBe(true)
  }

  const anchors = new Set(await page.locator('[id]').evaluateAll(elements => elements.map(element => element.id)))
  for (const href of links.keys()) {
    const target = new URL(href)
    const fragment = decodeURIComponent(target.hash.slice(1))
    target.hash = ''
    if (!fragment || target.href !== url || anchors.has(fragment)) continue

    await page.goto(href)
    await page.locator(`[id=${JSON.stringify(fragment)}]`).waitFor({ state: 'attached', timeout: 2500 })
    anchors.add(fragment)
    if (fragment.startsWith('guide/')) await collectLinks('main article a[href]')
  }
  return { anchors, links }
}

export async function checkDocumentationLinks(page: Page, base: string, references: {
  readonly api: readonly string[]
  readonly sdk: readonly string[]
  readonly wfx: readonly string[]
}) {
  const home = new URL(base)
  const documents = new Map<string, Awaited<ReturnType<typeof checkPage>>>()
  for (const language of ['en', 'tr']) {
    for (const [file, fragments] of Object.entries({ '': [], 'api.html': references.api, 'sdk.html': references.sdk, 'wfx.html': references.wfx })) {
      const url = new URL(`${file}?lang=${language}`, home).href
      documents.set(url, await checkPage(page, url, fragments, false))
    }
  }
  const gallery = new URL('components.html', home).href
  documents.set(gallery, await checkPage(page, gallery, [], true))

  const checkedResources = new Set<string>()
  for (const [source, { links }] of documents) {
    for (const [href, download] of links) {
      const target = new URL(href)
      if (target.origin === home.origin && !download) {
        const fragment = decodeURIComponent(target.hash.slice(1))
        target.hash = ''
        const destination = documents.get(target.href)
        expect(destination && (!fragment || destination.anchors.has(fragment)), `${source} → ${href}`).toBeTruthy()
      } else if (!checkedResources.has(href)) {
        if (download && target.origin === home.origin && target.pathname.startsWith(home.pathname)) {
          const response = await page.request.get(href)
          expect(response.ok(), href).toBe(true)
          expect(response.headers()['content-type'], href).toContain('application/json')
        } else {
          expect(href.startsWith(repositorySources.href), `${source} → ${href}`).toBe(true)
          const file = new URL(href.slice(repositorySources.href.length), checkout)
          expect(file.href.startsWith(checkout.href) && (await stat(file)).isFile(), href).toBe(true)
        }
        checkedResources.add(href)
      }
    }
  }
}
