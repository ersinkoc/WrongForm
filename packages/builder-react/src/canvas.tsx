import { DragProvider, SortableContext, useDragKitContext, useDraggable, useDroppable, useSortable } from '@oxog/dragkit/react'
import type { BuilderField, Node, NodeId, PageId } from '@wrongform/builder-core'
import { FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import { GripIcon, IconButton } from '@wrongform/ui'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { FieldResize } from './field-resize.js'
import type { FieldSpan } from './field-resize.js'
import styles from './builder.module.css'

interface CanvasProps extends FormViewProps {
  readonly pageId: PageId
  readonly childrenIds: readonly NodeId[]
  readonly label: (node: Node) => string
  readonly edit: boolean
  readonly resize: (id: NodeId, span: FieldSpan) => void
  readonly multiplePages: boolean
}

const palettePrefix = 'palette:'
const pageTabPrefix = 'page-tab:'
const fieldDragId = (id: string) => palettePrefix + id
const pageDropId = (id: PageId) => `canvas:${id}`
export const pageTabDragId = (id: PageId) => pageTabPrefix + id
export const isPageTabDrag = (id: string | null) => id?.startsWith(pageTabPrefix) ?? false

export function CanvasDragProvider({ page, fields, add, move, movePage, moveFieldToPage, children }: {
  readonly page: { readonly id: PageId; readonly children: readonly NodeId[] } | undefined
  readonly fields: readonly BuilderField[]
  readonly add: (field: BuilderField, before?: NodeId) => void
  readonly move: (id: NodeId, target: NodeId) => void
  readonly movePage: (id: string, target: string) => void
  readonly moveFieldToPage: (id: NodeId, target: string) => void
  readonly children: ReactNode
}) {
  if (!page) return children
  return <DragProvider animation={false} autoScroll onDragEnd={({ draggable, droppable, dropped }) => {
    if (!dropped || !droppable || draggable.id === droppable.id) return
    if (isPageTabDrag(draggable.id)) {
      if (isPageTabDrag(droppable.id)) {
        movePage(draggable.id.slice(pageTabPrefix.length), droppable.id.slice(pageTabPrefix.length))
      }
      return
    }
    const target = page.children.find(id => id === droppable.id)
    if (draggable.id.startsWith(palettePrefix)) {
      const field = fields.find(item => fieldDragId(item.id) === draggable.id)
      if (field && (target || pageDropId(page.id) === droppable.id)) add(field, target)
    } else {
      const source = page.children.find(id => id === draggable.id)
      if (source && target) move(source, target)
      else if (source && isPageTabDrag(droppable.id)) moveFieldToPage(source, droppable.id.slice(pageTabPrefix.length))
    }
  }}>
    {children}
  </DragProvider>
}

export function CanvasPaper({ pageId, children }: { readonly pageId: PageId | undefined; readonly children: ReactNode }) {
  return pageId ? <PageDropZone pageId={pageId}>{children}</PageDropZone> : <div className={styles.paper}>{children}</div>
}

function PageDropZone({ pageId, children }: { readonly pageId: PageId; readonly children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: pageDropId(pageId), accept: source => source.id.startsWith(palettePrefix) })
  return <div ref={setNodeRef} className={styles.paper} data-page-drop-active={isOver || undefined}>{children}</div>
}

export function DraggableField({ id, label, instructions, children }: {
  readonly id: string
  readonly label: string
  readonly instructions: string
  readonly children: ReactNode
}) {
  const { setNodeRef, isDragging, listeners } = useDraggable({ id: fieldDragId(id), handle: '[data-palette-drag-handle]' })
  return <li ref={setNodeRef} className={styles.draggableField} data-dragging={isDragging || undefined}>
    {children}
    <IconButton {...listeners} label={label} title={label} aria-description={instructions} className={styles.dragHandle} data-palette-drag-handle>
      <GripIcon width={17} height={17} />
    </IconButton>
  </li>
}

export function DesignCanvas({ childrenIds, label, edit, resize, multiplePages, ...view }: CanvasProps) {
  const { items, roots } = useMemo(() => ({ items: [...childrenIds], roots: new Set(childrenIds) }), [childrenIds])
  const [draft, setDraft] = useState<{ readonly id: NodeId; readonly span: FieldSpan } | null>(null)
  if (!edit || !childrenIds.length) return <FormView {...view} />
  const selected = view.design?.selected
  return <SortableContext id={view.pageId} items={items} strategy="grid">
    <FormView {...view} design={{
      ...view.design,
      layoutFor: node => draft?.id === node.id ? { ...node.layout, span: draft.span } : undefined,
      renderHandles: node => selected?.size === 1 && selected.has(node.id) && roots.has(node.id)
        ? <FieldResize label={view.t('builder.resizeField', { field: label(node) })} span={draft?.id === node.id ? draft.span : node.layout.span}
          preview={span => {
            if (span === undefined) setDraft(current => current?.id === node.id ? null : current)
            else setDraft({ id: node.id, span })
          }}
          commit={span => resize(node.id, span)} t={view.t} />
        : undefined,
      renderFrame: (node, frame) => roots.has(node.id)
        ? <SortableCard id={node.id} withHandle={items.length > 1 || multiplePages} label={view.t('builder.moveField', { field: label(node) })}
          instructions={view.t('builder.moveInstructions')} frame={frame} />
        : frame(),
    }} />
  </SortableContext>
}

function SortableCard({ id, withHandle, label, instructions, frame }: {
  readonly id: NodeId
  readonly withHandle: boolean
  readonly label: string
  readonly instructions: string
  readonly frame: (handle?: ReactNode) => ReactNode
}) {
  const { setNodeRef, isDragging, isOver, listeners } = useSortable({ id, handle: '[data-drag-handle]' })
  const drag = useDragKitContext().activeDraggableId
  const insertBefore = drag?.startsWith(palettePrefix) ?? false
  const target = isOver && !isPageTabDrag(drag)
  return <div ref={setNodeRef} className={styles.sortableCard} data-dragging={isDragging || undefined}
    data-drop-target={target || undefined} data-insert-before={target && insertBefore || undefined}>
    {frame(withHandle && <IconButton {...listeners} label={label} title={label} aria-description={instructions} className={styles.dragHandle} data-drag-handle>
      <GripIcon width={17} height={17} />
    </IconButton>)}
  </div>
}
