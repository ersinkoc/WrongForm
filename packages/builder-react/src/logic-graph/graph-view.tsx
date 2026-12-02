import { formLogicGraph, paletteLabel } from '@wrongform/builder-core'
import type { FormSchema, LogicGraphEdge, LogicGraphNode } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, CheckIcon, FileIcon, IconButton, LayersIcon, PulseIcon, Toolbar } from '@wrongform/ui'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { GraphLines, graphEdgeKey } from './graph-lines.js'
import { graphNodeHeight, graphNodeWidth, layoutLogicGraph } from './layout.js'
import styles from './graph.module.css'

type Translate = FormViewProps['t']
const minimumZoom = 0.3
const maximumZoom = 1.6
const nodeIcons = { page: FileIcon, field: LayersIcon, variable: PulseIcon, submit: CheckIcon }

function graphLabel(node: LogicGraphNode, schema: FormSchema, locale: string, t: Translate) {
  if (node.kind === 'page') {
    const index = schema.pages.findIndex(page => page.id === node.id)
    const title = schema.pages[index]?.title
    return title && paletteLabel(title, locale) || t('builder.page', { number: index + 1 })
  }
  if (node.kind === 'submit') return t('builder.graphSubmit')
  if (node.kind === 'variable') return node.id
  const field = schema.nodes[node.id]
  return field?.label && paletteLabel(field.label, locale) || (field && 'key' in field ? field.key : t('form.group'))
}

function GraphConnections({ edges, names, name, t }: {
  readonly edges: readonly LogicGraphEdge[]
  readonly names: ReadonlyMap<string, string>
  readonly name: string | undefined
  readonly t: Translate
}) {
  if (!edges.length) return null
  return <section className={styles.connections} aria-label={t('builder.graphConnections', { name: name ?? '' })}>
    <ul>
      {edges.map(edge => <li key={graphEdgeKey(edge)}>
        <div className={styles.connectionName}>
          <span>{names.get(edge.from)}</span><span aria-hidden="true">→</span><span>{names.get(edge.to)}</span>
          {edge.kind === 'dependency' && edge.cyclic && <strong>{t('builder.graphCycle')}</strong>}
        </div>
        {(edge.kind === 'transition' ? [edge.condition] : edge.expressions).map(expression => <code key={expression}>{expression}</code>)}
      </li>)}
    </ul>
  </section>
}

interface ScrollAnchor { readonly x: number; readonly y: number }
interface DragPoint { readonly id: number; readonly x: number; readonly y: number; readonly left: number; readonly top: number }

