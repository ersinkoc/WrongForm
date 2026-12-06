import { expect, test, vi } from 'vitest'
import type { ExportDeflate, ExportFormatDef } from '@wrongform/plugin-sdk'
import { createTestKernel } from '@wrongform/testing'
import manifest from '../wrongform.plugin.js'
import setupExports from './server.js'
import { writeZip } from './zip-writer.js'
import type { ZipEntry } from './zip-writer.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const stream = (...chunks: Uint8Array[]) => new ReadableStream<Uint8Array>({ start(controller) {
  for (const chunk of chunks) controller.enqueue(chunk)
  controller.close()
} })

async function collect(write: (output: WritableStream<Uint8Array>) => Promise<void>): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = []
  await write(new WritableStream({ write(chunk) { chunks.push(chunk) } }))
  return Uint8Array.from(chunks.flatMap(chunk => [...chunk]))
}

async function readArchive(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer)
  const size16 = (offset: number) => view.getUint16(offset, true)
  const size32 = (offset: number) => view.getUint32(offset, true)
  const size64 = (offset: number) => Number(view.getBigUint64(offset, true))
  const directoryEnd = bytes.length - 22
  expect(size32(directoryEnd)).toBe(0x06054b50)
  const count = size16(directoryEnd + 10)
  let header = size32(directoryEnd + 16)
  const files = []
  for (let index = 0; index < count; index++) {
    expect(size32(header)).toBe(0x02014b50)
    const nameSize = size16(header + 28)
    const nameStart = header + 46
    const extra = nameStart + nameSize
    const name = decoder.decode(bytes.subarray(nameStart, extra))
    expect(size16(header + 30)).toBe(0)
    const originalSize = size32(header + 24)
    const compressedSize = size32(header + 20)
    const local = size32(header + 42)
    const start = local + 30 + size16(local + 26) + size16(local + 28)
    expect(size32(local)).toBe(0x04034b50)
    expect(size32(start + compressedSize)).toBe(0x08074b50)
    expect(size64(start + compressedSize + 8)).toBe(compressedSize)
    expect(size64(start + compressedSize + 16)).toBe(originalSize)
    const compressed = bytes.slice(start, start + compressedSize)
    const text = size16(header + 10) === 8
      ? await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
      : decoder.decode(compressed)
    expect(encoder.encode(text).byteLength).toBe(originalSize)
    const crc = size32(header + 16)
    expect(size32(start + compressedSize + 4)).toBe(crc)
    files.push({ name, text, crc })
    header = extra + size16(header + 30) + size16(header + 32)
  }
  expect(header).toBe(directoryEnd)
  return files
}

interface ArchiveFixture {
  readonly zip: ExportFormatDef
  readonly xlsx: ExportFormatDef
  readonly deflateRaw: ExportDeflate
}

async function withArchive(verify: (fixture: ArchiveFixture) => Promise<void>): Promise<void> {
  let deflateRaw: ExportDeflate | undefined
  const kernel = await createTestKernel({ plugins: [{ manifest, options: { entries: { server(context) {
    deflateRaw = context.exports.deflateRaw
    return setupExports(context)
  } } } }] })
  try {
    const zip = kernel.registries.exports.get('exports-core/zip') ?? expect.unreachable('Missing archive format')
    const xlsx = kernel.registries.exports.get('exports-core/xlsx') ?? expect.unreachable('Missing workbook format')
    await verify({ zip, xlsx, deflateRaw: deflateRaw ?? expect.unreachable('Missing Deflate transform') })
  } finally { await kernel.stop() }
}

async function* repeatTables() {
  yield { name: 'Deneyim/Görev', columns: [{ key: 'role', label: { tr: 'Görev' } }],
    rows: (async function* () { yield { role: 'Geliştirici' } })() }
}

test('streams CSV and attachments with 64-bit descriptors and a compact directory', () => withArchive(async ({ zip }) => {
  const bytes = await collect(out => zip.write({
    columns: [{ key: 'name', label: { en: 'Name', tr: 'Ad' } }],
    locale: 'tr',
    rows: (async function* () { yield { name: 'Çağrı' } })(),
    tables: repeatTables(),
    files: (async function* () {
      yield { filename: 'Örnek.txt', body: stream(encoder.encode('1234'), encoder.encode('56789')) }
      yield { filename: 'Part/notes.txt', body: stream() }
    })(),
  }, out))
  const files = await readArchive(bytes)
  expect(files).toEqual([
    { name: 'responses.csv', text: 'Ad\r\nÇağrı\r\n', crc: expect.any(Number) },
    { name: 'tables/1-Deneyim_Görev.csv', text: 'Görev\r\nGeliştirici\r\n', crc: expect.any(Number) },
    { name: 'attachments/1-Örnek.txt', text: '123456789', crc: 0xcbf43926 },
    { name: 'attachments/2-Part_notes.txt', text: '', crc: 0 },
  ])
}))

