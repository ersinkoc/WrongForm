import { spawnSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { definePlugin } from '@wrongform/plugin-sdk'
import type { ExportRow } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { createTestKernel } from './test-kernel.js'

const plugin = definePlugin({
  id: 'exports-core', version: '0.1.0', engine: '>=0.9.0 <2.0.0', displayName: { en: 'Table exports' }, description: { en: 'Workbook test fixture' },
  author: 'WrongForm', license: 'MIT', trust: 'core', contributes: ['exports'], entries: { server: './dist/server.js' },
})

async function* rows(value: ExportRow) { yield value }

test.runIf(process.env.WRONGFORM_LIBREOFFICE_TEST === '1')('LibreOffice opens a packaged workbook and preserves both tables', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-workbook-'))
  try {
    const kernel = await createTestKernel({ plugins: [{ manifest: plugin, options: {
      directory: fileURLToPath(new URL('../../../plugins/exports-core/', import.meta.url)),
    } }] })
    try {
      const xlsx = kernel.registries.exports.get('exports-core/xlsx') ?? expect.unreachable('Missing packaged workbook writer')
      const file = join(directory, 'responses.xlsx')
      await xlsx.write({
        locale: 'tr', columns: [{ key: 'name', label: { tr: 'Ad' } }, { key: 'date', label: { tr: 'Tarih' }, format: 'date' },
          { key: 'moment', label: { tr: 'Saat' }, format: 'datetime' }, { key: 'score', label: { tr: 'Puan' } }],
        rows: rows({ name: 'Çağrı', date: '2026-12-03', moment: '2026-12-03T17:05:06+03:00', score: -3.25 }),
        tables: (async function* () {
          yield { name: 'Deneyim', columns: [{ key: 'role', label: { tr: 'Görev' } }], rows: rows({ role: 'Geliştirici' }) }
        })(),
      }, Writable.toWeb(createWriteStream(file)))
      const result = spawnSync(process.env.WRONGFORM_LIBREOFFICE ?? 'libreoffice', [
        '--headless', `-env:UserInstallation=${pathToFileURL(join(directory, 'profile')).href}`,
        '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,true,false,false,-1',
        '--outdir', directory, file,
      ], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, LC_ALL: 'C.UTF-8' } })
      if (result.error) throw result.error
      expect(result.status, result.stdout + result.stderr).toBe(0)
      expect(await readdir(directory), result.stdout + result.stderr).toEqual(expect.arrayContaining([
        'responses-Yanıtlar.csv', 'responses-Deneyim.csv',
      ]))
      const main = (await readFile(join(directory, 'responses-Yanıtlar.csv'), 'utf8')).replaceAll('\r\n', '\n')
      const repeat = (await readFile(join(directory, 'responses-Deneyim.csv'), 'utf8')).replaceAll('\r\n', '\n')
      expect(main).toBe('Ad,Tarih,Saat,Puan\nÇağrı,2026-12-03,2026-12-03 14:05:06,-3.25\n')
      expect(repeat).toBe('Görev\nGeliştirici\n')
    } finally { await kernel.stop() }
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 40_000)