export function LogicGraphView({ schema, registry, locale, selected, open, t }: {
  readonly schema: FormSchema
  readonly registry: Parameters<typeof formLogicGraph>[1]
  readonly locale: string
  readonly selected: string | undefined
  readonly open: (node: LogicGraphNode) => void
  readonly t: Translate
}) {
  const graph = useMemo(() => formLogicGraph(schema, registry), [schema, registry])
  const layout = useMemo(() => layoutLogicGraph(graph.nodes.map(node => node.id), graph.edges), [graph])
  const names = useMemo(() => new Map(graph.nodes.map(node => [node.id, graphLabel(node, schema, locale, t)])), [graph, schema, locale, t])
  const [zoom, setZoom] = useState(1)
  const [focused, setFocused] = useState<string>()
  const [hovered, setHovered] = useState<string>()
  const [panning, setPanning] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const scrollAnchor = useRef<ScrollAnchor | null>(null)
  const drag = useRef<DragPoint | null>(null)
  const active = hovered ?? focused ?? selected
  const activeEdges = graph.edges.filter(edge => edge.from === active || edge.to === active)
  const cyclic = graph.edges.some(edge => edge.kind === 'dependency' && edge.cyclic)
  const graphWidth = layout.width + 62

  useLayoutEffect(() => {
    const anchor = scrollAnchor.current
    const board = viewport.current
    if (!board || !anchor) return
    board.scrollTo(anchor.x * zoom - board.clientWidth / 2, anchor.y * zoom - board.clientHeight / 2)
    scrollAnchor.current = null
  }, [zoom])

  function changeZoom(zoomValue: number) {
    const board = viewport.current
    const next = Math.max(minimumZoom, Math.min(maximumZoom, zoomValue))
    if (!board || next === zoom) return
    scrollAnchor.current = { x: (board.scrollLeft + board.clientWidth / 2) / zoom, y: (board.scrollTop + board.clientHeight / 2) / zoom }
    setZoom(next)
  }

  function fit() {
    const board = viewport.current
    if (!board) return
    const next = Math.min(1, board.clientWidth / graphWidth, board.clientHeight / layout.height)
    scrollAnchor.current = null
    setZoom(Math.max(minimumZoom, next))
    board.scrollTo(0, 0)
  }

  function startPan(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !(event.target instanceof Element) || event.target.closest('button')) return
    const board = event.currentTarget
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: board.scrollLeft, top: board.scrollTop }
    board.setPointerCapture(event.pointerId)
    setPanning(true)
  }

  function pan(event: PointerEvent<HTMLDivElement>) {
    const origin = drag.current
    if (!origin || origin.id !== event.pointerId) return
    event.currentTarget.scrollTo(origin.left + origin.x - event.clientX, origin.top + origin.y - event.clientY)
  }

  function finishPan() {
    drag.current = null
    setPanning(false)
  }

  return <section className={styles.graph} aria-label={t('builder.logicGraph')}>
    <Toolbar.Root className={styles.tools} aria-label={t('builder.graphZoom')}>
      <Toolbar.Button asChild><IconButton variant="secondary" label={t('builder.graphZoomOut')} disabled={zoom <= minimumZoom}
        onClick={() => changeZoom(zoom - 0.15)}><span aria-hidden="true">−</span></IconButton></Toolbar.Button>
      <output aria-live="polite" className={styles.zoom}>{Math.round(zoom * 100)}%</output>
      <Toolbar.Button asChild><IconButton variant="secondary" label={t('builder.graphZoomIn')} disabled={zoom >= maximumZoom}
        onClick={() => changeZoom(zoom + 0.15)}><AddIcon width={16} height={16} /></IconButton></Toolbar.Button>
      <Toolbar.Button asChild><Button variant="ghost" onClick={fit}>{t('builder.graphFit')}</Button></Toolbar.Button>
      {cyclic && <span className={styles.cycleNotice} role="status">{t('builder.graphCycle')}</span>}
      {graph.diagnostics > 0 && !cyclic && <span className={styles.cycleNotice} role="status">{t('builder.graphInvalid')}</span>}
    </Toolbar.Root>
    <div ref={viewport} className={styles.viewport} role="region" tabIndex={0} aria-label={t('builder.graphCanvas')}
      data-panning={panning || undefined} onPointerDown={startPan} onPointerMove={pan} onPointerUp={finishPan}
      onPointerCancel={finishPan} onLostPointerCapture={finishPan}>
      <div className={styles.extent} style={{ inlineSize: graphWidth * zoom, blockSize: layout.height * zoom }}>
        <div className={styles.scene} style={{ inlineSize: graphWidth, blockSize: layout.height, transform: `scale(${zoom})` }}>
          <GraphLines layout={layout} edges={graph.edges} active={active} />
          {graph.nodes.map(node => {
            const position = layout.nodes.get(node.id)
            if (!position) return null
            const name = names.get(node.id) ?? node.id
            const Icon = nodeIcons[node.kind]
            return <button key={node.id} type="button" className={styles.node} data-kind={node.kind}
              data-current={node.id === active || undefined} data-graph-node={node.id} aria-label={name}
              style={{ left: position.x, top: position.y, width: graphNodeWidth, height: graphNodeHeight }}
              onPointerEnter={() => setHovered(node.id)} onPointerLeave={() => setHovered(undefined)}
              onFocus={() => setFocused(node.id)} onClick={() => { setFocused(node.id); open(node) }}>
              <span className={styles.icon}><Icon width={20} height={20} /></span>
              <span className={styles.nodeText}>
                <small>{t(`builder.graphKind.${node.kind}`)}</small>
                <strong title={name}>{name}</strong>
              </span>
            </button>
          })}
        </div>
      </div>
    </div>
    <GraphConnections edges={activeEdges} names={names} name={active === undefined ? undefined : names.get(active)} t={t} />
  </section>
}
