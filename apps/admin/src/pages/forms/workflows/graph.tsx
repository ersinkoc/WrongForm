import { GraphLines, graphNodeHeight, graphNodeWidth, layoutLogicGraph } from '@wrongform/builder-react'
import type { GraphLine } from '@wrongform/builder-react'
import type { WorkflowStep } from '@wrongform/sdk'
import { Badge, Button } from '@wrongform/ui'
import { useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import '@wrongform/builder-react/styles.css'
import { useMessages } from '../../../i18n.js'

interface Point { readonly x: number; readonly y: number }
interface Move extends Point { readonly node: string; readonly origin: Point }
interface Props {
  readonly steps: readonly WorkflowStep[]
  readonly start: string
  readonly selected: string | undefined
  readonly editable: boolean
  select(stepId: string): void
  place?(stepId: string, position: Point): void
  reset?(): void
}

const end = '$end'
const results = {
  approved: 'workflows.result.approved', rejected: 'workflows.result.rejected', changes_requested: 'workflows.result.changesRequested',
  resubmitted: 'workflows.result.resubmitted', done: 'workflows.result.done', true: 'workflows.result.true', false: 'workflows.result.false',
  sent: 'workflows.result.sent', ok: 'workflows.result.ok', failed: 'workflows.result.failed',
} as const
const point = (x: number, y: number): Point => ({ x: Math.max(12, Math.min(20_000, x)), y: Math.max(12, Math.min(20_000, y)) })
const arrows = new Map<string, Point>([['ArrowLeft', { x: -18, y: 0 }], ['ArrowRight', { x: 18, y: 0 }],
  ['ArrowDown', { x: 0, y: 18 }], ['ArrowUp', { x: 0, y: -18 }]])

export function WorkflowGraph({ steps, start, selected, editable, select, place, reset }: Props) {
  const { t, locale } = useMessages()
  const instructions = useId()
  const initial = useRef<Move | undefined>(undefined)
  const [preview, setPreview] = useState<Move>()
  const edges = useMemo<GraphLine[]>(() => {
    const result = (on: string, only: boolean) => on === '*' ? t(only ? 'workflows.result.any' : 'workflows.result.other')
      : Object.hasOwn(results, on) ? t(results[on as keyof typeof results]) : on
    return steps.flatMap(step => step.transitions.map((edge, order) => ({
      from: step.id, to: edge.to, kind: 'transition' as const, order, condition: result(edge.on, step.transitions.length === 1),
    })))
  }, [steps, t])
  const ids = steps.map(step => step.id)
  if (edges.some(edge => edge.to === end)) ids.push(end)
  const automatic = layoutLogicGraph(ids, edges)
  const nodes = new Map(automatic.nodes)
  for (const step of steps) {
    const position = step.id === preview?.node ? preview : step.position
    if (position) nodes.set(step.id, { ...point(position.x, position.y), column: automatic.nodes.get(step.id)?.column ?? 0 })
  }
  const width = Math.max(automatic.width, ...[...nodes.values()].map(item => item.x + graphNodeWidth + 18))
  const height = Math.max(automatic.height, ...[...nodes.values()].map(item => item.y + graphNodeHeight + 18))
  const destination = nodes.get(end)

  function setPosition(event: KeyboardEvent, stepId: string, position: Point) {
    const delta = event.altKey && arrows.get(event.key)
    if (!editable || !delta) return
    event.preventDefault()
    place?.(stepId, point(position.x + delta.x, position.y + delta.y))
  }
  function pointerDown(event: PointerEvent<HTMLButtonElement>, stepId: string, position: Point) {
    if (!editable || event.button !== 0) return
    initial.current = { ...position, node: stepId, origin: { x: event.clientX, y: event.clientY } }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function moved(event: PointerEvent<HTMLButtonElement>): Move | undefined {
    const start = initial.current
    if (!start) return
    const x = event.clientX - start.origin.x
    const y = event.clientY - start.origin.y
    if (!preview && Math.hypot(x, y) < 4) return
    return { ...start, ...point(start.x + x, start.y + y) }
  }
  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    const next = moved(event)
    if (next) setPreview(next)
  }
  function pointerEnd(event: PointerEvent<HTMLButtonElement>) {
    // The last move may not have rendered yet, so measure the release itself.
    const next = moved(event)
    if (next) place?.(next.node, { x: next.x, y: next.y })
    pointerCancel()
  }
  function pointerCancel() {
    initial.current = undefined
    setPreview(undefined)
  }

  return <div className="grid gap-2">
    {editable && <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-(--wf-color-muted)" id={instructions}>{t('workflows.moveInstructions')}</p>
      <Button variant="secondary" disabled={!steps.some(step => step.position)} onClick={reset}>{t('workflows.autoLayout')}</Button>
    </div>}
    <div role="region" aria-label={t('workflows.graph')} tabIndex={0}
      className="max-h-[34rem] overflow-auto rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) focus-visible:outline-2">
      <div className="relative min-h-36" style={{ width: width + 62, height }}>
        <GraphLines layout={{ nodes, width, height }} edges={edges} active={selected} />
        {steps.map(step => {
          const position = nodes.get(step.id)
          if (!position) return null
          const name = step.name[locale] ?? step.name[locale.split('-')[0] ?? 'en'] ?? step.name.en ?? Object.values(step.name)[0]
          return <button key={step.id} type="button" aria-pressed={selected === step.id} aria-describedby={editable ? instructions : undefined}
            className={`absolute flex touch-none [font-family:inherit] items-center justify-between gap-2 rounded-xl border bg-(--wf-color-surface) px-3 text-left text-sm font-semibold shadow-xs ${selected === step.id
              ? 'border-(--wf-color-primary) ring-1 ring-(--wf-color-primary)' : 'border-(--wf-color-border)'}`}
            style={{ left: position.x, top: position.y, width: graphNodeWidth, height: graphNodeHeight }}
            onClick={() => select(step.id)} onKeyDown={event => setPosition(event, step.id, position)}
            onPointerDown={event => pointerDown(event, step.id, position)} onPointerMove={pointerMove}
            onPointerUp={pointerEnd} onPointerCancel={pointerCancel}>
            <span className="min-w-0 overflow-hidden text-ellipsis">{name || step.id}</span>
            {step.id === start && <Badge>{t('workflows.startStep')}</Badge>}
          </button>
        })}
        {destination && <div className="absolute grid place-items-center rounded-xl border border-dashed border-(--wf-color-border) bg-(--wf-color-surface) text-sm"
          style={{ left: destination.x, top: destination.y, width: graphNodeWidth, height: graphNodeHeight }}>
          {t('workflows.finish')}
        </div>}
      </div>
    </div>
  </div>
}
