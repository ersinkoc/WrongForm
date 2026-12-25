import { createRespondentClient, WrongformApiError } from '@wrongform/sdk/respondent'
import type { FormSchema, RespondentTimeLeft } from '@wrongform/sdk'
import type { FormViewProps } from '@wrongform/renderer'
import { defaultTimeWarnings, pageTimeLimits } from '@wrongform/renderer'
import { useEffect, useRef, useState } from 'react'
import type { DraftSession } from './draft-runtime.js'
import type { PublishedForm } from './published-form.js'

type PageId = FormSchema['pages'][number]['id']
type Page = PageId | null

/** Reports every page change in order, so that the server sees a page even when the connection drops for a while. */
export function createClockQueue(send: (page: Page) => Promise<RespondentTimeLeft>, synced: (page: Page, left: RespondentTimeLeft) => void, retryMs = 5_000) {
  const pending: Page[] = []
  let running: Promise<void> | undefined
  let stopped = false
  let wake = () => {}

  async function drain() {
    while (pending.length && !stopped) {
      const page = pending[0] ?? null
      try {
        const left = await send(page)
        pending.shift()
        if (!pending.length && !stopped) synced(page, left)
      } catch (error) {
        if (error instanceof WrongformApiError && error.status >= 400 && error.status < 500 && error.status !== 429) pending.shift()
        else if (!stopped) await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, retryMs)
          wake = () => { clearTimeout(timer); resolve() }
        })
      }
    }
    running = undefined
  }
  return {
    visit(page: Page) {
      pending.push(page)
      if (running) wake()
      else running = drain()
    },
    /** Waits briefly: a slow clock request must not hold back the response. */
    async flush(timeoutMs = 3_000) {
      if (running) await Promise.race([running, new Promise(resolve => setTimeout(resolve, timeoutMs))])
    },
    stop() { stopped = true; wake() },
  }
}

interface Deadlines { readonly form?: number; readonly page?: { readonly id: PageId; readonly at: number } }

