import { crc32, inflateRawSync } from 'node:zlib'
import { digitizeDocxMaxBytes } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import { SaxesParser } from 'saxes'
import { readZipDirectory } from '../../files/zip-directory.js'
import type { ZipEntry } from '../../files/zip-directory.js'

const maxXmlBytes = 2 * 1024 ** 2
const maxTextBytes = 64 * 1024
const mainPart = 'word/document.xml'
const wordNamespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
const hiddenParts = new Set(['del', 'moveFrom', 'drawing', 'pict', 'object', 'txbxContent'])
const compatibility = 'http://schemas.openxmlformats.org/markup-compatibility/2006'

function invalidDocument() {
  return new WfError('validation.digitize_source', 'Select a readable DOCX containing up to 64 KiB of visible text')
}

function mainXml(bytes: Buffer, entry: ZipEntry, end: number) {
  const { localOffset, flags, method, checksum, compressedSize, uncompressedSize } = entry
  if (localOffset + 30 > end || uncompressedSize < 1 || uncompressedSize > maxXmlBytes || compressedSize < 1 ||
    (flags & ~0x080e) !== 0 || (method !== 0 && method !== 8)) throw invalidDocument()
  if (bytes.readUInt32LE(localOffset) !== 0x04034b50 || bytes.readUInt16LE(localOffset + 6) !== flags ||
    bytes.readUInt16LE(localOffset + 8) !== method) throw invalidDocument()
  if (!(flags & 8) && (bytes.readUInt32LE(localOffset + 14) !== checksum || bytes.readUInt32LE(localOffset + 18) !== compressedSize ||
    bytes.readUInt32LE(localOffset + 22) !== uncompressedSize)) throw invalidDocument()
  const nameStart = localOffset + 30
  const nameEnd = nameStart + bytes.readUInt16LE(localOffset + 26)
  const start = nameEnd + bytes.readUInt16LE(localOffset + 28)
  if (start + compressedSize > end || bytes.toString('utf8', nameStart, nameEnd) !== mainPart) throw invalidDocument()
  const stored = bytes.subarray(start, start + compressedSize)
  const xml = method === 8 ? inflateRawSync(stored, { maxOutputLength: uncompressedSize }) : stored
  if (xml.length !== uncompressedSize || crc32(xml) !== checksum) throw invalidDocument()
  const encoding = xml[0] === 0xff && xml[1] === 0xfe ? 'utf-16le' : xml[0] === 0xfe && xml[1] === 0xff ? 'utf-16be' : 'utf-8'
  return new TextDecoder(encoding, { fatal: true }).decode(xml)
}

interface Cell { readonly depth: number; readonly lines: string[] }
interface Row { readonly depth: number; readonly cells: string[]; cell?: Cell }

function documentLines(xml: string) {
  const lines: string[] = []
  const rows: Row[] = []
  let bytes = 0
  let depth = 0
  let namespace: string | undefined
  let bodyDepth = 0
  let skipDepth = 0
  let textDepth = 0
  let paragraph: { depth: number; parts: string[] } | undefined
  let run: { depth: number; hidden: boolean } | undefined
  const parser = new SaxesParser({ xmlns: true })

  function emit(value: string) {
    if (!value) return
    const cell = rows.at(-1)?.cell
    if (cell) cell.lines.push(value)
    else {
      bytes += Buffer.byteLength(value) + (lines.length > 0 ? 1 : 0)
      if (bytes > maxTextBytes) throw invalidDocument()
      lines.push(value)
    }
  }

  parser.on('doctype', () => { throw invalidDocument() })
  parser.on('opentag', ({ local, uri, attributes }) => {
    depth++
    if (depth > 128) throw invalidDocument()
    if (depth === 1) {
      if (local !== 'document' || !wordNamespaces.has(uri)) throw invalidDocument()
      namespace = uri
    }
    if (depth === 2 && local === 'body' && uri === namespace) bodyDepth = depth
    if (!bodyDepth || skipDepth) return
    if ((uri === namespace && hiddenParts.has(local)) || (uri === compatibility && local === 'AlternateContent')) {
      skipDepth = depth
      return
    }
    if (uri !== namespace) return
    switch (local) {
      case 'tr': rows.push({ depth, cells: [] }); break
      case 'tc': {
        const row = rows.at(-1)
        if (row) row.cell = { depth, lines: [] }
        break
      }
      case 'p': paragraph = { depth, parts: [] }; break
      case 'r': run = { depth, hidden: false }; break
      case 'vanish':
      case 'webHidden': {
        const value = Object.values(attributes).find(attr => attr.local === 'val' && attr.uri === namespace)?.value
        if (run && value !== '0' && value !== 'off' && value !== 'false') run.hidden = true
        break
      }
      case 't': if (paragraph && !run?.hidden) textDepth = depth; break
      case 'tab': if (!run?.hidden) paragraph?.parts.push('\t'); break
      case 'br':
      case 'cr': if (!run?.hidden) paragraph?.parts.push('\n'); break
    }
  })
  const text = (value: string) => { if (textDepth && !skipDepth) paragraph?.parts.push(value) }
  parser.on('text', text)
  parser.on('cdata', text)
  parser.on('closetag', () => {
    if (skipDepth) {
      if (depth === skipDepth) skipDepth = 0
      depth--
      return
    }
    if (depth === textDepth) textDepth = 0
    if (depth === run?.depth) run = undefined
    if (depth === paragraph?.depth) {
      emit(paragraph.parts.join('').trim())
      paragraph = undefined
    }
    const row = rows.at(-1)
    if (row?.cell?.depth === depth) {
      row.cells.push(row.cell.lines.join(' '))
      delete row.cell
    }
    if (row?.depth === depth) {
      rows.pop()
      if (row.cells.some(Boolean)) emit(row.cells.join(' | '))
    }
    if (depth === bodyDepth) bodyDepth = 0
    depth--
  })
  parser.write(xml).close()
  if (!lines.length) throw invalidDocument()
  return lines
}

export async function readDigitizeDocxText(source: Uint8Array): Promise<readonly string[]> {
  if (source.byteLength < 1 || source.byteLength > digitizeDocxMaxBytes) throw invalidDocument()
  const bytes = Buffer.from(source.buffer, source.byteOffset, source.byteLength)
  const directory = await readZipDirectory({ size: source.byteLength, read: async (start, length) => source.subarray(start, start + length) })
  const main = directory?.entries.filter(({ name }) => name === mainPart) ?? []
  const [entry] = main
  if (!directory || !entry || main.length !== 1 || !directory.entries.some(({ name }) => name === '[Content_Types].xml')) throw invalidDocument()
  try { return documentLines(mainXml(bytes, entry, directory.start)) } catch { throw invalidDocument() }
}
