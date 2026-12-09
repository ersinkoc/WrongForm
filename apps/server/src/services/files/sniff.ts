import { boundedDocxMainEntry, docxMainPart } from './docx-directory.js'
import { readStoredRange } from './stored-range.js'
import type { StoredFileSource } from './stored-range.js'
import { readZipDirectory } from './zip-directory.js'

export { readStoredRange } from './stored-range.js'
export type { StoredFileSource } from './stored-range.js'

interface UploadMediaClaim {
  readonly name: string
  readonly declaredMime: string
  readonly imageOnly?: boolean
  readonly fixedFormat?: boolean
}

export class UploadMediaMismatch extends Error {
  constructor() {
    super('File content does not match the permitted media type')
    this.name = 'UploadMediaMismatch'
  }
}

const genericMime = 'application/octet-stream'
const heicMime = 'image/heic'
const svgMime = 'image/svg+xml'
const zipMime = 'application/zip'
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const powerpointMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const rasterMimes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', heicMime])
const mimeByExtension = new Map([
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['jpe', 'image/jpeg'], ['jfif', 'image/jpeg'],
  ['png', 'image/png'], ['gif', 'image/gif'], ['webp', 'image/webp'], ['heic', heicMime], ['heif', heicMime],
  ['svg', svgMime], ['svgz', svgMime], ['pdf', 'application/pdf'], ['zip', zipMime],
  ['docx', wordMime], ['xlsx', excelMime], ['pptx', powerpointMime], ['mp4', 'video/mp4'], ['m4v', 'video/mp4']
])
const mimeAliases = new Map([
  ['image/jpg', 'image/jpeg'], ['image/pjpeg', 'image/jpeg'], ['image/heif', heicMime],
  ['image/heic-sequence', heicMime], ['image/heif-sequence', heicMime], ['application/x-zip-compressed', zipMime],
  ['video/x-m4v', 'video/mp4']
])
const officeMimeByEntry = new Map([
  [docxMainPart, wordMime], ['xl/workbook.xml', excelMime], ['ppt/presentation.xml', powerpointMime]
])
const knownMimes = new Set(mimeByExtension.values())
const officeMimes = new Set(officeMimeByEntry.values())
const heicBrands = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'])
const alternativeImageBrands = new Set(['avif', 'avis', 'mif1', 'mif2', 'msf1'])
const mp4Brands = new Set(['mp41', 'mp42', 'avc1', 'M4V ', 'MSNV'])
const maxPrefix = 4096
const decoder = new TextDecoder()
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function matches(bytes: Uint8Array, offset: number, signature: string): boolean {
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[offset + index] !== signature.charCodeAt(index)) return false
  }
  return true
}

function isoMediaType(prefix: Uint8Array): string | undefined {
  if (prefix.byteLength < 16 || !matches(prefix, 4, 'ftyp')) return undefined
  const size = view(prefix).getUint32(0)
  if (size < 16 || size > prefix.byteLength || size % 4 !== 0) return undefined
  const brands = [decoder.decode(prefix.subarray(8, 12))]
  for (let offset = 16; offset < size; offset += 4) {
    brands.push(decoder.decode(prefix.subarray(offset, offset + 4)))
  }
  if (brands.some(brand => heicBrands.has(brand))) return heicMime
  if (brands.some(brand => alternativeImageBrands.has(brand))) return undefined
  if (brands.some(brand => mp4Brands.has(brand))) return 'video/mp4'
  return undefined
}

function looksLikeSvg(prefix: Uint8Array): boolean {
  let opening = decoder.decode(prefix).trimStart()
  while (opening.startsWith('<?') || opening.startsWith('<!--')) {
    const delimiter = opening.startsWith('<?') ? '?>' : '-->'
    const end = opening.indexOf(delimiter)
    if (end < 0) return false
    opening = opening.slice(end + delimiter.length).trimStart()
  }
  return /^<svg(?:\s|\/?>)/u.test(opening)
}

async function zipType(source: StoredFileSource, fixedFormat: boolean): Promise<string> {
  const directory = await readZipDirectory(source)
  if (!directory) return zipMime
  let contentTypes = false
  let documentType: string | undefined
  for (const { name } of directory.entries) {
    if (name === '[Content_Types].xml') contentTypes = true
    const type = officeMimeByEntry.get(name)
    if (type !== undefined) {
      if (documentType !== undefined) return zipMime
      documentType = type
    }
  }
  if (!contentTypes || documentType === undefined) return zipMime
  if (documentType === wordMime && fixedFormat && !boundedDocxMainEntry(directory)) throw new UploadMediaMismatch()
  return documentType
}

async function sniff(source: StoredFileSource, fixedFormat: boolean): Promise<string> {
  const prefix = await readStoredRange(source, 0, Math.min(source.size, maxPrefix))
  if (matches(prefix, 0, '\xff\xd8\xff')) return 'image/jpeg'
  if (pngSignature.every((byte, index) => prefix[index] === byte)) return 'image/png'
  if (matches(prefix, 0, 'GIF87a') || matches(prefix, 0, 'GIF89a')) return 'image/gif'
  if (matches(prefix, 0, 'RIFF') && matches(prefix, 8, 'WEBP') && /^VP8[ LX]$/u.test(decoder.decode(prefix.subarray(12, 16)))) {
    return 'image/webp'
  }
  if (matches(prefix, 0, '%PDF-')) return 'application/pdf'
  if (matches(prefix, 0, 'PK\x03\x04') || matches(prefix, 0, 'PK\x05\x06')) return zipType(source, fixedFormat)
  return isoMediaType(prefix) ?? (looksLikeSvg(prefix) ? svgMime : genericMime)
}

function compatibleMime(claim: string, detected: string): boolean {
  if (claim === '' || claim === genericMime || claim === detected) return true
  if (claim === zipMime && officeMimes.has(detected)) return true
  return detected === genericMime && !knownMimes.has(claim) && !claim.startsWith('image/')
}

export async function identifyUpload(source: StoredFileSource, claim: UploadMediaClaim): Promise<string> {
  if (!Number.isSafeInteger(source.size) || source.size < 0) throw new RangeError('Invalid stored file size')
  const detected = await sniff(source, claim.fixedFormat === true)
  const suffix = /\.([^.]+)$/u.exec(claim.name)?.[1]?.toLowerCase()
  const expected = mimeByExtension.get(suffix ?? '') ?? ''
  const declared = claim.declaredMime.trim().toLowerCase().split(';', 1)[0]?.trim() ?? ''
  const canonical = mimeAliases.get(declared) ?? declared
  if (claim.fixedFormat && expected !== detected) throw new UploadMediaMismatch()
  if (!compatibleMime(expected, detected) || !compatibleMime(canonical, detected) || (claim.imageOnly === true && !rasterMimes.has(detected))) {
    throw new UploadMediaMismatch()
  }
  return detected
}
