import { SortableContext, useDragKitContext, useSortable } from '@oxog/dragkit/react'
import type { FormSchema, PageId } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, FileIcon, GripIcon, IconButton } from '@wrongform/ui'
import type { ReactNode } from 'react'
import { isNodeDrag, isPageTabDrag, pageTabDragId } from './canvas.js'
import styles from './builder.module.css'

export function PageStrip({ pages, selected, locale, defaultLocale = locale, choose, sortable = false, actions, t }: {
  readonly pages: FormSchema['pages']
  readonly selected: PageId | undefined
  readonly locale: string
  readonly defaultLocale?: string
  readonly choose: (id: PageId) => void
  readonly sortable?: boolean
  readonly actions?: ReactNode
  readonly t: FormViewProps['t']
}) {
  const tabs = pages.map((page, index) => {
    const title = (page.title?.[locale] ?? page.title?.[defaultLocale]) || t('builder.page', { number: index + 1 })
    const current = page.id === selected
    const button = <Button className={styles.pageTab} title={title} variant={current ? 'secondary' : 'ghost'}
      aria-current={current ? 'page' : undefined} onClick={() => choose(page.id)}>
      <FileIcon width={15} height={15} /><span>{title}</span>
    </Button>
    return sortable
      ? <SortablePage key={page.id} id={page.id} current={current} label={t('builder.movePage', { page: title })}
        instructions={t('builder.moveInstructions')}>{button}</SortablePage>
      : <div key={page.id} className={styles.pageItem}>{button}</div>
  })

  return <nav className={styles.pages} aria-label={t('builder.pages')}>
    {sortable ? <SortableContext id="page-strip" items={pages.map(page => pageTabDragId(page.id))} strategy="grid">
      {tabs}
    </SortableContext> : tabs}
    {actions}
  </nav>
}

function SortablePage({ id, current, label, instructions, children }: {
  readonly id: PageId
  readonly current: boolean
  readonly label: string
  readonly instructions: string
  readonly children: ReactNode
}) {
  const { setNodeRef, isDragging, isOver, listeners } = useSortable({ id: pageTabDragId(id), handle: '[data-page-drag-handle]' })
  const currentDrag = useDragKitContext().activeDraggableId
  const fieldTarget = !current && isNodeDrag(currentDrag)
  const target = isOver && !isDragging && (isPageTabDrag(currentDrag) || fieldTarget)
  return <div ref={setNodeRef} className={styles.pageItem} data-sortable-page data-dragging={isDragging || undefined}
    data-page-drop-target={target || undefined}>
    {children}
    <IconButton {...listeners} label={label} title={label} aria-description={instructions} className={styles.dragHandle} data-page-drag-handle={id}>
      <GripIcon width={16} height={16} />
    </IconButton>
  </div>
}
