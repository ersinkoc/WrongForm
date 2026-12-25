import { createRespondentClient, WrongformApiError } from '@wrongform/sdk/respondent'
import type { RecoverableRespondentPaymentIntent, RespondentSubmissionInput, RespondentSubmissionReceipt } from '@wrongform/sdk'
import type { FormViewProps } from '@wrongform/renderer'
import { useEffect, useMemo, useRef, useState } from 'react'
import { captureDraft } from './draft-snapshot.js'
import type { DraftSession } from './draft-runtime.js'
import type { PublishedForm } from './published-form.js'

type FormIssue = NonNullable<FormViewProps['submissionIssues']>[number]
type ValuePath = FormIssue['path']

type SubmissionState =
  | { kind: 'ready' | 'pending' }
  | { kind: 'issues'; issues: readonly FormIssue[] }
  | { kind: 'failed'; message: string }
  | { kind: 'checkoutPending'; attempt: Attempt; id: string; token: string }
  | { kind: 'accepted'; receipt: RespondentSubmissionReceipt }

interface Attempt {
  readonly fingerprint: string
  readonly key: string
  readonly input: RespondentSubmissionInput
}

type Checkout = Omit<RecoverableRespondentPaymentIntent, 'client'> & {
  readonly client: Exclude<RecoverableRespondentPaymentIntent['client'], { kind: 'secret' }>
}

function attemptKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function overlaps(first: ValuePath, second: ValuePath): boolean {
  const count = Math.min(first.length, second.length)
  return count > 0 && first.slice(0, count).every((part, index) => second[index] === part)
}

function failureMessage(error: unknown): string {
  if (!(error instanceof WrongformApiError)) return 'submit.failed'
  if (error.status === 401) return 'submit.sessionExpired'
  if (error.status === 410) return 'submit.closed'
  if (error.status === 429) return 'submit.rateLimited'
  if (error.code === 'validation.submission_identity') return 'submit.verifyContact'
  if (error.code === 'conflict.submission_identity') return 'submit.duplicate'
  if (error.code === 'conflict.time_limit') return 'time.expired.block'
  if (error.code === 'conflict.submission_limit') return 'submit.closed'
  if (error.code === 'quota.submissions') return 'submit.monthlyLimit'
  return 'submit.failed'
}

