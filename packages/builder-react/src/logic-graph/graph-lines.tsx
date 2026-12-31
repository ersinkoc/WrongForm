import { useId } from 'react'
import { graphNodeHeight, graphNodeWidth } from './layout.js'
import type { LogicGraphLayout } from './layout.js'
import styles from './graph.module.css'

export type GraphLine = { readonly from: string; readonly to: string } & (
  | { readonly kind: 'dependency'; readonly cyclic: boolean }
  | { readonly kind: 'transition'; readonly order: number; readonly condition: string }
)

type Point = { readonly x: number; readonly y: number }

export function graphEdgeKey(edge: GraphLine) {
  return `${edge.from}/${edge.to}/${edge.kind === 'transition' ? edge.order : edge.kind}`
}

function curve(from: Point, to: Point, offset: number) {
  const start = from.y + graphNodeHeight / 2 + offset
  const end = to.y + graphNodeHeight / 2 + offset
  if (from.x === to.x) {
    const right = from.x + graphNodeWidth
    const y = start === end ? end + 16 : end
    const bend = right + 56 + Math.abs(offset)
    return { path: `M ${right} ${start} C ${bend} ${start - 18}, ${bend} ${y + 18}, ${right + 5} ${y}`,
      labelX: bend, labelY: (start + y) / 2 }
  }
  const advance = from.x < to.x
  const left = advance ? from.x + graphNodeWidth : from.x
  const right = advance ? to.x - 6 : to.x + graphNodeWidth + 6
  const middle = (left + right) / 2
  return { path: `M ${left} ${start} C ${middle} ${start}, ${middle} ${end}, ${right} ${end}`,
    labelX: middle, labelY: (start + end) / 2 - 7 }
}

export function GraphLines({ layout, edges, active }: {
  readonly layout: LogicGraphLayout
  readonly edges: readonly GraphLine[]
  readonly active: string | undefined
}) {
  const marker = useId()
  const groups = new Map<string, number>()
  for (const edge of edges) {
    const key = `${edge.from}/${edge.to}`
    groups.set(key, (groups.get(key) ?? 0) + 1)
  }
  const offsets = new Map<string, number>()
  return <svg className={styles.edges} width={layout.width + 62} height={layout.height} aria-hidden="true">
    <defs>
      <marker id={marker} viewBox="0 0 8 8" markerWidth="7" markerHeight="7" refX="7" refY="4" orient="auto-start-reverse">
        <path d="M 0 0 L 8 4 L 0 8 Z" fill="context-stroke" />
      </marker>
    </defs>
    {edges.map(edge => {
      const from = layout.nodes.get(edge.from)
      const to = layout.nodes.get(edge.to)
      if (!from || !to) return null
      const key = `${edge.from}/${edge.to}`
      const index = offsets.get(key) ?? 0
      offsets.set(key, index + 1)
      const offset = (index - ((groups.get(key) ?? 1) - 1) / 2) * 14
      const { path, labelX, labelY } = curve(from, to, Math.max(-28, Math.min(28, offset)))
      const cyclic = edge.kind === 'dependency' && edge.cyclic
      const related = edge.from === active || edge.to === active
      return <g key={graphEdgeKey(edge)} className={styles.edge} data-transition={edge.kind === 'transition' || undefined}
        data-cycle={cyclic || undefined} data-related={related || undefined}>
        <path d={path} fill="none" markerEnd={`url(#${marker})`} />
        {edge.kind === 'transition' && <text x={labelX} y={labelY} textAnchor="middle">
          {edge.condition.length > 30 ? `${edge.condition.slice(0, 29)}…` : edge.condition}
        </text>}
      </g>
    })}
  </svg>
}
