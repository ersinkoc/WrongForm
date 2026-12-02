export interface ServerEvent {
  readonly type: string
  readonly data: string
}

export async function* readServerEvents(response: Response): AsyncIterable<ServerEvent> {
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (!response.ok || mediaType !== 'text/event-stream' || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw new Error('Expected an event stream')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let previousEndedWithCR = false
  let incomplete = ''
  let type = ''
  const data: string[] = []
  try {
    while (true) {
      const current = await reader.read()
      if (current.done) return
      const chunk = decoder.decode(current.value, { stream: true })
      if (!chunk) continue
      const text = previousEndedWithCR && chunk.startsWith('\n') ? chunk.slice(1) : chunk
      previousEndedWithCR = chunk.endsWith('\r')
      let start = 0
      for (const match of text.matchAll(/\r\n|[\r\n]/gu)) {
        const line = incomplete + text.slice(start, match.index)
        incomplete = ''
        start = match.index + match[0].length
        if (!line) {
          if (data.length > 0) yield { type: type || 'message', data: data.join('\n') }
          type = ''
          data.length = 0
        } else {
          const colon = line.indexOf(':')
          const name = colon < 0 ? line : line.slice(0, colon)
          const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /u, '')
          if (name === 'event') type = value
          if (name === 'data') data.push(value)
        }
      }
      incomplete += text.slice(start)
    }
  } finally {
    try { await reader.cancel().catch(() => {}) }
    finally { reader.releaseLock() }
  }
}
