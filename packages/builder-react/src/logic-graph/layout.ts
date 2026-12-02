export const graphNodeWidth = 210
export const graphNodeHeight = 68
const columnGap = 118
const rowGap = 26
const padding = 22

interface Edge { readonly from: string; readonly to: string }
interface Position { readonly x: number; readonly y: number; readonly column: number }

export interface LogicGraphLayout {
  readonly nodes: ReadonlyMap<string, Position>
  readonly width: number
  readonly height: number
}

function connections(ids: readonly string[], edges: readonly Edge[]) {
  const graph = new Map(ids.map(id => [id, { previous: new Set<string>(), next: new Set<string>() }]))
  for (const { from, to } of edges) {
    const source = graph.get(from)
    const destination = graph.get(to)
    if (source && destination && from !== to) {
      source.next.add(to)
      destination.previous.add(from)
    }
  }
  return graph
}

function layersOf(graph: ReturnType<typeof connections>) {
  const pending = new Set(graph.keys())
  const degrees = new Map([...graph].map(([id, { previous }]) => [id, previous.size]))
  const ready = [...degrees].filter(([, degree]) => degree === 0).map(([id]) => id)
  const ranks = new Map<string, number>()
  let position = 0
  while (pending.size) {
    const id = ready[position] ?? pending.values().next().value
    if (id === undefined) break
    if (position < ready.length) position++
    pending.delete(id)
    const rank = ranks.get(id) ?? 0
    ranks.set(id, rank)
    for (const next of graph.get(id)!.next) {
      if (!pending.has(next)) continue
      ranks.set(next, Math.max(ranks.get(next) ?? 0, rank + 1))
      const remaining = degrees.get(next)! - 1
      degrees.set(next, remaining)
      if (remaining === 0) ready.push(next)
    }
  }
  const columns: string[][] = []
  for (const id of graph.keys()) {
    const rank = ranks.get(id) ?? 0
    const column = columns[rank] ?? []
    column.push(id)
    columns[rank] = column
  }
  return { columns, ranks }
}

export function layoutLogicGraph(ids: readonly string[], edges: readonly Edge[], improve = true): LogicGraphLayout {
  const graph = connections(ids, edges)
  const { columns, ranks } = layersOf(graph)
  const order = new Map<string, number>()
  const place = (column: readonly string[]) => column.forEach((id, index) => order.set(id, index / Math.max(1, column.length - 1)))
  for (const column of columns) place(column)
  for (let pass = 0; improve && pass < 4; pass++) {
    const forward = pass % 2 === 0
    for (let offset = 1; offset < columns.length; offset++) {
      const index = forward ? offset : columns.length - offset - 1
      const column = columns[index]!
      const ranked = column.map((id, position) => {
        const linked = graph.get(id)!
        const neighbors = forward ? linked.previous : linked.next
        let sum = 0
        let count = 0
        for (const neighbor of neighbors) {
          const rank = ranks.get(neighbor)!
          if (forward ? rank < index : rank > index) {
            sum += order.get(neighbor)!
            count++
          }
        }
        return { id, position, weight: count ? sum / count : order.get(id)! }
      })
      columns[index] = ranked.sort((a, b) => a.weight - b.weight || a.position - b.position).map(({ id }) => id)
      place(columns[index]!)
    }
  }
  const height = 2 * padding + Math.max(1, ...columns.map(column => column.length)) * (graphNodeHeight + rowGap) - rowGap
  const nodes = new Map<string, Position>()
  for (const [column, layer] of columns.entries()) {
    const top = (height - layer.length * (graphNodeHeight + rowGap) + rowGap) / 2
    for (const [row, id] of layer.entries()) nodes.set(id, { column, x: padding + column * (graphNodeWidth + columnGap),
      y: top + row * (graphNodeHeight + rowGap) })
  }
  return { nodes, height, width: 2 * padding + Math.max(1, columns.length) * (graphNodeWidth + columnGap) - columnGap }
}
