import { encodeText } from '../table.js'
import type { ZipEntry } from '../zip-writer.js'

export const spreadsheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
export const relationshipNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const envelope = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

export function xml(value: string): string {
  return value.replace(/_(?=x[0-9a-f]{4}_)/giu, '_x005F_')
    .replace(/[^\t\n -\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, character =>
      `_x${character.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}_`,
    )
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function xmlPart(name: string, value: string | AsyncIterable<string>): ZipEntry {
  async function* content() {
    yield envelope
    if (typeof value === 'string') yield value
    else yield* value
  }
  return { name, body: encodeText(content()) }
}
