import { DragProvider, SortableContext, useSortable } from '@oxog/dragkit/react'
import type { Node, NodeId, PageId } from '@wrongform/builder-core'
import { FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import { GripIcon, IconButton } from '@wrongform/ui'
import { useMemo } from 'react'
import type { ReactNode } from 'react'
import styles from './builder.module.css'

interface CanvasProps extends FormViewProps {
  readonly pageId: PageId
  readonly childrenIds: readonly NodeId[]
  readonly label: (node: Node) => string
  readonly move?: (id: NodeId, index: number) => void
}

export function DesignCanvas({ childrenIds, label, move, ...view }: CanvasProps) {
  const { items, roots } = useMemo(() => ({ items: [...childrenIds], roots: new Set(childrenIds) }), [childrenIds])
  if (!move || childrenIds.length < 2) return <FormView {...view} />
  return <DragProvider animation={false} autoScroll onDragEnd={({ draggable, droppable, dropped }) => {
    if (!dropped || !droppable || draggable.id === droppable.id) return
    const source = childrenIds.find(id => id === draggable.id)
    const target = childrenIds.findIndex(id => id === droppable.id)
    if (source && target >= 0) move(source, target)
  }}>
    <SortableContext id={view.pageId} items={items} strategy="grid">
      <FormView {...view} design={{ ...view.design, renderFrame: (node, frame) => roots.has(node.id)
        ? <SortableCard id={node.id} label={view.t('builder.moveField', { field: label(node) })}
          instructions={view.t('builder.moveInstructions')} frame={frame} />
        : frame() }} />
    </SortableContext>
  </DragProvider>
}

function SortableCard({ id, label, instructions, frame }: {
  readonly id: NodeId
  readonly label: string
  readonly instructions: string
  readonly frame: (handle: ReactNode) => ReactNode
}) {
  const { setNodeRef, isDragging, isOver, listeners } = useSortable({ id, handle: '[data-drag-handle]' })
  return <div ref={setNodeRef} className={styles.sortableCard} data-dragging={isDragging || undefined} data-drop-target={isOver || undefined}>
    {frame(<IconButton {...listeners} label={label} title={label} aria-description={instructions} className={styles.dragHandle} data-drag-handle>
      <GripIcon width={17} height={17} />
    </IconButton>)}
  </div>
}
