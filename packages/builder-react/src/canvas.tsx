import { DragProvider, useDragKitContext, useDraggable, useDroppable } from '@oxog/dragkit/react'
import { nodeDropPosition, paletteEntries } from '@wrongform/builder-core'
import type { BuilderField, FormSchema, Node, NodeDropTarget, NodeId, PageId } from '@wrongform/builder-core'
import { FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import { GripIcon, IconButton } from '@wrongform/ui'
import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { FieldResize } from './field-resize.js'
import type { FieldSpan } from './field-resize.js'
import styles from './builder.module.css'

interface CanvasProps extends FormViewProps {
  readonly pageId: PageId
  readonly nodes: readonly Node[]
  readonly label: (node: Node) => string
  readonly edit: boolean
  readonly resize: (id: NodeId, span: FieldSpan) => void
  readonly multiplePages: boolean
}

const palettePrefix = 'palette:'
const pageTabPrefix = 'page-tab:'
const outlinePrefix = 'outline:'
const fieldDragId = (id: string) => palettePrefix + id
const pageDropId = (id: PageId) => `canvas:${id}`
const pageEndDropId = (id: PageId) => `canvas-end:${id}`
const sectionDropId = (id: NodeId) => `section:${id}`
export const outlineDropId = (id: NodeId | PageId) => outlinePrefix + id
export const outlineSectionDropId = (id: NodeId) => `outline-section:${id}`
export const pageTabDragId = (id: PageId) => pageTabPrefix + id
export const isPageTabDrag = (id: string | null) => id?.startsWith(pageTabPrefix) ?? false
const isNodeId = (id: string): id is NodeId => id.startsWith('nd_')
function nodeDragId(id: string): NodeId | undefined {
  const key = id.startsWith(outlinePrefix) ? id.slice(outlinePrefix.length) : id
  if (isNodeId(key)) return key
}
export const isNodeDrag = (id: string | null) => id !== null && nodeDragId(id) !== undefined

export function acceptsNodeDrop(schema: FormSchema, target: NodeDropTarget, source: string, allowPalette = false): boolean {
  if (allowPalette && source.startsWith(palettePrefix)) return true
  const id = nodeDragId(source)
  const moving = id === undefined ? undefined : schema.nodes[id]
  return moving !== undefined && nodeDropPosition(schema, target, moving.id) !== undefined
}

export function CanvasDragProvider({ page, pages, nodes, fields, add, move, movePage, children }: {
  readonly page: PageId | undefined
  readonly pages: readonly PageId[]
  readonly nodes: readonly Node[]
  readonly fields: readonly BuilderField[]
  readonly add: (field: BuilderField, target: NodeDropTarget) => void
  readonly move: (id: NodeId, target: NodeDropTarget, focusOutline?: boolean) => void
  readonly movePage: (id: string, target: string) => void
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
    const anchor = nodes.find(node => node.id === nodeDragId(droppable.id))
    const section = nodes.find(node => 'children' in node &&
      [sectionDropId(node.id), outlineSectionDropId(node.id)].includes(droppable.id))
    const pageTarget = pages.find(id => page !== id && pageTabDragId(id) === droppable.id)
    const currentPage = [pageDropId(page), pageEndDropId(page), outlineDropId(page)].includes(droppable.id)
    const target: NodeDropTarget | undefined = anchor ? { anchor: anchor.id } : section ? { container: { node: section.id } }
      : currentPage ? { container: { page } }
        : pageTarget ? { container: { page: pageTarget } } : undefined
    if (!target) return
    if (draggable.id.startsWith(palettePrefix)) {
      const field = paletteEntries(fields).find(item => fieldDragId(item.key) === draggable.id)
      if (field && !pageTarget) add(field, target)
    } else {
      const source = nodes.find(node => node.id === nodeDragId(draggable.id))
      if (source) move(source.id, target, droppable.id.startsWith(outlinePrefix) || droppable.id.startsWith('outline-section:'))
    }
  }}>
    {children}
  </DragProvider>
}

export function CanvasPaper({ pageId, roots, children, t }: {
  readonly pageId: PageId | undefined
  readonly roots: readonly NodeId[]
  readonly children: ReactNode
  readonly t: CanvasProps['t']
}) {
  return pageId ? <PageDropZone pageId={pageId} roots={roots} label={t('builder.dropOnPage')}>{children}</PageDropZone>
    : <div className={styles.paper}>{children}</div>
}