export function useFormSubmission(form: PublishedForm, { id, token }: DraftSession, hooks: {
  readonly accepted?: (() => void) | undefined
  /** Lets the server see the last page change before it checks the time limits. */
  readonly prepare?: (() => Promise<void>) | undefined
  readonly questionMs?: (() => Record<string, number>) | undefined
  /** The time is up, so pages that were never opened do not hold back the response. The server checks their required questions. */
  readonly timeUp?: boolean
} = {}) {
  const [state, setState] = useState<SubmissionState>({ kind: 'ready' })
  const [reservation, setReservation] = useState<{ readonly sessionId: string; readonly checkout: Checkout; readonly correcting: boolean }>()
  const currentReservation = reservation?.sessionId === id ? reservation : undefined
  const checkout = currentReservation?.checkout
  const correctingPayment = currentReservation?.correcting === true
  const pendingCheckout = state.kind === 'checkoutPending' && state.id === id && state.token === token ? state : undefined
  const controller = useRef<AbortController | null>(null)
  const previous = useRef<Attempt | undefined>(undefined)
  const honeypot = useRef<HTMLInputElement>(null)
  const client = useMemo(() => createRespondentClient(), [])
  const { engine } = form

  useEffect(() => () => { controller.current?.abort() }, [id, token])
  useEffect(() => engine.subscribe(({ values }) => {
    if (!values.length) return
    setState(current => {
      if (current.kind === 'checkoutPending') return { kind: 'ready' }
      if (current.kind !== 'issues') return current
      const issues = current.issues.filter(issue => !values.some(path => overlaps(issue.path, path)))
      if (issues.length === current.issues.length) return current
      return issues.length ? { kind: 'issues', issues } : { kind: 'ready' }
    })
  }), [engine])

  function reportIssues(issues: readonly FormIssue[]) {
    if (currentReservation && !currentReservation.correcting) setReservation({ ...currentReservation, correcting: true })
    setState({ kind: 'issues', issues })
    return issues[0]?.path
  }

  async function prepareCheckout(attempt: Attempt, active: AbortController): Promise<ValuePath | undefined> {
    try {
      const payment = await client.createOrRecoverPaymentIntent(id, token, attempt.input.values, active.signal)
      if (active.signal.aborted) return
      if (payment.client.kind === 'secret') {
        setState({ kind: 'failed', message: 'payment.unavailable' })
        return
      }
      setReservation({ sessionId: id, checkout: { ...payment, client: payment.client }, correcting: false })
      setState({ kind: 'ready' })
    } catch (failure) {
      if (active.signal.aborted) return
      if (failure instanceof WrongformApiError) {
        if (failure.issues.length > 0) return reportIssues(failure.issues)
        if (failure.code === 'conflict.payment_pending') {
          setState({ kind: 'checkoutPending', attempt, id, token })
          return
        }
        if (failure.code === 'conflict.payment_unavailable') {
          setState({ kind: 'failed', message: 'payment.reconciliation' })
          return
        }
        if (failure.status === 503) {
          setState({ kind: 'failed', message: 'payment.unavailable' })
          return
        }
      }
      setState({ kind: 'failed', message: failureMessage(failure) })
    }
  }

  async function send(): Promise<ValuePath | undefined> {
    if (controller.current || state.kind === 'accepted' || form.hasUnavailableFields) return
    const checked = engine.collectSubmission()
    if (!checked.success && !(hooks.timeUp && checked.error.every(issue => issue.code === 'core.page_unvisited'))) return reportIssues(checked.error)

    const active = new AbortController()
    controller.current = active
    setState({ kind: 'pending' })
    try {
      await hooks.prepare?.()
      const current = {
        values: captureDraft(engine).values,
        visitedPages: engine.getNavigation().history,
        ...(checkout && { paymentIntentId: checkout.paymentIntentId }),
        ...(form.schema.settings.antiAbuse.honeypot && { honeypot: honeypot.current?.value ?? '' }),
      }
      const fingerprint = JSON.stringify(current)
      const attempt = previous.current?.fingerprint === fingerprint ? previous.current : {
        fingerprint, key: attemptKey(), input: {
          ...current, clientDurationMs: Math.max(0, Date.now() - Date.parse(form.bootstrap.session.nowAnchor)),
          ...(hooks.questionMs && { questionMs: hooks.questionMs() }),
        },
      }
      previous.current = attempt
      if (pendingCheckout?.attempt === attempt) return await prepareCheckout(attempt, active)
      const receipt = await client.submit(id, token, attempt.input, attempt.key, active.signal)
      if (!active.signal.aborted) {
        hooks.accepted?.()
        setState({ kind: 'accepted', receipt })
      }
    } catch (error) {
      if (active.signal.aborted) return
      const attempted = previous.current
      if (error instanceof WrongformApiError && error.code === 'payment.required' && attempted) {
        if (checkout) {
          setState({ kind: 'failed', message: 'payment.unconfirmed' })
          return
        }
        return await prepareCheckout(attempted, active)
      }
      if (error instanceof WrongformApiError && error.issues.length > 0) return reportIssues(error.issues)
      setState({ kind: 'failed', message: failureMessage(error) })
    } finally {
      if (controller.current === active) controller.current = null
    }
  }

  function reviewAnswers() {
    setReservation(undefined)
    setState({ kind: 'ready' })
  }
  return { state, honeypot, send, checkout: correctingPayment ? undefined : checkout,
    correctingPayment, checkoutPending: pendingCheckout !== undefined, reviewAnswers }
}
