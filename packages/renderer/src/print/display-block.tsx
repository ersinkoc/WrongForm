import type { DisplayPrintBlock } from '@wrongform/schema'
import { Fragment } from 'react'

const headings = ['h1', 'h2', 'h3', 'h4'] as const

export function PrintDisplayBlock({ block, source }: { readonly block: DisplayPrintBlock; readonly source: string | undefined }) {
  switch (block.kind) {
    case 'heading': {
      const Heading = headings[block.level - 1] ?? 'h2'
      return <Heading>{block.text}</Heading>
    }
    case 'paragraph':
      return <p>{block.parts.map(({ kind, text }, index) => {
        if (kind === 'strong') return <strong key={index}>{text}</strong>
        if (kind === 'emphasis') return <em key={index}>{text}</em>
        return <Fragment key={index}>{text}</Fragment>
      })}</p>
    case 'callout':
      return <aside role="note" data-tone={block.tone}>{block.text}</aside>
    case 'divider':
      return <hr />
    case 'image':
      return source ? <figure data-align={block.align}><img src={source} alt={block.alt} /></figure> : <p>{block.alt}</p>
  }
}