/** The browser only displays the time. A changed computer clock does not move these deadlines, and the server checks them again. */
export function useTimeLimits({ schema, hasUnavailableFields }: PublishedForm, { id, token }: DraftSession, page: PageId | undefined, open: boolean) {
  const limit = schema.settings.timing?.limitSeconds
  const pageLimits = pageTimeLimits(schema)
  const enabled = open && !hasUnavailableFields && (limit !== undefined || pageLimits.size > 0)
  const queue = useRef<ReturnType<typeof createClockQueue> | undefined>(undefined)
  const [deadlines, setDeadlines] = useState<Deadlines>({})
  const [now, setNow] = useState(() => performance.now())
  const current = page ?? null
  const latest = useRef<Page>(current)
  const pageLimit = page && pageLimits.get(page)

  useEffect(() => {
    if (!enabled) return
    const client = createRespondentClient()
    const clock = createClockQueue(shown => client.readClock(id, token, shown), (shown, { formMs, pageMs }) => {
      const received = performance.now()
      setNow(received)
      setDeadlines({ ...(formMs !== null && { form: received + formMs }), ...(shown && pageMs !== null && { page: { id: shown, at: received + pageMs } }) })
    })
    queue.current = clock
    let wall = Date.now()
    const timer = setInterval(() => {
      const gap = Date.now() - wall
      wall = Date.now()
      setNow(performance.now())
      // The monotonic clock can stop while the device sleeps.
      if (gap > 3_000) clock.visit(latest.current)
    }, 250)
    const visible = () => { if (document.visibilityState === 'visible') clock.visit(latest.current) }
    document.addEventListener('visibilitychange', visible)
    return () => {
      clock.stop()
      queue.current = undefined
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [enabled, id, token])

  useEffect(() => {
    latest.current = current
    if (!enabled) return
    const opened = performance.now()
    // Until the server answers, show the full time instead of no time.
    setDeadlines(({ form = limit === undefined ? undefined : opened + limit * 1_000 }) => ({
      ...(form !== undefined && { form }), ...(current && pageLimit !== undefined && { page: { id: current, at: opened + pageLimit * 1_000 } }),
    }))
    queue.current?.visit(current)
  }, [enabled, current, limit, pageLimit, id, token])

  const formLeft = enabled && deadlines.form !== undefined ? Math.max(0, deadlines.form - now) : undefined
  const pageLeft = enabled && deadlines.page && deadlines.page.id === page ? Math.max(0, deadlines.page.at - now) : undefined
  return { formLeft, pageLeft, formExpired: formLeft === 0, expiredPage: pageLeft === 0 ? page : undefined, flush: async () => { await queue.current?.flush() } }
}

function clockText(ms: number) {
  const total = Math.ceil(ms / 1_000)
  const [hours, minutes, seconds] = [Math.floor(total / 3_600), Math.floor(total / 60) % 60, total % 60]
  return [...(hours ? [hours] : []), hours ? String(minutes).padStart(2, '0') : minutes, String(seconds).padStart(2, '0')].join(':')
}

function warning(left: number | undefined, limit: number | undefined, thresholds: readonly number[]) {
  if (!left || limit === undefined) return
  return thresholds.filter(threshold => threshold < limit && left <= threshold * 1_000).sort((first, second) => first - second)[0]
}

export function TimeLeft({ schema, page, formLeft, pageLeft, t }: Pick<ReturnType<typeof useTimeLimits>, 'formLeft' | 'pageLeft'> & {
  readonly schema: FormSchema
  readonly page: PageId | undefined
  readonly t: FormViewProps['t']
}) {
  if (formLeft === undefined && pageLeft === undefined) return null
  const { timing } = schema.settings
  const thresholds = timing?.warnAt ?? defaultTimeWarnings
  const clocks = [['form', formLeft, timing?.limitSeconds], ['page', pageLeft, page && pageTimeLimits(schema).get(page)]] as const
  return <div className="sticky top-0 z-10 grid gap-1 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) px-4 py-3 text-sm shadow-sm">
    {clocks.map(([kind, left]) => left !== undefined && <p key={kind} className="m-0 flex flex-wrap justify-between gap-2">
      <span id={`wf-time-${kind}`}>{t(`time.${kind}`)}</span>
      <span role="timer" aria-labelledby={`wf-time-${kind}`} className="font-semibold tabular-nums">{clockText(left)}</span>
    </p>)}
    <div role="status" className="font-medium text-(--wf-color-danger)">
      {clocks.map(([kind, left, limit]) => {
        const seconds = warning(left, limit, thresholds)
        return seconds !== undefined && <p key={kind} className="m-0">{t(`time.warning.${kind}`, { seconds })}</p>
      })}
    </div>
  </div>
}

function questionsOf(schema: FormSchema, children: FormSchema['pages'][number]['children']): FormSchema['nodes'][keyof FormSchema['nodes']][] {
  return children.flatMap(id => {
    const node = schema.nodes[id]
    if (!node) return []
    return node.kind === 'section' ? questionsOf(schema, node.children) : node.kind === 'display' ? [] : [node]
  })
}

type ObserveFocus = NonNullable<FormViewProps['observeFieldFocus']>

/** Adds up the time from the first focus on a question until another question or page takes over. Hidden tabs do not count. */
export function createQuestionTimer(schema: FormSchema, now = () => performance.now()) {
  const spent = new Map<string, number>()
  let active: string | undefined
  let since: number | undefined
  function settle() {
    if (active !== undefined && since !== undefined) spent.set(active, (spent.get(active) ?? 0) + now() - since)
    since = undefined
  }
  function start(id: string | undefined) {
    settle()
    active = id
    since = id === undefined ? undefined : now()
  }
  const observe: ObserveFocus = ({ node, focused }) => { if (focused && node.id !== active) start(node.id) }
  return {
    observe,
    /** A page with a single question is timed from the moment it opens. */
    openPage(id: PageId | undefined) {
      const questions = questionsOf(schema, schema.pages.find(page => page.id === id)?.children ?? [])
      const [only] = questions
      start(questions.length === 1 && only?.kind === 'field' && !only.sensitive && !only.analytics?.exclude ? only.id : undefined)
    },
    visibility(visible: boolean) {
      if (!visible) settle()
      else if (active !== undefined) since ??= now()
    },
    read(): Record<string, number> {
      settle()
      if (active !== undefined) since = now()
      return Object.fromEntries([...spent].map(([id, ms]) => [id, Math.max(0, Math.round(ms))]))
    },
  }
}
