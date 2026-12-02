import { expect, test } from 'vitest'
import { graphNodeHeight, graphNodeWidth, layoutLogicGraph } from './layout.js'
import type { LogicGraphLayout } from './layout.js'

function countCrossings(layout: LogicGraphLayout, edges: readonly { readonly from: string; readonly to: string }[]) {
  const lines = edges.map(({ from, to }) => ({ from: layout.nodes.get(from)!, to: layout.nodes.get(to)! }))
  let count = 0
  for (const [index, left] of lines.entries()) for (const right of lines.slice(index + 1)) {
    if (left.from.column === right.from.column && left.to.column === right.to.column
      && (left.from.y - right.from.y) * (left.to.y - right.to.y) < 0) count++
  }
  return count
}

test('arranges 200 nodes within 200ms and reduces crossings by at least 30 percent', () => {
  const columns = Array.from({ length: 5 }, (_, column) => Array.from({ length: 40 }, (_row, index) => `${column}/${index}`))
  const ids = columns.flat()
  const edges = columns.slice(0, -1).flatMap((column, index) => {
    const following = columns[index + 1]!
    return column.flatMap((id, row) => [{ from: id, to: following[39 - row]! },
      ...(row > 0 ? [{ from: id, to: following[40 - row]! }] : [])])
  })
  const started = performance.now()
  const layout = layoutLogicGraph(ids, edges)
  expect(performance.now() - started).toBeLessThan(200)
  expect(layout.nodes.size).toBe(200)
  const plain = countCrossings(layoutLogicGraph(ids, edges, false), edges)
  expect(plain).toBeGreaterThan(0)
  expect(countCrossings(layout, edges)).toBeLessThanOrEqual(plain * 0.7)
})

test('places every node once with deterministic coordinates for cycles, self edges and islands', () => {
  const ids = ['a', 'b', 'c', 'd']
  const edges = [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'c', to: 'c' }, { from: 'c', to: 'd' }]
  const layout = layoutLogicGraph(ids, edges)
  expect(layout).toEqual(layoutLogicGraph(ids, [...edges].reverse()))
  expect(layout.nodes.size).toBe(4)
  for (const { x, y } of layout.nodes.values()) {
    expect(x).toBeGreaterThanOrEqual(0)
    expect(y).toBeGreaterThanOrEqual(0)
    expect(x + graphNodeWidth).toBeLessThanOrEqual(layout.width)
    expect(y + graphNodeHeight).toBeLessThanOrEqual(layout.height)
  }
  expect(new Set([...layout.nodes.values()].map(({ x, y }) => `${x}/${y}`)).size).toBe(ids.length)
})
