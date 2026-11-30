import { keyboardSensor, nestedSortable } from '@oxog/dragkit/plugins'
import { DragProvider, SortableContext, useSortable, useSortableContext } from '@oxog/dragkit/react'
import type { CSSProperties, ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { cdp, userEvent } from 'vitest/browser'

function Item({ id, children, style, preview = false }: { id: string; children?: ReactNode; style?: CSSProperties; preview?: boolean }) {
  const { setNodeRef, attributes, listeners, index, isOver, transform } = useSortable({ id, data: { label: id } })
  const { strategy, containerId } = useSortableContext()
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} style={{ minHeight: 40,
      ...(preview && transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : {}), ...style }}
      data-strategy={strategy} data-container={containerId} data-over={isOver}>
      {id}:{index}
      {children}
    </div>
  )
}

async function mouse(type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', rect: DOMRect, offsetY = rect.height / 2) {
  const frame = window.frameElement?.getBoundingClientRect()
  await cdp().send('Input.dispatchMouseEvent', {
    type,
    x: (frame?.left ?? 0) + rect.left + rect.width / 2,
    y: (frame?.top ?? 0) + rect.top + offsetY,
    button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: type === 'mouseReleased' ? 0 : 1,
    clickCount: 1,
  })
}

function mountFixture(children: ReactNode) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  root.render(children)
  return {
    item: (id: string) => {
      const element = host.querySelector<HTMLElement>(`[data-draggable-id="${id}"]`)
      if (!element) throw new Error(`Sortable ${id} never registered`)
      return element
    },
    close: () => { root.unmount(); host.remove() },
  }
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

test('trusted pointer dragging enters and leaves a nested sortable container', async () => {
  const started = vi.fn()
  const ended = vi.fn()
  const { item, close } = mountFixture(
    <DragProvider animation={false} onDragStart={started} onDragEnd={ended}>
      <SortableContext id="page" items={['outside', 'section']}>
        <div style={{ width: 220 }}>
          <Item id="outside" />
          <Item id="section" style={{ padding: 18 }}>
            <SortableContext id="inside" items={['child']}>
              <Item id="child" />
            </SortableContext>
          </Item>
        </div>
      </SortableContext>
    </DragProvider>,
  )
  try {
    const outside = (await vi.waitFor(() => item('outside'))).getBoundingClientRect()
    const inside = item('child').getBoundingClientRect()
    await mouse('mousePressed', outside)
    expect(started).toHaveBeenCalledWith(expect.objectContaining({
      originalEvent: expect.objectContaining({ isTrusted: true }),
    }))
    await mouse('mouseMoved', inside)
    await vi.waitFor(() => expect(item('child').dataset.over).toBe('true'))
    await mouse('mouseReleased', inside)
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({
      dropped: true,
      droppable: expect.objectContaining({ id: 'child', data: expect.objectContaining({ sortable: { containerId: 'inside', index: 0 } }) }),
    }))

    await mouse('mousePressed', inside)
    await mouse('mouseMoved', outside)
    await vi.waitFor(() => expect(item('outside').dataset.over).toBe('true'))
    await mouse('mouseReleased', outside)
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({
      dropped: true,
      draggable: expect.objectContaining({ id: 'child' }),
      droppable: expect.objectContaining({ id: 'outside', data: expect.objectContaining({ sortable: { containerId: 'page', index: 0 } }) }),
    }))

    await mouse('mousePressed', inside)
    await mouse('mouseReleased', inside)
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({ dropped: false, droppable: null }))

    const section = item('section').getBoundingClientRect()
    await mouse('mousePressed', section, 10)
    await mouse('mouseMoved', inside)
    await mouse('mouseReleased', inside)
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({
      dropped: false,
      draggable: expect.objectContaining({ id: 'section' }),
      droppable: null,
    }))
  } finally { close() }
})

test('grid preview moves items across both axes and keeps the original slot as the pointer target', async () => {
  const ended = vi.fn()
  const { item, close } = mountFixture(
    <DragProvider animation={false} onDragEnd={ended}>
      <SortableContext id="grid" items={['a', 'b', 'c', 'd']} strategy="grid">
        <div style={{ display: 'grid', gridTemplateColumns: '92px 120px', rowGap: 19, columnGap: 13 }}>
          <Item id="a" preview />
          <Item id="b" preview />
          <Item id="c" preview />
          <Item id="d" preview />
        </div>
      </SortableContext>
    </DragProvider>,
  )
  try {
    const a = (await vi.waitFor(() => item('a'))).getBoundingClientRect()
    const b = item('b').getBoundingClientRect()
    const c = item('c').getBoundingClientRect()
    await mouse('mousePressed', a)
    await mouse('mouseMoved', c)
    await vi.waitFor(() => {
      const shifted = item('c').getBoundingClientRect()
      expect(shifted.left).toBe(b.left)
      expect(shifted.top).toBe(b.top)
    })
    expect(item('b').getBoundingClientRect().left).toBe(a.left)
    await mouse('mouseMoved', c, c.height / 2 + 1)
    await mouse('mouseReleased', c)
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({
      dropped: true,
      droppable: expect.objectContaining({ id: 'c', data: expect.objectContaining({ sortable: { containerId: 'grid', index: 2 } }) }),
    }))
    await vi.waitFor(() => expect(item('c').getBoundingClientRect().top).toBe(c.top))
    expect(item('c').getBoundingClientRect().left).toBe(c.left)

    item('a').focus()
    await userEvent.keyboard(' {ArrowDown}')
    await vi.waitFor(() => expect(item('c').getBoundingClientRect().top).toBe(b.top))
    await userEvent.keyboard('{ArrowRight} ')
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({
      dropped: true,
      droppable: expect.objectContaining({ id: 'd' }),
    }))
  } finally { close() }
})
