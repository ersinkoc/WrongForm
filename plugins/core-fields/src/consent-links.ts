import { webAddress } from './types/url.js'

interface ConsentPart {
  readonly offset: number
  readonly text: string
  readonly href?: string
}

export function consentParts(text: string): ConsentPart[] {
  const parts: ConsentPart[] = []
  let start = 0
  for (const match of text.matchAll(/\[([^[\]\r\n]+)\]\(([^()\s]+)\)/gu)) {
    const [full, label, target] = match
    const href = webAddress.safeParse(target).data
    if (!label || !href) continue
    const offset = match.index
    if (offset > start) parts.push({ offset: start, text: text.slice(start, offset) })
    parts.push({ offset, text: label, href })
    start = offset + full.length
  }
  if (start < text.length) parts.push({ offset: start, text: text.slice(start) })
  return parts
}
