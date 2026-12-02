import { FormView, useEngineSnapshot } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import { Button } from '@wrongform/ui'
import { memo, useLayoutEffect, useRef, useState } from 'react'

type WizardView = Omit<FormViewProps, 'mode' | 'pageId' | 'pageIds'>
const WizardPage = memo(FormView)
const focusable = 'input:not([type="hidden"]):enabled, button:enabled, select:enabled, textarea:enabled, [contenteditable="true"], [tabindex]:not([aria-disabled="true"])'

function focusFirstInvalid(panel: HTMLElement | null): void {
  if (!panel) return
  for (const invalid of panel.querySelectorAll<HTMLElement>('[aria-invalid="true"]')) {
    const target = invalid.matches(focusable) ? invalid : invalid.querySelector<HTMLElement>(focusable)
    if (target?.getClientRects().length) {
      target.focus()
      return
    }
  }
  panel.focus()
}

function Progress({ view, current, pages }: {
  readonly view: WizardView
  readonly current: string | undefined
  readonly pages: readonly WizardView['schema']['pages'][number][]
}) {
  const { engine, schema, t } = view
  const index = pages.findIndex(page => page.id === current)
  const position = index + 1
  const progress = schema.settings.wizard?.progress ?? 'bar'
  if (index < 0 || progress === 'none') return null

  if (progress === 'bar') return <div className="grid gap-2">
    <span className="text-sm font-medium text-(--wf-color-muted)">{t('wizard.position', { step: position, total: pages.length })}</span>
    <progress className="wf-wizard-progress" aria-label={t('wizard.progress')} value={position} max={pages.length} />
  </div>

  return <ol aria-label={t('wizard.progress')} className="m-0 flex list-none flex-wrap gap-2 p-0 text-sm">
    {pages.map((page, step) => <li key={page.id} aria-current={page.id === current ? 'step' : undefined}
      className="max-w-full rounded-full border border-(--wf-color-border) px-3 py-1 font-medium wrap-anywhere text-(--wf-color-muted) aria-[current=step]:border-(--wf-color-primary) aria-[current=step]:bg-(--wf-color-primary) aria-[current=step]:text-(--wf-color-primary-contrast)">
      {page.title && engine.interpolate(page.title) || t('wizard.step', { step: step + 1 })}
    </li>)}
  </ol>
}

export function Wizard({ view, hasUnavailableFields }: { readonly view: WizardView; readonly hasUnavailableFields: boolean }) {
  const { engine, schema, t } = view
  const snapshot = useEngineSnapshot(engine)
  const { current, previous, next, history } = engine.getNavigation()
  const pages = schema.pages.filter(page => snapshot.pages.get(page.id)?.visible)
  const panel = useRef<HTMLDivElement>(null)
  const summaryHeading = useRef<HTMLHeadingElement>(null)
  const [summary, setSummary] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const [focus, setFocus] = useState<{ target: 'panel' | 'invalid' | 'summary' }>()
  useLayoutEffect(() => {
    if (focus?.target === 'invalid') focusFirstInvalid(panel.current)
    else if (focus?.target === 'summary') summaryHeading.current?.focus()
    else if (focus?.target === 'panel') panel.current?.focus()
  }, [focus])
  const canReview = schema.settings.wizard?.summaryPage && !hasUnavailableFields
  const showInvalid = !summary && invalid && [...snapshot.nodes.values()].some(node => node.issues.length > 0)
  const showBack = schema.settings.wizard?.allowBack !== false && (summary || previous !== null)
  const showNext = !summary && current && next !== null && (next !== '$submit' || canReview)

  function advance() {
    const target = engine.nextPage()
    if (target === current) {
      setInvalid(true)
      setFocus({ target: 'invalid' })
      return
    }
    setInvalid(false)
    if (target === '$submit') {
      if (canReview) {
        setSummary(true)
        setFocus({ target: 'summary' })
      }
    } else setFocus({ target: 'panel' })
  }

  function goBack() {
    if (summary) setSummary(false)
    else engine.previousPage()
    setInvalid(false)
    setFocus({ target: 'panel' })
  }

  return <>
    {!summary && <Progress view={view} pages={pages} current={current} />}
    <div className="grid min-w-0 gap-4 rounded-[var(--wf-tenant-radius,1rem)] border border-(--wf-color-border) bg-(--wf-color-surface) p-4 shadow-sm sm:gap-6 sm:p-7">
      {summary ? <div className="grid gap-5">
        <h2 ref={summaryHeading} tabIndex={-1} className="m-0 text-xl font-semibold">{t('wizard.summary')}</h2>
        <WizardPage {...view} mode="readonly" pageIds={history} />
      </div> : <div ref={panel} tabIndex={-1}>
        {current ? <WizardPage {...view} mode="fill" pageId={current} /> : <p role="status">{t('wizard.empty')}</p>}
      </div>}
      {showInvalid && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('wizard.invalid')}</p>}
      {!summary && current && next === null && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('wizard.stalled')}</p>}
      {(showBack || showNext) &&
        <div className="flex flex-wrap items-center gap-2 border-t border-(--wf-color-border) pt-4">
          {showBack && <Button variant="secondary" onMouseDown={event => { event.preventDefault() }} onClick={goBack}>
            {t(summary ? 'wizard.return' : 'wizard.back')}
          </Button>}
          {showNext && <Button className="ms-auto" onMouseDown={event => { event.preventDefault() }} onClick={advance}>
            {t(next === '$submit' ? 'wizard.answers' : 'wizard.next')}
          </Button>}
        </div>}
    </div>
  </>
}
