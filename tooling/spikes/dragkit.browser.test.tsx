import { keyboardSensor, nestedSortable } from '@oxog/dragkit/plugins'
import { DragProvider, SortableContext, useSortable, useSortableContext } from '@oxog/dragkit/react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

function Item({ id, children }: { id: string; children?: ReactNode }) {
  const { setNodeRef, attributes, listeners, index } = useSortable({ id })
  const { strategy, containerId } = useSortableContext()
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} data-strategy={strategy} data-container={containerId}>
      {id}:{index}
      {children}
    </div>
  )
}

test('React registers nested contexts and exposes grid strategy and focusable handles', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const started = vi.fn()
  try {
    root.render(
      <DragProvider animation={false} onDragStart={started}>
        <SortableContext id="page" items={['section', 'outside']} strategy="grid">
          <Item id="section">
            <SortableContext id="inside" items={['one', 'two']}>
              <Item id="one" /><Item id="two" />
            </SortableContext>
          </Item>
          <Item id="outside" />
        </SortableContext>
      </DragProvider>,
    )
    const inside = await vi.waitFor(() => {
      const item = host.querySelector<HTMLElement>('[data-sortable-id=two]')
      if (!item) throw new Error('Nested sortable never mounted')
      return item
    })
    expect(inside.textContent).toBe('two:1')
    expect(inside.dataset.container).toBe('inside')
    expect(host.querySelector('[data-sortable-id=outside]')?.getAttribute('data-strategy')).toBe('grid')
    expect(inside.tabIndex).toBe(0)
    expect(inside.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))).toBe(false)
    expect(started).not.toHaveBeenCalled()
    expect(keyboardSensor).toBeTypeOf('function')
    expect(nestedSortable).toBeTypeOf('function')
  } finally {
    root.unmount()
    host.remove()
  }
})
