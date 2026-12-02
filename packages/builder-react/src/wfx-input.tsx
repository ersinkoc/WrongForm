import { Textarea } from '@wrongform/ui'
import { lazy, Suspense, useCallback, useRef } from 'react'
import type { ComponentProps, RefObject } from 'react'
import styles from './wfx-input.module.css'

const Highlight = lazy(() => import('./wfx-highlight.js').catch(() => ({ default: () => null })))

export function WfxInput({ highlight, value, rows = 4, ref: input, ...control }: Omit<ComponentProps<typeof Textarea>, 'className' | 'ref' | 'onScroll'> & {
  readonly highlight: boolean
  readonly value: string
  readonly ref: RefObject<HTMLTextAreaElement | null>
}) {
  const ink = useRef<HTMLDivElement>(null)
  const syncScroll = useCallback(() => {
    const control = input.current
    const layer = ink.current
    if (!control || !layer) return
    layer.style.setProperty('--wfx-scroll-x', `${control.scrollLeft}px`)
    layer.style.setProperty('--wfx-scroll-y', `${control.scrollTop}px`)
  }, [input])

  return <div dir="ltr" className={styles.editor}>
    {highlight && <div ref={ink} aria-hidden="true" data-wfx-ink className={styles.ink}>
      <Suspense fallback={null}><Highlight value={value} syncScroll={syncScroll} /></Suspense>
    </div>}
    <Textarea {...control} ref={input} value={value} rows={rows} wrap="off" spellCheck={false} autoCorrect="off" autoCapitalize="off"
      className={styles.input} onScroll={syncScroll} />
  </div>
}
