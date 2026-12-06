import type { DesignedBlock } from '../model.js'

export interface GroupStep {
  readonly index: number
  readonly column?: number
}

export function groupAt(blocks: readonly DesignedBlock[], path: readonly GroupStep[]): readonly DesignedBlock[] | undefined {
  let group = blocks
  for (const step of path) {
    const parent = group[step.index]
    if (parent?.type === 'conditional' || parent?.type === 'repeat') group = parent.children
    else if (parent?.type === 'columns' && step.column !== undefined) {
      const column = parent.columns[step.column]
      if (!column) return
      group = column
    } else return
  }
  return group
}

export function repeatAt(blocks: readonly DesignedBlock[], path: readonly GroupStep[]): string | undefined {
  let repeatKey: string | undefined
  let group = blocks
  for (const step of path) {
    const parent = group[step.index]
    const child = groupAt(group, [step])
    if (!child) return
    if (parent?.type === 'repeat') repeatKey = parent.source.repeatKey
    group = child
  }
  return repeatKey
}

export function replaceGroup(blocks: readonly DesignedBlock[], path: readonly GroupStep[], children: readonly DesignedBlock[]): DesignedBlock[] {
  const [step, ...remaining] = path
  if (!step) return [...children]
  return blocks.map((block, index) => {
    if (index !== step.index) return block
    if (block.type === 'conditional' || block.type === 'repeat') return { ...block, children: replaceGroup(block.children, remaining, children) }
    if (block.type === 'columns') return { ...block, columns: block.columns.map((column, i) =>
      i === step.column ? replaceGroup(column, remaining, children) : column) }
    return block
  })
}

export function moveBlock(blocks: readonly DesignedBlock[], from: number, to: number): readonly DesignedBlock[] {
  const moving = blocks[from]
  if (!moving || !blocks[to] || from === to) return blocks
  const next = [...blocks]
  next.splice(from, 1)
  next.splice(to, 0, moving)
  return next
}