test('streams JSON tables and keeps the original attachment bytes', () => withArchive(async ({ zip }) => {
  const nested = { name: 'Çağrı', entries: [{ kind: 'email', value: 'sample@example.test' }] }
  const bytes = await collect(out => zip.write({
    columns: [{ key: 'values', label: { en: 'Answers' } }],
    rows: (async function* () { yield { values: nested } })(),
    tables: repeatTables(),
    files: (async function* () { yield { filename: 'notes.txt', body: stream(encoder.encode('private file')) } })(),
    locale: 'tr', options: { tableFormat: 'json' },
  }, out))
  const files = await readArchive(bytes)
  expect(files.map(({ name }) => name)).toEqual(['responses.json', 'tables/1-Deneyim_Görev.json', 'attachments/1-notes.txt'])
  expect(JSON.parse(files[0]?.text ?? '')).toEqual({ columns: [{ key: 'values', label: 'Answers' }], rows: [{ values: nested }] })
  expect(JSON.parse(files[1]?.text ?? '')).toEqual({ columns: [{ key: 'role', label: 'Görev' }], rows: [{ role: 'Geliştirici' }] })
  expect(files[2]?.text).toBe('private file')
}))

test('writes only the provided PDF files in document batch mode', () => withArchive(async ({ zip }) => {
  const rows = vi.fn(async function* () { yield { title: 'Unused response row' } })
  const bytes = await collect(out => zip.write({
    columns: [],
    rows: { [Symbol.asyncIterator]: rows },
    files: (async function* () {
      yield { filename: 'form-1.pdf', body: stream(encoder.encode('%PDF-1.7 source one')) }
      yield { filename: 'form-2.pdf', body: stream(encoder.encode('%PDF-1.7 source two')) }
    })(),
    options: { filesOnly: true },
  }, out))
  expect(await readArchive(bytes)).toEqual([
    { name: '1-form-1.pdf', text: '%PDF-1.7 source one', crc: expect.any(Number) },
    { name: '2-form-2.pdf', text: '%PDF-1.7 source two', crc: expect.any(Number) },
  ])
  expect(rows).not.toHaveBeenCalled()
}))

test('writes a ZIP64 end record when the entry count reaches the 16-bit sentinel', { timeout: 20_000 }, () => withArchive(async ({ deflateRaw }) => {
  const fileCount = 0xffff
  async function* empty(): AsyncGenerator<Uint8Array> {}
  async function* entries(): AsyncGenerator<ZipEntry> {
    for (let index = 0; index < fileCount; index++) yield { name: `row-${index}.txt`, body: empty() }
  }
  let footer: Uint8Array | undefined
  const target = new WritableStream<Uint8Array>({ write(chunk) { footer = chunk } })
  await writeZip(entries(), target, deflateRaw)
  const bytes = footer ?? expect.unreachable('Missing archive end records')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect(view.getUint32(0, true)).toBe(0x06064b50)
  expect(view.getBigUint64(32, true)).toBe(BigInt(fileCount))
  expect(view.getUint32(56, true)).toBe(0x07064b50)
  expect(view.getUint16(86, true)).toBe(fileCount)
}))

async function* contents(): AsyncGenerator<Uint8Array> {
  yield encoder.encode('fixture')
}

test.each(['a\\b.txt', 'repeated.txt'])('aborts on an invalid or repeated entry name %s', name => withArchive(async ({ deflateRaw }) => {
  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { name: 'repeated.txt', body: contents() }
    yield { name, body: contents() }
  }
  const aborted = vi.fn()
  const target = new WritableStream<Uint8Array>({ abort: aborted })
  await expect(writeZip(entries(), target, deflateRaw)).rejects.toThrow('ZIP entry')
  expect(aborted).toHaveBeenCalledOnce()
  expect(target.locked).toBe(false)
}))

test('propagates output failure and releases the active input stream', () => withArchive(async ({ deflateRaw }) => {
  const failure = new Error('fixture archive output failed')
  const disposed = vi.fn()
  let pulled = 0
  let sample = 1
  async function* body(): AsyncGenerator<Uint8Array> {
    try {
      for (let index = 0; index < 100; index++) {
        const bytes = new Uint8Array(64 * 1024)
        for (let byte = 0; byte < bytes.length; byte++) {
          sample = Math.imul(sample, 1664525) + 1013904223
          bytes[byte] = sample >>> 24
        }
        pulled++
        yield bytes
      }
    } finally { disposed() }
  }
  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { name: 'report.txt', body: body() }
  }
  let writes = 0
  const target = new WritableStream<Uint8Array>({ write() { if (++writes === 2) throw failure } })
  await expect(writeZip(entries(), target, deflateRaw)).rejects.toBe(failure)
  await expect.poll(() => disposed.mock.calls.length).toBe(1)
  expect(pulled).toBeLessThan(100)
  expect(target.locked).toBe(false)
}))

