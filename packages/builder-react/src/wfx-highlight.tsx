import { useLayoutEffect, useMemo } from 'react'
import type { ReactElement } from 'react'
import { wfxTokens } from './wfx-syntax.js'

export default function WfxHighlight({ value, syncScroll }: {
  readonly value: string
  readonly syncScroll: () => void
}): ReactElement | null {
  const tokens = useMemo(() => wfxTokens(value), [value])
  useLayoutEffect(syncScroll, [syncScroll, value])
  return <pre><code data-wfx-highlight>
    {tokens.map((token, index) => <span key={index} data-wfx-token={token.type}>{token.value}</span>)}
  </code></pre>
}
