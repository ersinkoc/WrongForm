import type { PageId } from '@wrongform/builder-core'
import { FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, CheckIcon, ChevronEndIcon } from '@wrongform/ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import styles from './builder.module.css'

interface FlowPosition {
  readonly engine: FormViewProps['engine']
  readonly pageId: PageId
  readonly outcome?: 'blocked' | 'invalid' | 'passed'
}

function keepPositionUntilClick(event: PointerEvent<HTMLButtonElement>) {
  // Blurring a field can insert an error and move the button before pointerup.
  if (event.isPrimary && event.button === 0) event.preventDefault()
}

export function PreviewFlow({ schema, engine, t, ...view }: Omit<FormViewProps, 'mode' | 'pageId'>) {
  const first = useMemo(() => {
    const state = engine.getState().pages
    return schema.pages.find(page => state.get(page.id)?.visible)?.id
  }, [schema, engine])
  const [position, setPosition] = useState<FlowPosition | null>(null)
  const active = position?.engine === engine ? position : null
  const pageId = active?.pageId ?? first
  const index = schema.pages.findIndex(page => page.id === pageId)
  const step = useRef<HTMLParagraphElement>(null)
  const previous = useRef(pageId)
  const wizard = schema.settings.mode === 'wizard'

  useEffect(() => {
    if (previous.current !== pageId) step.current?.focus()
    previous.current = pageId
  }, [pageId])

  if (!pageId) return <p role="status">{t('builder.previewNoVisiblePages')}</p>
  if (active?.outcome === 'passed') return <p className={styles.checkEmpty} role="status">
    <CheckIcon width={19} height={19} />{t('builder.previewPassed')}
  </p>

  return <div className="grid min-w-0 gap-4">
    {wizard && <p className={styles.flowStep} ref={step} tabIndex={-1}>{t('builder.page', { number: index + 1 })}</p>}
    <FormView {...view} schema={schema} engine={engine} t={t} mode="fill" pageId={pageId} />
    <div className={styles.flowActions}>
      {wizard && schema.settings.wizard?.allowBack !== false && <Button variant="secondary" disabled={pageId === first}
        onPointerDown={keepPositionUntilClick} onClick={event => {
        event.currentTarget.focus({ preventScroll: true })
        const destination = engine.previousPage()
        if (destination) setPosition({ engine, pageId: destination })
      }}>{t('builder.previewBack')}</Button>}
      <Button onPointerDown={keepPositionUntilClick} onClick={event => {
        event.currentTarget.focus({ preventScroll: true })
        const destination = engine.nextPage()
        if (destination === '$submit') {
          setPosition({ engine, pageId, outcome: engine.collectSubmission().success ? 'passed' : 'invalid' })
        } else {
          setPosition({ engine, pageId: destination, ...(destination === pageId && { outcome: 'blocked' }) })
        }
      }}>{t(wizard ? 'builder.previewContinue' : 'builder.previewSubmit')}<ChevronEndIcon width={16} height={16} /></Button>
    </div>
    {active?.outcome && <p role="alert" className="text-sm text-(--wf-color-danger)">
      {t(active.outcome === 'blocked' ? 'builder.previewBlocked' : 'builder.previewInvalid')}
    </p>}
  </div>
}
