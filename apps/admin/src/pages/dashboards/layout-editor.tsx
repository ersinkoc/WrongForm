import { DragProvider, useDraggable, useDroppable } from '@oxog/dragkit/react'
import { WrongformApiError } from '@wrongform/sdk'
import type { Dashboard, Revision } from '@wrongform/sdk'
import { Button, Dialog, GripIcon, IconButton } from '@wrongform/ui'
import { useCallback, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { columns, fitsGrid, rows } from './grid.js'
import type { DashboardCell } from './grid.js'
import { metricLabels } from './charts.js'

interface EditorProps {
  readonly record: Revision<Dashboard>
  readonly onChange: (record: Revision<Dashboard>) => void
}

const rowHeight = 52
const surface = 'dashboard-layout'
const arrows = new Map<string, readonly [number, number]>([
  ['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]],
] as const)

function gridPosition(cell: DashboardCell) {
  return { gridColumn: `${cell.x + 1} / span ${cell.w}`, gridRow: `${cell.y + 1} / span ${cell.h}` }
}

function GridCard({ cell, number, title, selected, disabled, instructions, select, update }: {
  readonly cell: DashboardCell
  readonly number: number
  readonly title: string
  readonly selected: boolean
  readonly disabled: boolean
  readonly instructions: string
  readonly select: () => void
  readonly update: (cell: DashboardCell) => void
}) {
  const { t } = useMessages()
  const { setNodeRef, isDragging, listeners } = useDraggable({ id: cell.widgetId, handle: '[data-layout-grip]', disabled })
  return <div ref={setNodeRef} style={gridPosition(cell)}
    className="relative m-0.5 flex min-w-0 items-start overflow-hidden rounded-lg border border-(--wf-color-border) bg-(--wf-color-surface) shadow-sm data-[active=true]:z-10 data-[active=true]:opacity-70 data-[selected=true]:border-(--wf-color-primary)"
    data-active={isDragging} data-selected={selected}>
    <IconButton data-layout-grip label={t('dashboards.moveCard', { title, number })} aria-describedby={instructions}
      disabled={disabled} onFocus={select} onPointerDown={listeners.onPointerDown}
      className="touch-none cursor-grab active:cursor-grabbing"
      onKeyDown={event => {
        const direction = arrows.get(event.key)
        if (!direction) return
        event.preventDefault()
        event.stopPropagation()
        update({ ...cell, x: cell.x + direction[0], y: cell.y + direction[1] })
      }}><GripIcon width={16} height={16} /></IconButton>
    <span className="min-w-0 truncate pt-2 pr-2 text-sm font-medium">{title}</span>
  </div>
}

function GridSurface({ children, extent, register }: {
  readonly children: ReactNode
  readonly extent: number
  readonly register: (node: HTMLDivElement | null) => void
}) {
  const { setNodeRef } = useDroppable({ id: surface })
  const attach = useCallback((node: HTMLDivElement | null) => {
    setNodeRef(node)
    register(node)
  }, [setNodeRef, register])
  return <div className="max-h-[48dvh] min-w-0 overflow-auto rounded-xl border border-(--wf-color-border)">
    <div ref={attach} data-testid="dashboard-layout-grid" className="relative grid min-w-[28rem] grid-cols-12 bg-(--wf-color-background)"
      style={{ gridAutoRows: `${rowHeight}px`, minHeight: extent * rowHeight,
        backgroundSize: `calc(100% / ${columns}) ${rowHeight}px`,
        backgroundImage: 'linear-gradient(to right, var(--wf-color-border) 1px, transparent 1px), linear-gradient(to bottom, var(--wf-color-border) 1px, transparent 1px)' }}>
      {children}
    </div>
  </div>
}

function LayoutDialog({ record, onChange, onSaved }: EditorProps & { readonly onSaved: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const saved: readonly DashboardCell[] = record.value.definition.layout
  const [cells, setCells] = useState(saved)
  const [selectedId, select] = useState(saved[0]?.widgetId)
  const [status, setStatus] = useState('')
  const [stale, setStale] = useState(false)
  const [preview, setPreview] = useState<DashboardCell>()
  const { busy, error, run } = useAction()
  const instructions = useId()
  const grid = useRef<HTMLDivElement | null>(null)
  const start = useRef<{ readonly x: number; readonly y: number } | null>(null)
  const selected = cells.find(cell => cell.widgetId === selectedId)
  const extent = Math.min(rows, Math.max(5, ...cells.map(cell => cell.y + cell.h + 3)))
  const register = useCallback((node: HTMLDivElement | null) => { grid.current = node }, [])
  const changed = cells.some((cell, index) => {
    const previous = saved[index]
    return previous && (previous.x !== cell.x || previous.y !== cell.y || previous.w !== cell.w || previous.h !== cell.h)
  })

  function update(candidate: DashboardCell) {
    select(candidate.widgetId)
    if (!fitsGrid(cells, candidate, candidate.widgetId)) {
      setStatus(t('dashboards.invalidPosition'))
      return
    }
    setCells(current => current.map(cell => cell.widgetId === candidate.widgetId ? candidate : cell))
    setStatus(t('dashboards.position', { column: candidate.x + 1, row: candidate.y + 1, width: candidate.w, height: candidate.h }))
  }

  function placement(id: string, pointer: { readonly x: number; readonly y: number }) {
    const cell = cells.find(item => item.widgetId === id)
    const bounds = grid.current?.getBoundingClientRect()
    if (!cell || !bounds?.width || !start.current) return undefined
    const x = cell.x + Math.round((pointer.x - bounds.left - start.current.x) / (bounds.width / columns))
    const y = cell.y + Math.round((pointer.y - bounds.top - start.current.y) / rowHeight)
    return { ...cell, x, y }
  }

  function save() {
    void run(async () => {
      try {
        const result = await client.updateDashboard(record.value.id, { ...record.value.definition, layout: [...cells] }, record.etag)
        onChange(result)
        onSaved()
      } catch (failure) {
        if (failure instanceof WrongformApiError && failure.code === 'conflict.stale') setStale(true)
        throw failure
      }
    })
  }

  function title(id: string) {
    const widgets: readonly { readonly id: string; readonly type: string; readonly config?: unknown }[] = record.value.definition.widgets
    const widget = widgets.find(item => item.id === id)
    if (widget?.type === 'analytics/funnel') return t('dashboards.funnel')
    if (widget?.type === 'analytics/trend') return t('dashboards.trend')
    if (widget?.type === 'analytics/distribution') return t('dashboards.distribution')
    if (widget?.type === 'analytics/workflow') return t('dashboards.workflow')
    if (widget?.type === 'analytics/saved-view') return t('dashboards.savedView')
    if (widget?.type === 'analytics/ask') return t('dashboards.pinnedQuestion')
    const config = widget?.config
    const metric = config && typeof config === 'object' && 'metric' in config ? config.metric : undefined
    return metric === 'views' || metric === 'starts' || metric === 'submissions' ? t(metricLabels[metric]) : t('dashboards.card')
  }

  return <Dialog.Content className="grid gap-4 [inline-size:min(56rem,calc(100%-2rem))]!" onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (busy) event.preventDefault() }}>
    <Dialog.Title>{t('dashboards.editLayout')}</Dialog.Title>
    <Dialog.Description id={instructions}>{t('dashboards.layoutInstructions')}</Dialog.Description>
    <DragProvider animation={false} autoScroll accessibility={false}
      onDragStart={({ draggable, position }) => {
        const bounds = grid.current?.getBoundingClientRect()
        if (bounds) start.current = { x: position.x - bounds.left, y: position.y - bounds.top }
        select(draggable.id)
      }}
      onDragMove={({ draggable, position }) => {
        const target = placement(draggable.id, position)
        setPreview(target && target.y + target.h <= extent && fitsGrid(cells, target, target.widgetId) ? target : undefined)
      }}
      onDragEnd={({ draggable, position, dropped }) => {
        const target = placement(draggable.id, position)
        start.current = null
        setPreview(undefined)
        if (target && dropped) update(target)
      }}
      onDragCancel={() => { start.current = null; setPreview(undefined) }}>
      <GridSurface extent={extent} register={register}>
        {cells.map((cell, index) => <GridCard key={cell.widgetId} cell={cell} number={index + 1} title={title(cell.widgetId)}
          instructions={instructions} selected={selectedId === cell.widgetId} disabled={busy}
          select={() => select(cell.widgetId)} update={update} />)}
        {preview && <div aria-hidden="true" style={gridPosition(preview)}
          className="pointer-events-none relative z-1 m-0.5 rounded-lg border-2 border-dashed border-(--wf-color-primary) bg-(--wf-color-primary)/10" />}
      </GridSurface>
    </DragProvider>
    {selected && <div role="group" aria-label={t('dashboards.resizeCard')} className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={busy} onClick={() => update({ ...selected, w: selected.w - 1 })}>{t('dashboards.narrowCard')}</Button>
      <Button variant="secondary" disabled={busy} onClick={() => update({ ...selected, w: selected.w + 1 })}>{t('dashboards.widenCard')}</Button>
      <Button variant="secondary" disabled={busy} onClick={() => update({ ...selected, h: selected.h - 1 })}>{t('dashboards.shortenCard')}</Button>
      <Button variant="secondary" disabled={busy} onClick={() => update({ ...selected, h: selected.h + 1 })}>{t('dashboards.extendCard')}</Button>
    </div>}
    <p role="status" className="m-0 min-h-5 text-sm text-(--wf-color-muted)">{status}</p>
    <RequestError error={error} />
    <footer className="flex flex-wrap justify-end gap-2">
      {stale && <Button variant="secondary" disabled={busy} onClick={() => void run(async () => onChange(await client.dashboard(record.value.id)))}>
        {t('dashboards.reload')}
      </Button>}
      <Dialog.Close asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
      <Button disabled={!changed || busy || stale} onClick={save}>{t('dashboards.saveLayout')}</Button>
    </footer>
  </Dialog.Content>
}

export function EditDashboardLayout({ record, onChange }: EditorProps) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  if (!record.value.definition.layout.length) return null
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('dashboards.editLayout')}</Button></Dialog.Trigger>
    {open && <LayoutDialog key={record.etag} record={record} onChange={onChange} onSaved={() => setOpen(false)} />}
  </Dialog.Root>
}
