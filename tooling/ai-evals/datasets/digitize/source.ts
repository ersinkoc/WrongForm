import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import type { DigitizeCase, DigitizeField } from './cases.ts'

const command = promisify(execFile)

function escaped(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function drawField([label, type, choices]: DigitizeField, language: DigitizeCase['language']) {
  const title = '<strong>' + escaped(label) + '</strong>'
  if (type === 'checkbox') return '<div class="field toggle"><i></i>' + title + '</div>'
  if (type === 'table') return '<div class="field">' + title + '<table><thead><tr>' +
    (choices ?? []).map(label => '<th>' + escaped(label) + '</th>').join('') +
    '</tr></thead><tbody>' + Array.from({ length: 3 }, () => '<tr>' + (choices ?? []).map(() => '<td></td>').join('') + '</tr>').join('') +
    '</tbody></table></div>'
  if (choices) {
    return '<div class="field">' + title + '<div class="choices">' + choices.map(label =>
      '<span><i class="' + (type === 'radio' ? 'round' : '') + '"></i>' + escaped(label) + '</span>').join('') + '</div></div>'
  }
  const clue = type === 'date' ? (language === 'tr' ? 'GG / AA / YYYY' : 'DD / MM / YYYY')
    : type === 'money' ? (language === 'tr' ? '₺' : '$') : ''
  return '<div class="field">' + title + '<div class="control ' + type + '">' + clue + '</div></div>'
}

function formMarkup(item: DigitizeCase) {
  const heading = item.language === 'tr' ? 'Başvuru bilgileri' : 'Application details'
  return `<!doctype html><html lang="${item.language}"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    body { font: 16px Arial, sans-serif; color: #141920; margin: 0; background: white; }
    main { padding: 45px 52px; max-width: 794px; }
    header { border-bottom: 2px solid #27354d; padding-bottom: 20px; margin-bottom: 26px; }
    h1 { font-size: 30px; margin: 0; }
    h2 { font-size: 20px; margin: 0 0 17px; }
    .fields { display: grid; align-items: start; gap: 23px 20px; }
    .columns .fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .field { display: grid; gap: 6px; min-width: 0; }
    strong { font-size: 17px; }
    .control { border: 1px solid #474e59; min-height: 31px; font-size: 13px; padding: 5px 8px; color: #383d46; }
    .ruled .control:not(.textarea, .address) { border-width: 0 0 1px; }
    .textarea { height: 94px; }
    .address { height: 53px; }
    .signature { height: 39px; }
    .choices { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; min-height: 31px; }
    .choices span, .toggle { display: flex; align-items: center; gap: 7px; }
    i { display: inline-block; border: 1px solid #414a55; width: 15px; height: 15px; }
    i.round { border-radius: 100%; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 5px; height: 24px; border: 1px solid #555; text-align: left; }
    .scan { background: #f7f6f2; color: #222; }
    .scan header { border-color: #313131; }
    .scan main { transform: rotate(-0.15deg); transform-origin: center; }
  </style></head>
  <body class="${item.layout} ${item.source}"><main><header><h1>${escaped(item.title)}</h1></header>
  <h2>${heading}</h2><section class="fields">${item.fields.map(field => drawField(field, item.language)).join('')}</section>
  </main></body></html>`
}

export async function renderDigitizeCase(page: Page, directory: string, item: DigitizeCase) {
  await page.setContent(formMarkup(item))
  const prefix = join(directory, item.id)
  if (item.source === 'scan') {
    await page.screenshot({ path: prefix + '.png', clip: { x: 0, y: 0, width: 794, height: 1123 } })
  } else {
    await page.pdf({ path: prefix + '.pdf', preferCSSPageSize: true, printBackground: true })
    await command('pdftoppm', ['-f','1','-l','1','-singlefile','-cropbox','-r','150','-png', prefix + '.pdf', prefix],
      { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 })
  }
  return readFile(prefix + '.png')
}
