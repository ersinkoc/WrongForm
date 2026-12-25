import type { FormViewProps } from '@wrongform/renderer'
import { createRespondentClient } from '@wrongform/sdk/respondent'
import type { RespondentAnalyticsEvent } from '@wrongform/sdk'
import { useEffect, useMemo } from 'react'
import type { DraftSession } from './draft-runtime.js'
import type { PublishedForm } from './published-form.js'

type AnalyticsEvent = RespondentAnalyticsEvent
type PageId = Extract<AnalyticsEvent, { kind: 'page_enter' }>['pageId']
type ValidationEvent = Extract<AnalyticsEvent, { kind: 'validation_error' }>
type ObserveFocus = NonNullable<FormViewProps['observeFieldFocus']>

const maxBatch = 32
const flushDelayMs = 1_500
const maxDurationMs = 86_400_000

export function createRespondentAnalytics(
  send: (events: readonly AnalyticsEvent[], keepalive: boolean) => Promise<void>,
  restricted: boolean,
  now = () => performance.now(),
) {
  const events: AnalyticsEvent[] = []
  const focus = new WeakMap<HTMLElement, number>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let page: { id: PageId; opened: number } | undefined
  let lastPage: PageId | undefined
  let viewed = false
  let started = false
  let completed = false
  let departed = false

  function flush(keepalive = false) {
    clearTimeout(timer)
    timer = undefined
    if (events.length) void send(events.splice(0, maxBatch), keepalive).catch(() => {})
  }

  function record(event: AnalyticsEvent, keepalive = false) {
    if (restricted && event.kind !== 'view' && event.kind !== 'submit') return
    events.push(event)
    if (events.length === maxBatch) flush(keepalive)
    else timer ??= setTimeout(flush, flushDelayMs)
  }

  function view() {
    if (viewed) return
    viewed = true
    record({ kind: 'view' })
  }

  const elapsed = (opened: number) => Math.min(maxDurationMs, Math.max(0, Math.round(now() - opened)))

  function selectPage(id: PageId | undefined, keepalive = false) {
    if (completed) return
    view()
    if (restricted || page?.id === id) return
    if (page) record({ kind: 'page_leave', pageId: page.id, durationMs: elapsed(page.opened) }, keepalive)
    page = id === undefined ? undefined : { id, opened: now() }
    if (id !== undefined) {
      lastPage = id
      record({ kind: 'page_enter', pageId: id })
    }
  }

  function interact() {
    if (started || completed) return
    view()
    started = true
    record({ kind: 'start' })
  }

  const observeFocus: ObserveFocus = ({ node, pageId, element, focused, hadError }) => {
    if (completed || restricted || node.sensitive || node.analytics?.exclude) return
    if (focused) {
      interact()
      selectPage(pageId)
      focus.set(element, now())
      record({ kind: 'field_focus', nodeId: node.id })
    } else {
      const opened = focus.get(element)
      if (opened === undefined) return
      focus.delete(element)
      record({ kind: 'field_blur', nodeId: node.id, durationMs: elapsed(opened), hadError })
    }
  }

  return {
    restricted,
    open(initial: PageId | undefined) {
      view()
      if (!lastPage) selectPage(initial)
    },
    interact,
    selectPage,
    observeFocus,
    validation(nodeId: ValidationEvent['nodeId'], code: ValidationEvent['code']) {
      if (!completed) record({ kind: 'validation_error', nodeId, code })
    },
    submit() {
      if (completed) return
      selectPage(undefined, true)
      completed = true
      record({ kind: 'submit' }, true)
      flush(true)
    },
    exit(persisted: boolean) {
      if (!persisted && !completed && !departed) {
        departed = true
        selectPage(undefined, true)
        if (lastPage) record({ kind: 'abandon', pageId: lastPage }, true)
      }
      flush(true)
    },
    flush,
  }
}

export function privacyRestricted() {
  return ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl === true)
    || navigator.doNotTrack === '1' || ('doNotTrack' in window && window.doNotTrack === '1')
}

export function useRespondentAnalytics(form: PublishedForm, { id, token }: DraftSession) {
  const { engine, schema } = form
  const enabled = form.bootstrap.analyticsEnabled === true && schema.settings.analytics.enabled && !form.hasUnavailableFields
  const analytics = useMemo(() => {
    if (!enabled) return
    const client = createRespondentClient()
    return createRespondentAnalytics((events, keepalive) => client.recordAnalytics(id, token, events, keepalive), privacyRestricted())
  }, [enabled, id, token])

  useEffect(() => {
    if (!analytics) return
    analytics.open(schema.settings.mode === 'single' ? engine.getNavigation().current : undefined)
    const hide = ({ persisted }: PageTransitionEvent) => analytics.exit(persisted)
    window.addEventListener('pagehide', hide)
    return () => {
      window.removeEventListener('pagehide', hide)
      analytics.flush(true)
    }
  }, [analytics, engine, schema.settings.mode])

  useEffect(() => {
    if (!analytics || analytics.restricted) return
    const activeIssues = new Map<string, ValidationEvent['code']>()
    const nodesById = new Map(Object.entries(schema.nodes))
    return engine.subscribe(({ nodes, values }) => {
      if (nodes.length === 0) return
      if (values.length > 0) {
        for (const instance of nodes) activeIssues.delete(instance)
        return
      }
      const { nodes: states } = engine.getState()
      for (const instance of nodes) {
        const node = nodesById.get(instance.split('@', 1)[0] ?? '')
        if (node?.kind !== 'field' || node.sensitive || node.analytics?.exclude) continue
        const issues = states.get(instance)?.issues
        if (!issues?.length) {
          activeIssues.delete(instance)
          continue
        }
        const code = issues.some(issue => issue.code === 'core.required') ? 'core.required' : 'invalid'
        if (activeIssues.get(instance) === code) continue
        activeIssues.set(instance, code)
        analytics.validation(node.id, code)
      }
    })
  }, [analytics, engine, schema])
  return analytics
}
