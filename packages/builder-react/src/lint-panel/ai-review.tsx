import { createAiOperationsTransaction } from '@wrongform/builder-core'
import type { AiFormReview, AiFormReviewRequest, AiFormReviewSuggestion, FormSchema, Node, NodeId } from '@wrongform/builder-core'
import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Dialog } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { aiErrorHasSettings, aiErrorMessage, aiRequestErrorCode } from '../ai/interaction.js'
import type { AiDraftBlock, SubmitAiReview } from '../ai/draft-review.js'

export interface AiSuggestionReviewOptions {
  readonly revision: number
  readonly blocked: AiDraftBlock
  readonly request: (input: AiFormReviewRequest, signal: AbortSignal) => Promise<AiFormReview>
  readonly submit: SubmitAiReview
  readonly settingsHref?: string
}

interface AiReviewProps extends AiSuggestionReviewOptions {
  readonly schema: FormSchema
  readonly locale: string
  readonly label: (node: Node) => string
  readonly locate: (nodeId: NodeId) => void
  readonly t: FormViewProps['t']
}

export function AiSuggestionReview({ revision, blocked, request, submit, settingsHref, schema, locale, locate, label, t }: AiReviewProps) {
  const [review, setReview] = useState<{ readonly proposal: AiFormReview; readonly schema: FormSchema }>()
  const [selected, setSelected] = useState<string>()
  const [running, setRunning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [applied, setApplied] = useState(false)
  const [error, setError] = useState<string>()
  const pending = useRef<AbortController | null>(null)
  const currentLocale = schema.settings.locales.includes(locale) ? locale : schema.settings.defaultLocale
  const outdated = review !== undefined && review.proposal.rev !== revision
  const stale = outdated && !saving
  useEffect(() => () => pending.current?.abort(), [])

  async function generate() {
    if (pending.current || blocked || saving) return
    const controller = new AbortController()
    pending.current = controller
    setRunning(true)
    setSelected(undefined)
    setReview(undefined)
    setApplied(false)
    setError(undefined)
    try {
      const proposed = await request({ rev: revision, locale: currentLocale }, controller.signal)
      if (proposed.rev !== revision) throw new Error('Unexpected form review revision')
      if (!controller.signal.aborted) setReview({ proposal: proposed, schema })
    } catch (failure) {
      if (!controller.signal.aborted) setError(aiRequestErrorCode(failure))
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setRunning(false)
      }
    }
  }

  function apply(row: AiFormReviewSuggestion) {
    if (blocked || !review || outdated || saving || !row.ops) return
    setSaving(true)
    setError(undefined)
    const transaction = createAiOperationsTransaction(review.proposal.rev, row.ops, t('builder.aiLint.apply'))
    const queued = submit(transaction, receipt => {
      setSaving(false)
      if (receipt?.applied.length === 1 && !receipt.rejected.length) {
        setSelected(undefined)
        setApplied(true)
      } else setError('save')
    })
    if (!queued) { setSaving(false); setError('save') }
  }

  const alert = stale || error === 'conflict.stale' ? t('builder.aiLint.stale') :
    error === 'save' ? t('builder.aiCommand.saveUnavailable') : error && t(aiErrorMessage(error))
  return <section className="grid min-w-0 gap-4 border-t border-(--wf-color-border) pt-4">
    <Button className="justify-self-start" variant={review ? 'secondary' : 'primary'} disabled={running || saving || Boolean(blocked)}
      onClick={() => { void generate() }}>{t(review ? 'builder.aiLint.refresh' : 'builder.aiLint.run')}</Button>
    {running && <p role="status" className="m-0 text-sm">{t('builder.aiCommand.working')}</p>}
    {saving && <p role="status" className="m-0 text-sm">{t('builder.saving')}</p>}
    {applied && <p role="status" className="m-0 text-sm">{t('builder.aiLint.applied')}</p>}
    {blocked && !saving && <p role="status" className="m-0 text-sm">{t(`builder.aiCommand.${blocked}`)}</p>}
    {alert && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{alert}</p>}
    {error && settingsHref && aiErrorHasSettings(error) && <a className="w-fit text-sm" href={settingsHref}>{t('navigation.ai')}</a>}
    {review && !review.proposal.suggestions.length && <p role="status" className="m-0 text-sm">{t('builder.aiLint.empty')}</p>}
    {review && review.proposal.suggestions.length > 0 && <ul aria-label={t('builder.aiLint.title')}
      className="m-0 grid min-w-0 list-none gap-3 p-0">
      {review.proposal.suggestions.map(row => {
        const node = row.nodeId && schema.nodes[row.nodeId]
        const edit = row.ops?.[0]
        const original = edit && review.schema.nodes[edit.nodeId]?.[edit.path[0]]
        const open = selected === row.id
        return <li key={row.id} className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) p-3 text-sm wrap-anywhere">
          <div className="flex flex-wrap gap-2 text-xs font-medium text-(--wf-color-muted)">
            <span>{t(`builder.aiLint.category.${row.category}`)}</span>
            {row.severity === 'warning' && <span className="text-(--wf-color-danger)">{t('builder.aiLint.warning')}</span>}
          </div>
          <p className="m-0">{row.message}</p>
          <div className="flex flex-wrap gap-2">
            {node && <Dialog.Close asChild><Button variant="ghost" onClick={() => locate(node.id)}>{label(node)}</Button></Dialog.Close>}
            {edit && <Button variant="secondary" aria-expanded={open} disabled={saving}
              onClick={() => setSelected(open ? undefined : row.id)}>{t('builder.aiLint.compare')}</Button>}
          </div>
          {edit && open && <div className="grid min-w-0 gap-3 border-t border-(--wf-color-border) pt-3">
            <dl className="m-0 grid min-w-0 gap-3 sm:grid-cols-2">
              <div className="min-w-0 rounded-lg bg-(--wf-color-background) p-3">
                <dt className="mb-1 font-medium">{t('builder.aiLint.before')}</dt>
                <dd className="m-0">{resolveText(original ?? {}, edit.path[1], review.schema.settings.defaultLocale) || t('builder.aiLint.blank')}</dd>
              </div>
              <div className="min-w-0 rounded-lg border border-(--wf-color-accent) p-3">
                <dt className="mb-1 font-medium">{t('builder.aiLint.after')}</dt>
                <dd className="m-0">{edit.value}</dd>
              </div>
            </dl>
            <Button className="justify-self-end" disabled={saving || outdated || Boolean(blocked)}
              onClick={() => apply(row)}>{t('builder.aiLint.apply')}</Button>
          </div>}
        </li>
      })}
    </ul>}
  </section>
}
