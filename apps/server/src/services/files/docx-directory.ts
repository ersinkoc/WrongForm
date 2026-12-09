import type { ZipDirectory } from './zip-directory.js'

export const docxMainPart = 'word/document.xml'
const maxXmlBytes = 2 * 1024 ** 2

export function boundedDocxMainEntry(directory: ZipDirectory) {
  const [entry, duplicate] = directory.entries.filter(({ name }) => name === docxMainPart)
  if (!entry || duplicate || !directory.entries.some(({ name }) => name === '[Content_Types].xml')) return
  const { localOffset, flags, method, compressedSize, uncompressedSize } = entry
  if (uncompressedSize < 1 || uncompressedSize > maxXmlBytes || compressedSize < 1 ||
    localOffset + 30 + compressedSize > directory.start || (flags & ~0x080e) !== 0 ||
    (method !== 0 && method !== 8) || (method === 0 && compressedSize !== uncompressedSize)) return
  return entry
}
