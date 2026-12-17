import { WrongformApiError } from '@wrongform/sdk'
import type { AskAggregateResponse, DashboardAsk } from '@wrongform/sdk'
import { AggregateChart, Button, Dialog, Field, IconButton, Tabs, Textarea } from '@wrongform/ui'
import { CloseIcon, PulseIcon } from '@wrongform/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { RequestError, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import styles from './ask-panel.module.css'
import { PinAskResult } from './pin-ask-result.js'

export function AskPanel({ formId, workspaceId }: { readonly formId: string; readonly workspaceId?: string }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">
      <PulseIcon width={16} height={16} />{t('inbox.ask.title')}
    </Button></Dialog.Trigger>
    {open && <AskDialog formId={formId} {...(workspaceId && { workspaceId })} />}
  </Dialog.Root>
}

type AskState = { kind: 'idle' | 'loading' }
  | { kind: 'ready'; value: AskAggregateResponse }
  | { kind: 'error'; error: unknown }

function AskDialog({ formId, workspaceId }: { readonly formId: string; readonly workspaceId?: string }) {
  const { t } = useMessages()
  const api = useApi()
  const field = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [question, setQuestion] = useState('')
  const [state, setState] = useState<AskState>({ kind: 'idle' })
  const busy = state.kind === 'loading'
  const suggestions = [t('inbox.ask.byStatus'), t('inbox.ask.byWeek')]
  useEffect(() => () => pending.current?.abort(), [])

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setState({ kind: 'idle' })
    field.current?.focus()
  }

  async function ask() {
    const text = question.trim()
    if (!text || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setState({ kind: 'loading' })
    try {
      const value = await api.askAggregate(formId, { question: text }, controller.signal)
      if (!controller.signal.aborted) setState({ kind: 'ready', value })
    } catch (error) {
      if (!controller.signal.aborted) setState({ kind: 'error', error })
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }

  return <Dialog.Content className={styles.panel} onOpenAutoFocus={event => {
    event.preventDefault()
    field.current?.focus()
  }}>
    <header className="flex items-start gap-3 border-b border-(--wf-color-border) bg-(--wf-color-primary)/4 px-4 py-4 sm:px-6 sm:py-5">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--wf-color-primary)/12 text-(--wf-color-primary)" aria-hidden="true">
        <PulseIcon width={20} height={20} />
      </span>
      <div className="min-w-0 flex-1">
        <Dialog.Title>{t('inbox.ask.title')}</Dialog.Title>
        <Dialog.Description className="mt-1 text-sm">{t('inbox.ask.description')}</Dialog.Description>
      </div>
      <Dialog.Close asChild><IconButton variant="ghost" label={t('inbox.ask.close')}><CloseIcon width={18} height={18} /></IconButton></Dialog.Close>
    </header>
    <div className="grid min-w-0 gap-4 px-4 py-4 sm:px-6 sm:py-5">
      <form className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); void ask() }}>
        <Field label={t('inbox.ask.question')}>{control => <Textarea {...control} ref={field} rows={3}
          value={question} maxLength={4_000} disabled={busy} onChange={event => setQuestion(event.target.value)} />}</Field>
        {state.kind === 'idle' && <div className="flex flex-wrap gap-2">
          {suggestions.map(value => <Button key={value} type="button" variant="ghost" className="rounded-full border border-(--wf-color-border)" onClick={() => {
            setQuestion(value)
            field.current?.focus()
          }}>{value}</Button>)}
        </div>}
        <div className="flex items-center justify-between gap-3">
          {busy ? <span role="status" className="text-sm text-(--wf-color-muted)">{t('inbox.ask.loading')}</span> : <span />}
          {busy
            ? <Button type="button" variant="secondary" onClick={cancel}>{t('inbox.ask.cancel')}</Button>
            : <Button type="submit" disabled={!question.trim()}>{t('inbox.ask.submit')}</Button>}
        </div>
      </form>
      {state.kind === 'error' && <AskError error={state.error} />}
      {state.kind === 'ready' && <>
        <AskResult result={state.value} />
        {state.value.pin && <PinAskResult key={state.value.pin.ciphertext} formId={formId} pin={state.value.pin}
          {...(workspaceId && { workspaceId })} />}
      </>}
    </div>
  </Dialog.Content>
}