function PageDropZone({ pageId, roots, label, children }: {
  readonly pageId: PageId
  readonly roots: readonly NodeId[]
  readonly label: string
  readonly children: ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id: pageDropId(pageId), accept: source => source.id.startsWith(palettePrefix) })
  return <div ref={setNodeRef} className={styles.paper} data-page-drop-active={isOver || undefined}>
    {children}
    {!!roots.length && <ContainerDropZone id={pageEndDropId(pageId)} label={label} accept={source => {
      const id = nodeDragId(source)
      return id !== undefined && !roots.includes(id)
    }} />}
  </div>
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

export function DesignCanvas({ nodes, label, edit, resize, multiplePages, ...view }: CanvasProps) {
  const ids = useMemo(() => new Set(nodes.map(({ id }) => id)), [nodes])
  const [draft, setDraft] = useState<{ readonly id: NodeId; readonly span: FieldSpan } | null>(null)
  if (!edit || !ids.size) return <FormView {...view} />
  const accepts = (target: NodeDropTarget, source: string) => acceptsNodeDrop(view.schema, target, source, true)
  const selected = view.design?.selected
  return <FormView {...view} design={{
    ...view.design,
    layoutFor: node => draft?.id === node.id ? { ...node.layout, span: draft.span } : undefined,
    renderHandles: node => selected?.size === 1 && selected.has(node.id) && ids.has(node.id)
      ? <FieldResize label={view.t('builder.resizeField', { field: label(node) })} span={draft?.id === node.id ? draft.span : node.layout.span}
        preview={span => {
          if (span === undefined) setDraft(current => current?.id === node.id ? null : current)
          else setDraft({ id: node.id, span })
        }}
        commit={span => resize(node.id, span)} t={view.t} />
      : undefined,
    renderContainerEnd: node => <ContainerDropZone id={sectionDropId(node.id)}
      label={view.t('builder.dropInSection', { section: label(node) })} accept={source => accepts({ container: { node: node.id } }, source)} />,
    renderFrame: (node, frame) => ids.has(node.id)
      ? <NodeDragCard id={node.id} container={'children' in node} withHandle={ids.size > 1 || multiplePages}
        label={view.t('builder.moveField', { field: label(node) })} accept={source => accepts({ anchor: node.id }, source)}
        instructions={view.t('builder.moveInstructions')} frame={frame} />
      : frame(),
  }} />
}

export function ContainerDropZone({ id, label, accept }: { readonly id: string; readonly label: string; readonly accept: (id: string) => boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id, accept: source => accept(source.id) })
  const source = useDragKitContext().activeDraggableId
  const active = source !== null && accept(source)
  return <div ref={setNodeRef} className={styles.containerDrop} data-container-drop={id}
    data-drop-active={active || undefined} data-drop-over={isOver || undefined}>
    {active && label}
  </div>
}

export function NodeDragCard({ id, container = false, withHandle, label, accept, instructions, frame }: {
  readonly id: string
  readonly container?: boolean
  readonly withHandle: boolean
  readonly label: string
  readonly accept: (id: string) => boolean
  readonly instructions: string
  readonly frame: (handle?: ReactNode) => ReactNode
}) {
  const { setNodeRef, isDragging, listeners } = useDraggable({ id, handle: '[data-drag-handle]', disabled: !withHandle })
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id, accept: source => accept(source.id) })
  const attach = useCallback((node: HTMLDivElement | null) => {
    setNodeRef(node)
    if (!container) setDropRef(node)
  }, [container, setNodeRef, setDropRef])
  const drag = useDragKitContext().activeDraggableId
  const insertBefore = drag?.startsWith(palettePrefix) ?? false
  const target = isOver && !isPageTabDrag(drag)
  return <div ref={attach} className={styles.sortableCard} data-dragging={isDragging || undefined}
    data-drop-target={target || undefined} data-insert-before={target && insertBefore || undefined}>
    {frame(withHandle && <IconButton {...listeners} label={label} title={label} aria-description={instructions} className={styles.dragHandle} data-drag-handle>
      <GripIcon width={17} height={17} />
    </IconButton>)}
    {container && <div ref={setDropRef} className={styles.containerAnchor} aria-hidden="true" />}
  </div>
}
