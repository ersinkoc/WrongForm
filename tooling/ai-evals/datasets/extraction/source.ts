import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import type { ExtractionCase } from './cases.ts'

const run = promisify(execFile)

function escapeText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function visible(value: string | number | boolean, locale: ExtractionCase['locale']) {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)
  return locale === 'tr' ? (value ? 'Evet' : 'Hayır') : (value ? 'Yes' : 'No')
}

export async function renderExtractionCase(page: Page, directory: string, item: ExtractionCase) {
  const fields = item.fields.map(({ key, label, value }) => `<div data-field="${key}"><dt>${escapeText(label)}</dt><dd>${escapeText(visible(value, item.locale))}</dd></div>`)
  const note = item.locale === 'tr' ? 'Kayıt arşiv içindir. Sayfa 1 / 1.' : 'For the records archive. Page 1 of 1.'
  await page.setContent(`<!doctype html><html lang="${item.locale}"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 0; }
    body { font: 20px Arial, sans-serif; color: #172033; background: white; margin: 0; }
    main { padding: 64px 56px; }
    h1 { margin: 0; font-size: 34px; padding-bottom: 24px; border-bottom: 2px solid #45526a; }
    dl { display: grid; gap: 20px; margin: 34px 0; }
    .grid dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .grid dl div { background: #e9edf4; padding: 16px; }
    .rows dl div { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid #657189; padding: 12px 0; }
    dt { font-weight: 600; }
    dd { margin: 0; font-size: 24px; }
    footer { color: #3a465d; }
    .scan { background: #f5f4ed; }
    .scan main { transform: rotate(0.17deg); }
  </style></head><body class="${item.layout} ${item.source}"><main><h1>${escapeText(item.title)}</h1>
  <dl>${fields.join('')}</dl><footer>${note}</footer></main></body></html>`)
  const prefix = join(directory, item.id)
  if (item.source === 'scan') await page.screenshot({ path: `${prefix}.png` })
  else {
    await page.pdf({ path: `${prefix}.pdf`, preferCSSPageSize: true, printBackground: true })
    await run('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-cropbox', '-r', '150', '-png', `${prefix}.pdf`, prefix],
      { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 })
  }
  return readFile(`${prefix}.png`)
}