function AskError({ error }: { readonly error: unknown }) {
  const { t } = useMessages()
  if (error instanceof WrongformApiError) {
    switch (error.code) {
      case 'conflict.form_unpublished': return <p role="alert">{t('inbox.ask.publishFirst')}</p>
      case 'ai.provider_unavailable':
      case 'validation.ai_model_local_required': return <p role="alert">{t('inbox.ask.modelUnavailable')}</p>
      case 'validation.submission_aggregate':
      case 'validation.submission_query': return <p role="alert">{t('inbox.ask.unsupported')}</p>
      case 'quota.ai_tokens': return <p role="alert">{t('inbox.ask.quota')}</p>
      case 'conflict.stale': return <p role="alert">{t('inbox.ask.refresh')}</p>
    }
  }
  return <RequestError error={error} />
}

export function AskResult({ result }: { readonly result: AskAggregateResponse | DashboardAsk }) {
  const { t, locale } = useMessages()
  const { title, chart, columns, rows, suppressed } = result
  const numbers = new Intl.NumberFormat(locale, { maximumSignificantDigits: 15 })
  function formatCell(value: boolean | number | string | null | undefined) {
    if (typeof value === 'number') return numbers.format(value)
    if (typeof value === 'boolean') return t(value ? 'inbox.ask.yes' : 'inbox.ask.no')
    return value ?? t('inbox.ask.missing')
  }

  const dimensions = columns.filter(column => column.role === 'dimension')
  const measures = columns.filter(column => column.role === 'metric')
  const dimension = dimensions.length === 1 ? dimensions[0] : undefined
  const measure = measures.length === 1 ? measures[0] : undefined
  const points = dimension && measure ? rows.flatMap(row => {
    const value = row[measure.key]
    return typeof value === 'number' ? [{ label: formatCell(row[dimension.key]), value }] : []
  }) : []
  const hasChart = chart !== 'table' && points.length > 0 && points.length === rows.length &&
    (chart !== 'pie' || points.every(point => point.value >= 0) && points.some(point => point.value > 0))
  const table = <div className="max-w-full overflow-x-auto rounded-lg border border-(--wf-color-border)" tabIndex={0}
    role="region" aria-label={t('inbox.ask.tableScroll')}>
    <table aria-label={title} className="w-full border-collapse text-start text-sm">
      <thead className="bg-(--wf-color-primary)/5"><tr>{columns.map(column => <th scope="col" key={column.key}
        className="border-b border-(--wf-color-border) px-3 py-2 text-start font-semibold [overflow-wrap:anywhere]">{column.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index} className="border-b border-(--wf-color-border) last:border-b-0">
        {columns.map(column => <td key={column.key} className="px-3 py-2 tabular-nums [overflow-wrap:anywhere]">{formatCell(row[column.key])}</td>)}
      </tr>)}</tbody>
    </table>
  </div>

  return <section className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) px-3 py-3 sm:px-4 sm:py-4">
    <div className="grid min-w-0 gap-1">
      <h3 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{title}</h3>
      {'answer' in result && <p className="m-0 text-sm wrap-anywhere whitespace-pre-wrap text-(--wf-color-muted)" role="status">{result.answer}</p>}
    </div>
    {hasChart
      ? <Tabs.Root defaultValue="chart">
        <Tabs.List aria-label={t('inbox.ask.views')}>
          <Tabs.Trigger value="chart">{t('inbox.ask.chart')}</Tabs.Trigger>
          <Tabs.Trigger value="table">{t('inbox.ask.table')}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="chart"><AggregateChart kind={chart} title={title} points={points} formatNumber={numbers.format} /></Tabs.Content>
        <Tabs.Content value="table">{table}</Tabs.Content>
      </Tabs.Root>
      : rows.length ? table : <p className="m-0 text-sm">{t('inbox.ask.empty')}</p>}
    {suppressed && <p className="m-0 text-xs text-(--wf-color-muted)">{t('inbox.ask.suppressed')}</p>}
  </section>
}
