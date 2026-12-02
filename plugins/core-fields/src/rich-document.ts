import { $createLinkNode, $isLinkNode } from '@lexical/link'
import { $createListItemNode, $createListNode, $isListNode } from '@lexical/list'
import { $createLineBreakNode, $createParagraphNode, $createTextNode, $getRoot, $isElementNode, $isLineBreakNode, $isTextNode } from 'lexical'
import type { ElementNode, LexicalNode } from 'lexical'
import type { RichDoc, RichRun } from './types/richtext.js'
import { webAddress } from './types/url.js'

function readRuns(nodes: readonly LexicalNode[], href?: string): RichRun[] {
  return nodes.flatMap(node => {
    if ($isLinkNode(node)) return readRuns(node.getChildren(), webAddress.safeParse(node.getURL()).data)
    if ($isLineBreakNode(node)) return [{ text: '\n' }]
    if ($isTextNode(node)) {
      const text = node.getTextContent()
      return text ? [{ text, ...(node.hasFormat('bold') && { bold: true as const }), ...(node.hasFormat('italic') && { italic: true as const }),
        ...(href && { href }) }] : []
    }
    return $isElementNode(node) ? readRuns(node.getChildren(), href) : []
  })
}

export function $readRichDocument(): RichDoc {
  const blocks: RichDoc['blocks'] = []
  for (const node of $getRoot().getChildren()) {
    if ($isListNode(node)) {
      const items = node.getChildren().map(item => readRuns($isElementNode(item) ? item.getChildren() : [item]))
      if (items.length) blocks.push({ kind: 'list', ordered: node.getListType() === 'number', items })
    } else {
      blocks.push({ kind: 'paragraph', runs: readRuns($isElementNode(node) ? node.getChildren() : [node]) })
    }
  }
  return { blocks }
}

function appendRuns(element: ElementNode, runs: readonly RichRun[]): ElementNode {
  for (const run of runs) {
    const lines = run.text.split('\n')
    for (const [index, line] of lines.entries()) {
      if (index > 0) element.append($createLineBreakNode())
      if (!line) continue
      const text = $createTextNode(line)
      if (run.bold) text.toggleFormat('bold')
      if (run.italic) text.toggleFormat('italic')
      element.append(run.href ? $createLinkNode(run.href).append(text) : text)
    }
  }
  return element
}

export function $writeRichDocument(document: RichDoc | null) {
  const root = $getRoot().clear()
  for (const block of document?.blocks ?? []) {
    if (block.kind === 'paragraph') root.append(appendRuns($createParagraphNode(), block.runs))
    else {
      const list = $createListNode(block.ordered ? 'number' : 'bullet')
      for (const item of block.items) list.append(appendRuns($createListItemNode(), item))
      root.append(list)
    }
  }
  if (root.isEmpty()) root.append($createParagraphNode())
}
