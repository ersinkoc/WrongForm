import type { ExportRow, ExportWriteInput } from '@wrongform/plugin-sdk'
import { createTestKernel } from '@wrongform/testing'
import { expect, test, vi } from 'vitest'
import manifest from '../wrongform.plugin.js'
import { csv } from './csv.js'
import { json } from './json.js'
import server from './server.js'

const columns: ExportWriteInput['columns'] = [
  { key: 'name', label: { en: 'Name', tr: 'Ad, "soyad"' } },
  { key: 'note', label: { en: 'Note' } },
  { key: 'count', label: { en: 'Count', tr: 'Sayı' } },
  { key: 'meta', label: {} },
]
async function* rows(...values: ExportRow[]): AsyncGenerator<ExportRow> {
  yield* values
}

function output() {
  const chunks: Uint8Array[] = []
  const stream = new WritableStream<Uint8Array>({ write(chunk) { chunks.push(chunk) } })
  return { stream, text: () => new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(chunks.flatMap(chunk => [...chunk]))) }
}

test('registers table and archive formats in the enabled tenant catalog', async () => {
  const kernel = await createTestKernel({
    plugins: [{ manifest, options: { entries: { server } } }],
    enabledPluginIds: tenant => new Set(tenant === 'enabled' ? ['exports-core'] : []),
  })
  try {
    const formats = await kernel.registries.exports.forTenant('enabled')
    expect(formats.map(({ fullName, extension }) => [fullName, extension])).toEqual([
      ['exports-core/csv', 'csv'], ['exports-core/json', 'json'], ['exports-core/zip', 'zip'], ['exports-core/xlsx', 'xlsx'],
    ])
    expect(await kernel.registries.exports.forTenant('another-tenant')).toEqual([])
  } finally { await kernel.stop() }
})

test('writes quoted UTF-8 CSV with an optional BOM and literal text cells', async () => {
  expect(csv.mime).toBe('text/csv; charset=utf-8')
  const target = output()
  await csv.write({ columns, locale: 'tr', options: { bom: true }, rows: rows(
    { name: '  =1+1', note: 'ilk\r\n"ikinci"', count: -2, meta: { ok: true } },
    { name: '+123', note: '@name', count: 0 },
    { name: '-text', note: 'düz yazı', count: null },
  ) }, target.stream)
  expect(target.text()).toBe([
    '\uFEFF"Ad, ""soyad""",Note,Sayı,meta',
    `'  =1+1,"ilk\r\n""ikinci""",-2,"{""ok"":true}"`,
    `'+123,'@name,0,`,
    `'-text,düz yazı,,`,
    '',
  ].join('\r\n'))
  expect(target.stream.locked).toBe(false)
  const empty = output()
  await csv.write({ columns, rows: rows() }, empty.stream)
  expect(empty.text()).toBe('Name,Note,Count,meta\r\n')
})

test('projects JSON rows and preserves numeric, boolean and nested values', async () => {
  const target = output()
  await json.write({ columns, locale: 'tr-TR', rows: rows({
    name: 'Çağrı', count: 0, meta: ['Örnek', { subscribed: false }], hidden: 'excluded fixture',
  }) }, target.stream)
  expect(JSON.parse(target.text())).toEqual({
    columns: [{ key: 'name', label: 'Ad, "soyad"' }, { key: 'note', label: 'Note' }, { key: 'count', label: 'Sayı' }, { key: 'meta', label: 'meta' }],
    rows: [{ name: 'Çağrı', note: null, count: 0, meta: ['Örnek', { subscribed: false }] }],
  })
})

function gate() {
  let release = () => {}
  const ready = new Promise<void>(resolve => { release = resolve })
  return { ready, release }
}

test('waits for the destination when the text buffer reaches its threshold', async () => {
  const entered = gate()
  const resume = gate()
  let pulled = 0
  const stream = new WritableStream<Uint8Array>({ async write() {
    entered.release()
    await resume.ready
  } })
  async function* input(): AsyncGenerator<ExportRow> {
    pulled++
    yield { name: 'x'.repeat(32 * 1024) }
    pulled++
    yield { name: 'Second' }
  }
  const complete = csv.write({ columns, rows: input() }, stream)
  try {
    await entered.ready
    expect(pulled).toBe(1)
  } finally { resume.release() }
  await complete
  expect(pulled).toBe(2)
})

test('releases the destination on source failure and closes the source on destination failure', async () => {
  const fault = new Error('fixture export failed')
  const aborted = vi.fn()
  async function* invalid(): AsyncGenerator<ExportRow> {
    yield { name: 'Row' }
    throw fault
  }
  const target = new WritableStream<Uint8Array>({ abort: aborted })
  await expect(json.write({ columns, rows: invalid() }, target)).rejects.toBe(fault)
  expect(aborted).toHaveBeenCalledWith(fault)
  expect(target.locked).toBe(false)

  const released = vi.fn()
  async function* source(): AsyncGenerator<ExportRow> {
    try { yield { name: 'x'.repeat(32 * 1024) } } finally { released() }
  }
  const broken = new WritableStream<Uint8Array>({ write() { throw fault } })
  await expect(csv.write({ columns, rows: source() }, broken)).rejects.toBe(fault)
  expect(released).toHaveBeenCalledOnce()
  expect(broken.locked).toBe(false)
})

test('validates options and repeated column keys before writing', async () => {
  const input: ExportWriteInput = { columns, rows: rows() }
  const target = output()
  await expect(csv.write({ ...input, options: { bom: 'true' } }, target.stream)).rejects.toBeDefined()
  await expect(json.write({ ...input, columns: [...columns, { key: 'name', label: {} }] }, target.stream)).rejects.toThrow('Repeated export column name')
  expect(target.text()).toBe('')
  expect(target.stream.locked).toBe(false)
})
