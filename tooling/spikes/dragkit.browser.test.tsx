import { keyboardSensor, nestedSortable } from '@oxog/dragkit/plugins'
import { DragProvider, SortableContext, useSortable, useSortableContext } from '@oxog/dragkit/react'
import type { CSSProperties, ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'

function Item({ id, children, style }: { id: string; children?: ReactNode; style?: CSSProperties }) {
  const { setNodeRef, attributes, listeners, index, isOver } = useSortable({ id, data: { label: id } })
  const { strategy, containerId } = useSortableContext()
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} style={{ minHeight: 40, ...style }}
      data-strategy={strategy} data-container={containerId} data-over={isOver}>
      {id}:{index}
      {children}
    </div>
  )
}

test('React keyboard dragging moves across grid axes and nested containers, retains focus and cancels', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const started = vi.fn()
  const ended = vi.fn()
  const cancelled = vi.fn()
  try {
    root.render(
      <DragProvider animation={false} onDragStart={started} onDragEnd={ended} onDragCancel={cancelled}>
        <SortableContext id="page" items={['first', 'second', 'section', 'outside']} strategy="grid">
          <div style={{ display: 'grid', gridTemplateColumns: '120px 120px', alignItems: 'start', gap: 12 }}>
            <Item id="first" />
            <Item id="second" />
            <Item id="section">
              <SortableContext id="inside" items={['inside-item']}>
                <Item id="inside-item" />
              </SortableContext>
            </Item>
            <Item id="outside" style={{ minHeight: 72 }} />
          </div>
        </SortableContext>
      </DragProvider>,
    )
    const item = (id: string) => {
      const found = host.querySelector<HTMLElement>(`[data-sortable-id="${id}"]`)
      if (!found) throw new Error('Sortable never mounted')
      return found
    }
    const inside = await vi.waitFor(() => {
      const item = host.querySelector<HTMLElement>('[data-sortable-id=inside-item]')
      if (!item) throw new Error('Nested sortable never mounted')
      return item
    })
    expect(inside.dataset.container).toBe('inside')
    expect(inside.tabIndex).toBe(0)
    item('first').focus()
    await userEvent.keyboard(' {ArrowRight}')
    expect(started).toHaveBeenCalledWith(expect.objectContaining({ draggable: expect.objectContaining({ id: 'first' }) }))
    await vi.waitFor(() => expect(item('second').dataset.over).toBe('true'))
    await userEvent.keyboard('{ArrowDown}')
    await vi.waitFor(() => expect(item('outside').dataset.over).toBe('true'))
    expect(document.activeElement).toBe(item('first'))
    await userEvent.keyboard(' ')
    expect(ended).toHaveBeenCalledWith(expect.objectContaining({ dropped: true, droppable: expect.objectContaining({ id: 'outside' }) }))
    inside.focus()
    await userEvent.keyboard(' {ArrowRight}')
    await vi.waitFor(() => expect(item('outside').dataset.over).toBe('true'))
    await userEvent.keyboard('{Escape}')
    expect(cancelled).toHaveBeenCalledWith(expect.objectContaining({ reason: 'escape', draggable: expect.objectContaining({ id: 'inside-item' }) }))
    expect(ended).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(inside)
    await userEvent.keyboard(' {ArrowRight} ')
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({
      draggable: expect.objectContaining({ data: expect.objectContaining({ sortable: { containerId: 'inside', index: 0 } }) }),
      droppable: expect.objectContaining({ data: expect.objectContaining({ sortable: { containerId: 'page', index: 3 } }) }),
    }))
    expect(keyboardSensor).toBeTypeOf('function')
    expect(nestedSortable).toBeTypeOf('function')
  } finally {
    root.unmount()
    host.remove()
  }
})

test('keyboard events belong to the focused provider even when item IDs are reused', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const started = [vi.fn(), vi.fn()]
  try {
    root.render(started.map((handler, index) => <DragProvider key={index} onDragStart={handler}>
      <SortableContext id="list" items={['same-id']}><Item id="same-id" /></SortableContext>
    </DragProvider>))
    const [first, second] = await vi.waitFor(() => {
      const items = [...host.querySelectorAll<HTMLElement>('[data-sortable-id]')]
      expect(items).toHaveLength(2)
      return items
    })
    first?.focus()
    await userEvent.keyboard(' {Escape}')
    expect(started[0]).toHaveBeenCalledOnce()
    expect(started[1]).not.toHaveBeenCalled()
    second?.focus()
    await userEvent.keyboard(' {Escape}')
    expect(started[0]).toHaveBeenCalledOnce()
    expect(started[1]).toHaveBeenCalledOnce()
  } finally { root.unmount(); host.remove() }
})
