import { useSortable } from '@oxog/dragkit/react'
import { GripIcon, IconButton } from '@wrongform/ui'

export function BlockRow({ id, label, detail, selected, drag, choose }: {
  readonly id: string; readonly label: string; readonly detail: string; readonly selected: boolean
  readonly drag: string; readonly choose: () => void
}) {
  const { setNodeRef, isDragging, isOver, listeners } = useSortable({ id, handle: '[data-pdf-drag]' })
  return <li ref={setNodeRef} className="flex items-center gap-1 rounded-xl border border-transparent bg-(--wf-color-background) px-1
    data-[selected=true]:border-indigo-300 data-[selected=true]:bg-indigo-50 dark:data-[selected=true]:bg-indigo-950
    data-[over=true]:border-indigo-500 data-[dragging=true]:opacity-60"
    data-selected={selected} data-dragging={isDragging} data-over={isOver && !isDragging}>
    <IconButton label={drag} {...listeners} data-pdf-drag={id} className="shrink-0 touch-none"><GripIcon width={16} height={16} /></IconButton>
    <button type="button" className="grid min-w-0 flex-1 cursor-pointer appearance-none gap-0.5 rounded-lg border-0
      bg-transparent px-2 py-2 text-start [font-family:inherit] text-inherit focus-visible:outline-2 focus-visible:outline-offset-0
      focus-visible:outline-(--wf-color-primary)"
      aria-pressed={selected} onClick={choose}>
      <span className="truncate text-sm font-semibold">{label}</span>
      {detail && <span className="truncate text-xs text-(--wf-color-muted)">{detail}</span>}
    </button>
  </li>
}
