import { WrongformApiError } from '@wrongform/sdk'
import type { SubmissionTextInsights } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useCallback } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import styles from './stored-analysis.module.css'

export function TextAnalysisBody({ result }: { readonly result: SubmissionTextInsights[number] }) {
  const { locale, t } = useMessages()
  if (result.kind === 'summary') return <p className={`m-0 whitespace-pre-wrap ${styles.text}`} dir="auto">{result.data.summary}</p>
  return <p className={`m-0 ${styles.text}`} dir="auto">
    <span className="font-medium">{result.data.key}</span> {' · '}
    {t('inbox.analysisConfidence', { percent: new Intl.NumberFormat(locale, { style: 'percent' }).format(result.data.confidence) })}
  </p>
}

export function StoredAnalysis({ id, etag, onReload }: { readonly id: string; readonly etag: string; readonly onReload: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const read = useCallback((signal: AbortSignal) => client.listSubmissionTextInsights(id, etag, signal), [client, id, etag])
  const [results, refresh] = useResource(read)
  const stale = results.kind === 'error' && results.error instanceof WrongformApiError && results.error.code === 'conflict.stale'
  return <section aria-label={t('inbox.analysisStored')} aria-busy={results.kind === 'loading'}
    className="grid min-w-0 gap-4 rounded-xl border border-(--wf-color-border)/65 bg-(--wf-color-surface) p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="m-0 text-base font-semibold">{t('inbox.analysisStored')}</h3>
      <Button variant="secondary" disabled={results.kind === 'loading'} onClick={stale ? onReload : refresh}>
        {t(stale ? 'inbox.analysisReload' : 'inbox.analysisRefreshStored')}
      </Button>
    </div>
    {results.kind === 'loading' && <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('app.loading')}</p>}
    {results.kind === 'error' && <RequestError error={results.error} />}
    {results.kind === 'ready' && (results.value.length > 0
      ? <div className="grid min-w-0 gap-3" aria-live="polite">
        {results.value.map(result => <div key={result.kind} className="grid min-w-0 gap-2 rounded-lg bg-(--wf-color-background) p-3">
          <h4 className="m-0 text-sm font-medium">{t(result.kind === 'summary' ? 'inbox.analysisSummary' : 'inbox.analysisClassification')}</h4>
          <TextAnalysisBody result={result} />
        </div>)}
      </div>
      : <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('inbox.analysisStoredEmpty')}</p>)}
  </section>
}
