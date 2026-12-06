import type { DesignedBlock } from '../model.js'
import { moveBlock } from './block-groups.js'

export interface ColumnPosition {
  readonly column: number
  readonly index: number
}

export function moveColumnBlock(columns: readonly DesignedBlock[][], from: ColumnPosition, to: ColumnPosition): DesignedBlock[][] | undefined {
  const source = columns[from.column]
  const target = columns[to.column]
  const block = source?.[from.index]
  if (!source || !target || !block || !Number.isInteger(to.index) || to.index < 0 || to.index > target.length) return
  if (from.column === to.column) {
    const reordered = moveBlock(source, from.index, Math.min(to.index, source.length - 1))
    if (reordered === source) return
    return columns.map((group, index) => index === from.column ? [...reordered] : group)
  }
  if (target.length >= 100) return
  const destination = [...target]
  destination.splice(to.index, 0, block)
  return columns.map((group, index) => {
    if (index === from.column) return group.filter((_, position) => position !== from.index)
    return index === to.column ? destination : group
  })
}