test('aborts the archive with the original input error', () => withArchive(async ({ deflateRaw }) => {
  const failure = new Error('fixture archive input failed')
  async function* body(): AsyncGenerator<Uint8Array> {
    yield encoder.encode('before failure')
    throw failure
  }
  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { name: 'report.txt', body: body() }
  }
  const aborted = vi.fn()
  const target = new WritableStream<Uint8Array>({ abort: aborted })
  await expect(writeZip(entries(), target, deflateRaw)).rejects.toBe(failure)
  expect(aborted).toHaveBeenCalledWith(failure)
  expect(target.locked).toBe(false)
}))

async function* workbookTables() {
  yield* repeatTables()
  yield { name: 'deneyim/görev', columns: [{ key: 'role', label: { tr: 'Görev' } }],
    rows: (async function* () { yield { role: 'Tasarımcı' } })() }
}

test('writes a workbook with localized sheets, typed cells and literal formula-looking text', () => withArchive(async ({ xlsx }) => {
  const bytes = await collect(out => xlsx.write({
    locale: 'tr-TR',
    columns: [
      { key: 'label', label: { tr: 'Ad' } }, { key: 'active', label: { tr: 'Etkin' } },
      { key: 'date', label: { tr: 'Tarih' }, format: 'date' }, { key: 'moment', label: { tr: 'Saat' }, format: 'datetime' },
      { key: 'score', label: { tr: 'Puan' } }, { key: 'reference', label: { tr: 'Referans' } },
    ],
    rows: (async function* () {
      yield { label: '=1+1 & Çağrı_x000A_\u0001', active: true, date: '1900-03-01', moment: '1900-03-01T14:00:00+02:00', score: -3.25, reference: 1234567890123456 }
      yield { date: '1900-02-28', moment: 'invalid' }
    })(),
    tables: workbookTables(),
  }, out))
  const parts = new Map((await readArchive(bytes)).map(({ name, text }) => [name, text]))
  expect(parts.get('xl/workbook.xml')).toContain('name="Yanıtlar"')
  expect(parts.get('xl/workbook.xml')).toContain('name="Deneyim_Görev"')
  expect(parts.get('xl/workbook.xml')).toContain('name="deneyim_görev (2)"')
  const main = parts.get('xl/worksheets/sheet1.xml') ?? expect.unreachable('Missing responses sheet')
  expect(main).toContain('<c r="B2" t="b"><v>1</v></c>')
  expect(main).toContain('<c r="C2" s="1"><v>61</v></c>')
  expect(main).toContain('<c r="D2" s="2"><v>61.5</v></c>')
  expect(main).toContain('<c r="C3" s="1"><v>59</v></c>')
  expect(main).toContain('<c r="D3" t="s">')
  expect(main).toContain('<c r="E2"><v>-3.25</v></c>')
  expect(main).toContain('<c r="F2" t="s">')
  expect(main).not.toContain('<f>')
  expect(parts.get('xl/sharedStrings.xml')).toContain('=1+1 &amp; Çağrı_x005F_x000A__x0001_')
  expect(parts.get('xl/sharedStrings.xml')).toContain('1234567890123456')
  expect(parts.get('xl/sharedStrings.xml')).toContain('Geliştirici')
  expect(parts.get('xl/worksheets/sheet2.xml')).toContain('r="A2"')
}))

test('keeps new text inline once the workbook string dictionary is full', () => withArchive(async ({ xlsx }) => {
  async function* rows() {
    for (let index = 1; index <= 4096; index++) yield { name: `Value ${index}` }
  }
  const bytes = await collect(out => xlsx.write({ columns: [{ key: 'name', label: { en: 'Name' } }], rows: rows() }, out))
  const parts = new Map((await readArchive(bytes)).map(({ name, text }) => [name, text]))
  expect(parts.get('xl/sharedStrings.xml')).toContain('uniqueCount="4096"')
  expect(parts.get('xl/worksheets/sheet1.xml')).toContain('<c r="A4097" t="inlineStr">')
}))


test('rejects a workbook cell that would exceed the reader limit', () => withArchive(async ({ xlsx }) => {
  const target = new WritableStream<Uint8Array>()
  const columns = [{ key: 'name', label: { en: 'Name' } }]
  async function* rows() { yield { name: 'x'.repeat(32_768) } }
  await expect(xlsx.write({ columns, rows: rows() }, target)).rejects.toThrow('Workbook cell exceeds the Excel text limit')
  expect(target.locked).toBe(false)
}))
