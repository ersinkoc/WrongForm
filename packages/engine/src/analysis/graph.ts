export interface CellOrder {
  order: readonly string[]
  dependents: ReadonlyMap<string, readonly string[]>
  cycles: readonly (readonly string[])[]
}

export function orderCells(dependencies: ReadonlyMap<string, readonly string[]>): CellOrder {
  const dependents = new Map<string, string[]>()
  const edges = new Map<string, readonly string[]>()
  for (const [id, inputs] of dependencies) {
    const unique = [...new Set(inputs)]
    edges.set(id, unique)
    if (!dependents.has(id)) dependents.set(id, [])
    for (const input of unique) {
      const consumers = dependents.get(input)
      if (consumers) consumers.push(id)
      else dependents.set(input, [id])
    }
  }

  const completed = new Set<string>()
  const order: string[] = []
  const cycles: string[][] = []
  for (const root of edges.keys()) {
    if (completed.has(root)) continue
    const path = [{ id: root, remaining: (edges.get(root) ?? []).values() }]
    const active = new Map([[root, 0]])
    for (let frame = path.at(-1); frame; frame = path.at(-1)) {
      const next = frame.remaining.next()
      if (next.done) {
        order.push(frame.id)
        completed.add(frame.id)
        active.delete(frame.id)
        path.pop()
        continue
      }
      if (completed.has(next.value)) continue
      const cycleStart = active.get(next.value)
      if (cycleStart !== undefined) {
        cycles.push([...path.slice(cycleStart).map(entry => entry.id), next.value])
        continue
      }
      active.set(next.value, path.length)
      path.push({ id: next.value, remaining: (edges.get(next.value) ?? []).values() })
    }
  }
  return { order, dependents, cycles }
}
