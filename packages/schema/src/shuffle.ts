import type { FormSchema, Node } from './types.js'

/** FNV-1a followed by a final mix, so that similar seeds do not give similar sequences. */
function hash(text: string): number {
  let value = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 0x01000193)
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b)
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35)
  return (value ^ (value >>> 16)) >>> 0
}

/** Mulberry32. It uses 32-bit integer steps only, so every JavaScript engine gives the same sequence. */
function randomSequence(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000
  }
}

/**
 * Orders the items by the seed. The same seed and list name always give the same order.
 * Pinned items keep their position.
 */
export function shuffle<Item>(items: readonly Item[], seed: string, list: string, pinned: (item: Item) => boolean = () => false): Item[] {
  const result = [...items]
  const free = items.flatMap((item, index) => pinned(item) ? [] : [index])
  const random = randomSequence(hash(`${seed}\n${list}`))
  for (let last = free.length - 1; last > 0; last -= 1) {
    const from = free[Math.floor(random() * (last + 1))]!
    const to = free[last]!
    const moved = result[from]!
    result[from] = result[to]!
    result[to] = moved
  }
  return result
}

interface Listed { readonly pinned?: unknown }
const lists = ['options', 'choices', 'rows'] as const
const isPinned = (item: Listed) => item.pinned === true

function shuffledProps(node: Node, seed: string): Node['props'] {
  if (node.kind !== 'field' || node.props.shuffle !== true) return node.props
  const props = { ...node.props }
  for (const name of lists) {
    const items = props[name]
    if (Array.isArray(items)) props[name] = shuffle(items as readonly Listed[], seed, `${node.id}/${name}`, isPinned)
  }
  return props
}

/** Tells whether a respondent can see this form in another order than the designer. */
export function shufflesForm({ settings, pages, nodes }: FormSchema): boolean {
  return settings.shufflePages === true || pages.some(page => page.shuffle) ||
    Object.values(nodes).some(node => node.kind !== 'display' && node.props.shuffle === true)
}

/**
 * The form in the order that one respondent sees. Only the order of pages, items, options and rows changes,
 * so answers, rules and exports are the same as in the original.
 */
export function shuffleForm(schema: FormSchema, seed: string): FormSchema {
  if (!shufflesForm(schema)) return schema
  // Headings and other display content belong to their place in the layout.
  const fixed = (id: Node['id']) => schema.nodes[id]?.pinned === true || schema.nodes[id]?.kind === 'display'
  const pages = schema.pages.map(page => page.shuffle ? { ...page, children: shuffle(page.children, seed, page.id, fixed) } : page)
  return {
    ...schema,
    pages: schema.settings.shufflePages ? shuffle(pages, seed, 'pages', isPinned) : pages,
    nodes: Object.fromEntries(Object.entries(schema.nodes).map(([id, node]) => [id, node.kind === 'section' && node.props.shuffle === true
      ? { ...node, children: shuffle(node.children, seed, node.id, fixed) } : { ...node, props: shuffledProps(node, seed) }])),
  }
}
