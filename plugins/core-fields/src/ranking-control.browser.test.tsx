import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { RankingControl } from './ranking-control.js'
import { rankingField } from './types/ranking.js'

const state = { visible: true, enabled: true, readonly: false, required: true, value: null, issues: [] }
const options = [
  { value: 'speed', label: { en: 'Speed' } }, { value: 'price', label: { en: 'Price' } }, { value: 'support', label: { en: 'Support' } },
]
const t = (key: string, params?: Readonly<Record<string, unknown>>) => [key.replace('form.ranking', ''), ...Object.values(params ?? {})].join(' ')

function mount(settings: object = {}, initial: string[] | null = null, mode: 'fill' | 'readonly' = 'fill') {
  const props = rankingField.propsSchema.parse({ options, ...settings })
  const changed = vi.fn<(value: string[] | null) => void>()
  const blurred = vi.fn()
  function Sample() {
    const [value, setValue] = useState(initial)
    return <main>
      <p id="rank-label">Priorities</p>
      <RankingControl state={state} mode={mode} locale="en" t={t} onBlur={blurred} props={props} value={value}
        onChange={next => { setValue(next); changed(next) }}
        ids={{ input: 'rank', label: 'rank-label', description: 'rank-help', error: 'rank-error' }}
        uploads={{ async upload(): Promise<never> { throw new Error('No file field') } }} dataSource={async () => []}
        node={{ id: 'nd_01', kind: 'field', type: 'core-fields/ranking', typeVersion: 1, props, layout: { span: 12 }, key: 'rank' }} />
      <button type="button">Next field</button>
    </main>
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<Sample />))
  return { host, changed, blurred, close() { root.unmount(); host.remove() } }
}

interface TouchSession { send(method: 'Input.dispatchTouchEvent', params: { type: string; touchPoints: { x: number; y: number }[] }): Promise<unknown> }

const handle = (label: string) => page.getByRole('button', { name: `Handle ${label}`, exact: true })
const center = (element: Element) => {
  const box = element.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

test('ranks options from the keyboard, announces each step and keeps focus', async () => {
  const { changed, blurred, close } = mount()
  try {
    await expect.element(page.getByRole('group', { name: 'Priorities' })).toHaveAccessibleDescription('Hint 0 3')
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('button', { name: 'Add Price', exact: true })).toHaveFocus()
    await userEvent.keyboard('{Enter}{Enter}')
    expect(changed).toHaveBeenLastCalledWith(['speed', 'price', 'support'])
    await expect.element(handle('Support')).toHaveFocus()

    await userEvent.keyboard(' ')
    await expect.element(page.getByRole('status')).toHaveTextContent('Picked Support 3 3')
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}')
    expect(changed).toHaveBeenLastCalledWith(['support', 'speed', 'price'])
    await expect.element(page.getByRole('status')).toHaveTextContent('Moved Support 1 3')
    await expect.element(handle('Support')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(changed).toHaveBeenLastCalledWith(['speed', 'price', 'support'])
    await expect.element(handle('Support')).toHaveFocus()
    changed.mockClear()
    await userEvent.keyboard('{ArrowUp}')
    expect(changed).not.toHaveBeenCalled()
    await userEvent.keyboard(' {ArrowUp} ')
    await expect.element(page.getByRole('status')).toHaveTextContent('Dropped Support 2 3')
    expect(changed).toHaveBeenLastCalledWith(['speed', 'support', 'price'])
    expect(blurred).not.toHaveBeenCalled()
    await page.getByRole('button', { name: 'Next field' }).click()
    expect(blurred).toHaveBeenCalledOnce()
  } finally { close() }
})

test('reorders by mouse, by touch and with single clicks', async () => {
  const { host, changed, close } = mount({}, ['speed', 'price', 'support'])
  try {
    await userEvent.dragAndDrop(handle('Speed'), handle('Support'))
    expect(changed).toHaveBeenLastCalledWith(['price', 'support', 'speed'])

    const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0, width: innerWidth }
    const scale = frame.width / innerWidth
    const from = center(handle('Speed').element())
    const to = center(handle('Price').element())
    const session = cdp() as unknown as TouchSession
    const touch = (type: string, y?: number) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: y === undefined ? [] : [{ x: frame.left + from.x * scale, y: frame.top + y * scale }],
    })
    await touch('touchStart', from.y)
    await touch('touchMove', (from.y + to.y) / 2)
    await touch('touchMove', to.y - 4)
    await touch('touchEnd')
    await expect.poll(() => changed.mock.lastCall?.[0]).toEqual(['speed', 'price', 'support'])

    await page.getByRole('button', { name: 'MoveDown Speed', exact: true }).click()
    expect(changed).toHaveBeenLastCalledWith(['price', 'speed', 'support'])
    await page.getByRole('button', { name: 'Remove Price', exact: true }).click()
    expect(changed).toHaveBeenLastCalledWith(['speed', 'support'])
    await expect.element(page.getByRole('button', { name: 'Add Price', exact: true })).toHaveFocus()
    for (const button of host.querySelectorAll('[role="group"] button')) {
      const box = button.getBoundingClientRect()
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
    }
  } finally { close() }
})

test('drops at the release position when the pointer moves and lifts before the next render', async () => {
  const { changed, close } = mount({}, ['speed', 'price', 'support'])
  try {
    const speed = handle('Speed').element()
    const { x, y } = center(speed)
    const last = center(handle('Support').element()).y + 4
    const send = (type: string, clientY: number) => speed.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, clientX: x, clientY,
    }))
    send('pointerdown', y)
    await expect.poll(() => getComputedStyle(speed).cursor).toBe('grabbing')
    send('pointermove', last)
    send('pointerup', last)
    expect(changed).toHaveBeenLastCalledWith(['price', 'support', 'speed'])
  } finally { close() }
})

test('stops at the last available rank and offers no controls in a read-only answer', async () => {
  const limited = mount({ maxRank: 1 })
  try {
    await page.getByRole('button', { name: 'Add Price', exact: true }).click()
    expect(limited.changed).toHaveBeenLastCalledWith(['price'])
    await expect.element(page.getByRole('button', { name: 'Add Speed', exact: true })).toBeDisabled()
  } finally { limited.close() }
  const readonly = mount({ maxRank: 1 }, ['support'], 'readonly')
  try {
    expect(readonly.host.querySelectorAll('[role="group"] button')).toHaveLength(0)
    await expect.element(page.getByRole('list', { name: 'Ranked' })).toHaveTextContent('1. Support')
  } finally { readonly.close() }
})
