import { DragProvider, SortableContext, useDroppable } from '@oxog/dragkit/react'
import { Button } from '@wrongform/ui'
import type { DesignedBlock } from '../model.js'
import { BlockRow } from './block-row.js'
import type { ColumnPosition } from './column-moves.js'

interface ColumnBoardProps {
  readonly columns: readonly DesignedBlock[][]
  readonly identify: (block: DesignedBlock) => string
  readonly name: (block: DesignedBlock) => string
  readonly describe: (block: DesignedBlock) => string
  readonly move: (from: ColumnPosition, to: ColumnPosition) => void
  readonly open: (position: ColumnPosition) => void
  readonly copy: { readonly column: string; readonly drag: string; readonly drop: string }
}

function EndDrop({ id, label, accepts }: { readonly id: string; readonly label: string; readonly accepts: (source: string) => boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id, accept: item => accepts(item.id) })
  return <div ref={setNodeRef} data-over={isOver} className="grid min-h-12 flex-1 place-content-center rounded-lg border border-dashed
    border-(--wf-color-border) px-2 text-center text-xs text-(--wf-color-muted) data-[over=true]:border-indigo-500
    data-[over=true]:bg-indigo-50 dark:data-[over=true]:bg-indigo-950">
    {label}
  </div>
}

export function ColumnBoard({ columns, identify, name, describe, move, open, copy }: ColumnBoardProps) {
  const ids = columns.map(group => group.map(identify))
  const blocks = new Map<string, ColumnPosition>()
  const targets = new Map<string, ColumnPosition>()
  ids.forEach((items, column) => {
    items.forEach((id, index) => blocks.set(id, { column, index }))
    targets.set(`column-${column}-end`, { column, index: items.length })
  })
  return <DragProvider animation={false} autoScroll onDragEnd={({ draggable, droppable, dropped }) => {
    if (!dropped || !droppable) return
    const from = blocks.get(draggable.id)
    const to = blocks.get(droppable.id) ?? targets.get(droppable.id)
    if (from && to) move(from, to)
  }}>
    <div className="grid auto-cols-[minmax(9rem,1fr)] grid-flow-col gap-2 overflow-x-auto pb-2">
      {columns.map((group, column) => {
        const current = ids[column] ?? []
        const title = `${copy.column} ${column + 1}`
        return <section aria-label={title} className="flex min-w-0 flex-col gap-2 rounded-xl border border-(--wf-color-control-border)/60 p-2" key={column}>
          <Button variant="ghost" className="justify-start" onClick={() => open({ column, index: 0 })}>{title}</Button>
          {group.length > 0 && <SortableContext id={`column-${column}`} items={current} strategy="vertical">
            <ul className="m-0 grid list-none gap-1 p-0">
              {group.map((block, index) => {
                const id = current[index]
                const label = name(block)
                if (!id) return null
                return <BlockRow id={id} label={label} detail={describe(block)} selected={false} drag={copy.drag + ' ' + label}
                  choose={() => open({ column, index })} key={id} />
              })}
            </ul>
          </SortableContext>}
          <EndDrop id={`column-${column}-end`} label={copy.drop} accepts={source => blocks.has(source)} />
        </section>
      })}
    </div>
  </DragProvider>
}
