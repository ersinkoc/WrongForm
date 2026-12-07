import { WrongformApiError } from '@wrongform/sdk'
import type { SubmissionAnalysisPreview, SubmissionAnalysisPreviewRequest, SubmissionDetail } from '@wrongform/sdk'
import { Button, Field, Select } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { ExtractionReview } from './response-values.js'
import { submissionValueLabels } from './value-labels.js'

function eligibleDocuments(detail: SubmissionDetail) {
  const clean = new Map(detail.files.filter(file => file.status === 'clean' &&
    ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.mime)).map(file => [file.fileId, file]))
  return (detail.publication.schema.settings.ai?.extract ?? []).flatMap(plan => {
    const source = Object.hasOwn(detail.values, plan.sourceFileKey) ? detail.values[plan.sourceFileKey] : null
    const references: readonly unknown[] = Array.isArray(source) ? source : [source]
    return references.flatMap(reference => {
      if (typeof reference !== 'object' || reference === null || !('fileId' in reference) || typeof reference.fileId !== 'string') return []
      const file = clean.get(reference.fileId)
      return file ? [{ plan: plan.name, file, value: JSON.stringify([plan.name, file.fileId]), label: `${plan.name} · ${file.name}` }] : []
    })
  })
}

export function AiPanel({ detail, etag, onReload, onReview }: { readonly detail: SubmissionDetail; readonly etag: string;
  readonly onReload: () => void; readonly onReview?: (review: ExtractionReview) => void }) {
  const { locale, t } = useMessages()
  const client = useApi()
  const action = useAction()
  const errorCode = action.error instanceof WrongformApiError ? action.error.code : undefined
  const stale = errorCode === 'conflict.stale'
  const analyzingDisabled = action.busy || stale
  const explanation = errorCode === 'ai.provider_failed' ? t('inbox.analysisModelFailed') :
    errorCode === 'validation.ai_request' ? t('inbox.analysisInvalidInput') :
      errorCode === 'quota.ai_tokens' ? t('inbox.ask.quota') : undefined
  const [preview, setPreview] = useState<SubmissionAnalysisPreview>()
  const documents = eligibleDocuments(detail)
  const [documentKey, setDocumentKey] = useState(documents[0]?.value ?? '')
  const selected = documents.find(entry => entry.value === documentKey)
  const ongoing = useRef<AbortController | null>(null)
  const schema = detail.publication.schema
  const settings = schema.settings.ai
  const fieldLabels = preview?.kind === 'extract' ? submissionValueLabels(schema, preview.data.values, locale) : undefined
  useEffect(() => () => ongoing.current?.abort(), [])

  function start(input: SubmissionAnalysisPreviewRequest) {
    if (ongoing.current || stale) return
    const controller = new AbortController()
    ongoing.current = controller
    setPreview(undefined)
    void action.run(async () => {
      try {
        const result = await client.previewSubmissionAnalysis(detail.id, input, etag, controller.signal)
        if (!controller.signal.aborted) setPreview(result)
      } catch (error) {
        if (!controller.signal.aborted) throw error
      } finally {
        ongoing.current = null
      }
    })
  }

  return <div className="grid min-w-0 gap-4 py-2">
    <p className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.analysisPreviewDescription')}</p>
    <div className="flex flex-wrap gap-2">
      {settings?.summarize && <Button variant="secondary" disabled={analyzingDisabled} onClick={() => start({ kind: 'summary' })}>{t('inbox.analysisRunSummary')}</Button>}
      {settings?.classify && <Button variant="secondary" disabled={analyzingDisabled} onClick={() => start({ kind: 'classification' })}>{t('inbox.analysisRunClassification')}</Button>}
    </div>
    {Boolean(settings?.extract?.length) && <div className="grid min-w-0 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      {documents.length > 0 ? <>
        <Field label={t('inbox.analysisAttachment')}>
          {control => <Select triggerProps={{ ...control, disabled: analyzingDisabled }} value={documentKey} options={documents} onValueChange={setDocumentKey} />}
        </Field>
        <Button variant="secondary" disabled={analyzingDisabled || !selected} onClick={() => {
          if (selected) start({ kind: 'extract', name: selected.plan, fileId: selected.file.fileId })
        }}>{t('inbox.analysisRunExtraction')}</Button>
      </> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.analysisNoAttachment')}</p>}
    </div>}
    {action.busy && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-(--wf-color-background) px-4 py-3">
      <p className="m-0 text-sm" role="status">{t('inbox.analysisRunning')}</p>
      <Button variant="ghost" onClick={() => ongoing.current?.abort()}>{t('inbox.analysisCancel')}</Button>
    </div>}
    {action.error != null && <div className="grid justify-items-start gap-2">
      {explanation ? <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{explanation}</p> : <RequestError error={action.error} />}
      {stale && <Button variant="secondary" onClick={onReload}>{t('inbox.analysisReload')}</Button>}
    </div>}
    {preview && <section aria-label={t('inbox.analysisPreview')} aria-live="polite"
      className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border)/65 bg-(--wf-color-surface) p-4">
      <h3 className="m-0 text-base font-semibold">{t(preview.kind === 'summary' ? 'inbox.analysisSummary' :
        preview.kind === 'classification' ? 'inbox.analysisClassification' : 'inbox.analysisExtraction')}</h3>
      {preview.kind === 'summary' && <p className="m-0 whitespace-pre-wrap wrap-anywhere" dir="auto">{preview.data.summary}</p>}
      {preview.kind === 'classification' && <p className="m-0 wrap-anywhere" dir="auto">
        <span className="font-medium">{preview.data.key}</span> {' · '}
        {t('inbox.analysisConfidence', { percent: new Intl.NumberFormat(locale, { style: 'percent' }).format(preview.data.confidence) })}
      </p>}
      {preview.kind === 'extract' && (Object.keys(preview.data.values).length > 0 ?
        <>
          <dl className="m-0 grid min-w-0 gap-3">
            {Object.entries(preview.data.values).map(([field, value]) => <div key={field} className="min-w-0 rounded-lg bg-(--wf-color-background) p-3">
              <dt className="text-sm font-medium">{fieldLabels?.get(field) ?? field}</dt>
              <dd className="m-0 mt-1 wrap-anywhere" dir="auto">{typeof value === 'boolean' ? t(value ? 'inbox.yes' : 'inbox.no') : String(value)}</dd>
            </div>)}
          </dl>
          {onReview && <Button variant="secondary" className="justify-self-start" onClick={() => onReview({ etag, values: preview.data.values })}>
            {t('inbox.analysisReviewValues')}
          </Button>}
        </> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.analysisNoSuggestion')}</p>)}
    </section>}
  </div>
}
