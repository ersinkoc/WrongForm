import { WrongformApiError } from '@wrongform/sdk'
import type { FormSchema, SubmissionDocumentInsight, SubmissionTextInsights } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useCallback } from 'react'
import type { ReactNode } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import type { Resource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { ExtractionReview } from './response-values.js'
import { submissionValueLabels } from './value-labels.js'
import styles from './stored-analysis.module.css'

export function TextAnalysisBody({ result }: { readonly result: SubmissionTextInsights[number] }) {
  const { locale, t } = useMessages()
  if (result.kind === 'summary') return <p className={`m-0 whitespace-pre-wrap ${styles.text}`} dir="auto">{result.data.summary}</p>
  return <p className={`m-0 ${styles.text}`} dir="auto">
    <span className="font-medium">{result.data.key}</span> {' · '}
    {t('inbox.analysisConfidence', { percent: new Intl.NumberFormat(locale, { style: 'percent' }).format(result.data.confidence) })}
  </p>
}

function StoredResultCard<Result>({ title, empty, results, refresh, onReload, render }: {
  readonly title: string
  readonly empty: string
  readonly results: Resource<Result>
  readonly refresh: () => void
  readonly onReload: () => void
  readonly render: (result: Result) => ReactNode
}) {
  const { t } = useMessages()
  const stale = results.kind === 'error' && results.error instanceof WrongformApiError && results.error.code === 'conflict.stale'
  const content = results.kind === 'ready' ? render(results.value) : null
  return <section aria-label={title} aria-busy={results.kind === 'loading'}
    className="grid min-w-0 gap-4 rounded-xl border border-(--wf-color-control-border)/65 bg-(--wf-color-surface) p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="m-0 text-base font-semibold">{title}</h3>
      <Button variant="secondary" disabled={results.kind === 'loading'} onClick={stale ? onReload : refresh}>
        {t(stale ? 'inbox.analysisReload' : 'inbox.analysisRefreshStored')}
      </Button>
    </div>
    {results.kind === 'loading' && <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('app.loading')}</p>}
    {results.kind === 'error' && <RequestError error={results.error} />}
    {results.kind === 'ready' && (content
      ? <div className="grid min-w-0 gap-3" aria-live="polite">{content}</div>
      : <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{empty}</p>)}
  </section>
}

export function StoredAnalysis({ id, etag, onReload }: { readonly id: string; readonly etag: string; readonly onReload: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const read = useCallback((signal: AbortSignal) => client.listSubmissionTextInsights(id, etag, signal), [client, id, etag])
  const [results, refresh] = useResource(read)
  return <StoredResultCard title={t('inbox.analysisStored')} empty={t('inbox.analysisStoredEmpty')} results={results}
    refresh={refresh} onReload={onReload} render={items => items.length ? items.map(result =>
      <div key={result.kind} className="grid min-w-0 gap-2 rounded-lg bg-(--wf-color-background) p-3">
        <h4 className="m-0 text-sm font-medium">{t(result.kind === 'summary' ? 'inbox.analysisSummary' : 'inbox.analysisClassification')}</h4>
        <TextAnalysisBody result={result} />
      </div>) : null} />
}

export function ExtractionAnalysisBody({ result, schema, etag, onReview }: {
  readonly result: NonNullable<SubmissionDocumentInsight>
  readonly schema: FormSchema
  readonly etag: string
  readonly onReview?: (review: ExtractionReview) => void
}) {
  const { locale, t } = useMessages()
  const labels = submissionValueLabels(schema, result.data.values, locale)
  const values = Object.entries(result.data.values)
  if (!values.length) return <p className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.analysisNoSuggestion')}</p>
  return <>
    <dl className="m-0 grid min-w-0 gap-3">
      {values.map(([field, value]) => <div key={field} className="min-w-0 rounded-lg bg-(--wf-color-background) p-3">
        <dt className="text-sm font-medium">{labels.get(field) ?? field}</dt>
        <dd className={`m-0 mt-1 ${styles.text}`} dir="auto">{typeof value === 'boolean' ? t(value ? 'inbox.yes' : 'inbox.no') : String(value)}</dd>
      </div>)}
    </dl>
    {onReview && <Button variant="secondary" className="justify-self-start" onClick={() => onReview({ etag, values: result.data.values })}>
      {t('inbox.analysisReviewValues')}
    </Button>}
  </>
}

export function StoredDocumentAnalysis({ id, name, fileId, etag, schema, onReload, onReview }: {
  readonly id: string
  readonly name: string
  readonly fileId: string
  readonly etag: string
  readonly schema: FormSchema
  readonly onReload: () => void
  readonly onReview?: (review: ExtractionReview) => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const read = useCallback((signal: AbortSignal) => client.submissionDocumentInsight(id, name, fileId, etag, signal),
    [client, id, name, fileId, etag])
  const [results, refresh] = useResource(read)
  return <StoredResultCard title={t('inbox.analysisStoredDocument')} empty={t('inbox.analysisStoredDocumentEmpty')} results={results}
    refresh={refresh} onReload={onReload} render={result => result && <ExtractionAnalysisBody result={result} schema={schema}
      etag={etag} {...(onReview && { onReview })} />} />
}
