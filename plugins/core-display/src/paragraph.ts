import { parseInterpolation } from '@wrongform/plugin-sdk/client'

type Inline =
  | { readonly kind: 'text' | 'strong' | 'emphasis'; readonly at: number; readonly text: string }
  | { readonly kind: 'link'; readonly at: number; readonly text: string; readonly href: string }

const expressionMarker = '\uFFFC'
const markdown = /\*\*(?<strong>[^*\r\n]+)\*\*|\*(?<emphasis>[^*\r\n]+)\*|\[(?<label>[^[\]\r\n]+)\]\((?<target>[^()\s]+)\)/dgu

function webLink(source: string): string | undefined {
  if (source.includes(expressionMarker)) return
  try {
    const url = new URL(source)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href
  } catch {
    return
  }
}

export function paragraphParts(source: string, evaluate: (source: string) => string): readonly Inline[] {
  let written = ''
  const expressions: { readonly at: number; readonly source: string }[] = []
  for (const part of parseInterpolation(source)) {
    if (part.kind === 'text') written += part.value
    else {
      expressions.push({ at: written.length, source: part.source })
      written += expressionMarker
    }
  }

  // Select formatting using authored text and its opaque expression positions.
  let nextExpression = 0
  function read(start: number, end: number): string {
    let value = ''
    let offset = start
    for (let part = expressions[nextExpression]; part && part.at < end; part = expressions[++nextExpression]) {
      if (part.at < offset) continue
      value += written.slice(offset, part.at) + evaluate(part.source)
      offset = part.at + 1
    }
    return value + written.slice(offset, end)
  }

  const parts: Inline[] = []
  let cursor = 0
  for (const match of written.matchAll(markdown)) {
    const at = match.index
    const spans = match.indices?.groups
    const range = spans?.strong ?? spans?.emphasis ?? spans?.label
    if (!range) continue
    const target = match.groups?.target
    const href = target === undefined ? undefined : webLink(target)
    if (target !== undefined && href === undefined) continue
    if (cursor < at) parts.push({ kind: 'text', at: cursor, text: read(cursor, at) })
    const text = read(range[0], range[1])
    parts.push(href ? { kind: 'link', at, text, href } : { kind: spans?.strong ? 'strong' : 'emphasis', at, text })
    cursor = at + match[0].length
  }
  if (cursor < written.length) parts.push({ kind: 'text', at: cursor, text: read(cursor, written.length) })
  return parts
}
