import { FormView, useEngineSnapshot } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import { Button } from '@wrongform/ui'
import { memo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { focusFirstInvalid } from './focus-field.js'

type WizardView = Omit<FormViewProps, 'mode' | 'pageId' | 'pageIds'>
const WizardPage = memo(FormView)
type PageId = WizardView['schema']['pages'][number]['id']
type IssuePath = NonNullable<FormViewProps['submissionIssues']>[number]['path']

function issuePage({ schema }: WizardView, path: IssuePath): PageId | undefined {
  const key = path[0]
  if (typeof key !== 'string') return
  const contains = (children: WizardView['schema']['pages'][number]['children']): boolean => children.some(id => {
    const node = schema.nodes[id]
    if (!node) return false
    return ('key' in node && node.key === key) || ('children' in node && contains(node.children))
  })
  return schema.pages.find(page => page.id === key || contains(page.children))?.id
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
    <progress className="wf-progress" aria-label={t('wizard.progress')} value={position} max={pages.length} />
  </div>

  return <ol aria-label={t('wizard.progress')} className="m-0 flex list-none flex-wrap gap-2 p-0 text-sm">
    {pages.map((page, step) => <li key={page.id} aria-current={page.id === current ? 'step' : undefined}
      className="max-w-full rounded-full border border-(--wf-color-border) px-3 py-1 font-medium wrap-anywhere text-(--wf-color-muted) aria-[current=step]:border-(--wf-color-primary) aria-[current=step]:bg-(--wf-color-primary) aria-[current=step]:text-(--wf-color-primary-contrast)">
      {page.title && engine.interpolate(page.title) || t('wizard.step', { step: step + 1 })}
    </li>)}
  </ol>
}

export function Wizard({ view, hasUnavailableFields, pending, submitLabel, onSubmit, onPageChange, renderCheckout, expiredPage, submitNow = false }: {
  readonly view: WizardView
  readonly hasUnavailableFields: boolean
  readonly pending: boolean
  readonly submitLabel: string
  readonly onSubmit: () => Promise<IssuePath | undefined>
  /** The page whose time is up. */
  readonly expiredPage?: PageId | undefined
  /** The time of the form is up and the answers must be sent as they are. */
  readonly submitNow?: boolean
  readonly onPageChange?: (page: PageId | undefined) => void
  readonly renderCheckout?: (send: () => void) => ReactNode
}) {
  const { engine, schema, t } = view
  const snapshot = useEngineSnapshot(engine)
  const { current, previous, next, history } = engine.getNavigation()
  const pages = schema.pages.filter(page => snapshot.pages.get(page.id)?.visible)
  const panel = useRef<HTMLDivElement>(null)
  const summaryHeading = useRef<HTMLHeadingElement>(null)
  const [summary, setSummary] = useState(false)
  const [repair, setRepair] = useState<PageId>()
  const displayed = repair ?? current
  useLayoutEffect(() => onPageChange?.(summary ? undefined : displayed), [displayed, onPageChange, summary])
  const [expired, setExpired] = useState<ReadonlySet<PageId>>(() => new Set())
  const [invalid, setInvalid] = useState(false)
  const [focus, setFocus] = useState<{ target: 'panel' | 'invalid' | 'summary' }>()
  useLayoutEffect(() => {
    if (focus?.target === 'invalid') focusFirstInvalid(panel.current)
    else if (focus?.target === 'summary') summaryHeading.current?.focus()
    else if (focus?.target === 'panel') panel.current?.focus()
  }, [focus])
  const canReview = schema.settings.wizard?.summaryPage && !hasUnavailableFields
  const showInvalid = !summary && invalid && [...snapshot.nodes.values()].some(node => node.issues.length > 0)
  const showBack = repair === undefined && schema.settings.wizard?.allowBack !== false && (summary ? current === undefined || !expired.has(current) : previous !== null && history.slice(0, -1).some(page => !expired.has(page)))
  const showNext = !summary && displayed && (repair !== undefined || (next !== null && (next !== '$submit' || canReview)))
  const showSubmit = !hasUnavailableFields && (summary || (repair === undefined && displayed && next === '$submit' && !canReview))

  function advance() {
    if (submitNow && displayed) {
      const failed = engine.validate({ page: displayed }).length > 0
      setInvalid(failed)
      if (failed) setFocus({ target: 'invalid' })
      else {
        setRepair(undefined)
        void send()
      }
      return
    }
    if (repair) {
      if (engine.validate({ page: repair }).length) {
        setInvalid(true)
        setFocus({ target: 'invalid' })
      } else {
        setRepair(undefined)
        setInvalid(false)
        setFocus({ target: 'panel' })
      }
      return
    }
    if (current && schema.settings.wizard?.validateOnNext && engine.validate({ page: current }).length) {
      setInvalid(true)
      setFocus({ target: 'invalid' })
      return
    }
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

  async function send() {
    const path = await onSubmit()
    if (!path) return
    setSummary(false)
    const page = issuePage(view, path)
    if (page && (expired.has(page) || page === expiredPage)) setRepair(page)
    else if (page && snapshot.pages.get(page)?.visible && page !== engine.getNavigation().current) {
      engine.enterPage(page)
      if (engine.getNavigation().current !== page) setRepair(page)
    }
    setFocus({ target: 'invalid' })
  }

  const leavePage = useEffectEvent(() => {
    if (!displayed) return
    setExpired(previous => new Set(previous).add(displayed))
    if (submitNow) return
    if (engine.nextPage() === '$submit') {
      if (canReview) setSummary(true)
      else void send()
    }
    setInvalid(false)
    setFocus({ target: canReview && next === '$submit' ? 'summary' : 'panel' })
  })
  const leaving = displayed === expiredPage && !pending && repair === undefined && !summary && renderCheckout === undefined && displayed !== undefined && !expired.has(displayed)
  useEffect(() => { if (leaving) leavePage() }, [leaving, displayed])
  const sendNow = useEffectEvent(() => { if (!pending && !renderCheckout && !hasUnavailableFields) void send() })
  useEffect(() => { if (submitNow) sendNow() }, [submitNow])

  function goBack() {
    if (summary) setSummary(false)
    else {
      let page = engine.previousPage()
      while (page && expired.has(page)) page = engine.previousPage()
    }
    setInvalid(false)
    setFocus({ target: 'panel' })
  }

  const formContent = <>
    {!summary && <Progress view={view} pages={pages} current={displayed} />}
    <div aria-busy={pending} className="grid min-w-0 gap-4 rounded-[var(--wf-tenant-radius,1rem)] border border-(--wf-color-border) bg-(--wf-color-surface) p-4 shadow-sm sm:gap-6 sm:p-7">
      {summary ? <div inert={pending} className="grid gap-5">
        <h2 ref={summaryHeading} tabIndex={-1} className="m-0 text-xl font-semibold">{t('wizard.summary')}</h2>
        <WizardPage {...view} mode="readonly" pageIds={history} />
      </div> : <div ref={panel} tabIndex={-1} inert={pending}>
        {displayed ? <WizardPage {...view} mode="fill" pageId={displayed} /> : <p role="status">{t('wizard.empty')}</p>}
      </div>}
      {showInvalid && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('wizard.invalid')}</p>}
      {!summary && current && next === null && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('wizard.stalled')}</p>}
      {(showBack || showNext || showSubmit) &&
        <div className="flex flex-wrap items-center gap-2 border-t border-(--wf-color-border) pt-4">
          {showBack && <Button variant="secondary" disabled={pending} onMouseDown={event => { event.preventDefault() }} onClick={goBack}>
            {t(summary ? 'wizard.return' : 'wizard.back')}
          </Button>}
          {showNext && <Button className="ms-auto" disabled={pending} onMouseDown={event => { event.preventDefault() }} onClick={advance}>
            {t(!repair && next === '$submit' ? 'wizard.answers' : 'wizard.next')}
          </Button>}
          {showSubmit && <Button className="ms-auto" disabled={pending} onClick={() => { void send() }}>
            {submitLabel}
          </Button>}
        </div>}
    </div>
  </>
  return <>
    <div hidden={renderCheckout !== undefined}>{formContent}</div>
    {renderCheckout?.(() => { void send() })}
  </>
}
