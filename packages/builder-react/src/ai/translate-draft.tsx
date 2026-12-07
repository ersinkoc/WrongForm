import { maxAiTranslationRows, maxAiTranslationSources } from '@wrongform/builder-core'
import type { AiTranslationProposal, AiTranslationRequest, BuilderField, FormSchema } from '@wrongform/builder-core'
import { collectTranslationSources, createTranslationTransaction, planTranslationOperations, translationTextIssues } from '@wrongform/builder-core/ai'
import type { ReviewedTranslation, TranslationSource } from '@wrongform/builder-core/ai'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Checkbox, Field, Select, Textarea } from '@wrongform/ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { languageName } from '../language-name.js'
import type { TranslationPage } from '../page-translations.js'
import type { AiDraftBlock, SubmitAiReview } from './draft-review.js'
import { aiErrorHasSettings, aiErrorMessage, aiRequestErrorCode } from './interaction.js'

export interface AiTranslationAction {
  readonly schema: FormSchema
  readonly fields: readonly BuilderField[]
  readonly revision: number
  readonly blocked: AiDraftBlock
  readonly settingsHref?: string
  readonly request: (input: AiTranslationRequest, signal: AbortSignal) => Promise<AiTranslationProposal>
  readonly submit: SubmitAiReview
}

type ReviewRow = ReviewedTranslation & {
  readonly source: TranslationSource
  readonly selected: boolean
}

interface Review {
  readonly revision: number
  readonly rows: readonly ReviewRow[]
}

interface TranslateDraftProps {
  readonly action: AiTranslationAction
  readonly page: TranslationPage
  readonly t: FormViewProps['t']
  readonly done: () => void
}

export function TranslateDraft({ action, page, t, done }: TranslateDraftProps) {
  const { schema, fields, revision, blocked, settingsHref, request, submit } = action
  const { defaultLocale, locales } = schema.settings
  const enabled = locales.filter(locale => locale !== defaultLocale)
  const [picked, setPicked] = useState<readonly string[]>(() => enabled.slice(0, 1))
  const targets = picked.filter(locale => enabled.includes(locale))
  const [scope, setScope] = useState('page')
  const [missingOnly, setMissingOnly] = useState(true)
  const [review, setReview] = useState<Review>()
  const [error, setError] = useState<string>()
  const [running, setRunning] = useState(false)
  const [saving, setSaving] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const reviewRegion = useRef<HTMLElement>(null)

  useEffect(() => () => pending.current?.abort(), [])
  const reviewing = review !== undefined
  useEffect(() => { if (reviewing) reviewRegion.current?.focus() }, [reviewing])

  const sources = useMemo(() => collectTranslationSources(schema, fields), [schema, fields])
  const pageIndex = schema.pages.findIndex(item => item.id === page.page.id)
  const pageNodes = new Set<string>(page.nodes.map(({ node }) => node.id))
  const available = scope === 'form' ? sources : sources.filter(({ path }) =>
    path[0] === 'pages' && path[1] === pageIndex || path[0] === 'nodes' && typeof path[1] === 'string' && pageNodes.has(path[1]))
  const batches = targets.map(locale => ({ locale, entries: available.filter(source => !missingOnly || !source.translations[locale]?.trim()) }))
  const candidateCount = batches.reduce((count, batch) => count + batch.entries.length, 0)
  const tooMany = candidateCount > maxAiTranslationRows || batches.some(batch => batch.entries.length > maxAiTranslationSources)
  const stale = review !== undefined && review.revision !== revision
  const invalid = review?.rows.some(row => row.selected && (!row.text.trim() || translationTextIssues(row.source.source, row.text).length > 0))
  const selectedCount = review?.rows.filter(row => row.selected).length ?? 0

  function toggleLanguage(locale: string, checked: boolean) {
    setPicked(previous => checked ? [...previous, locale] : previous.filter(item => item !== locale))
    setError(undefined)
  }

  async function generate() {
    if (pending.current || blocked || !candidateCount || targets.length > 4 || tooMany) return
    const controller = new AbortController()
    pending.current = controller
    setRunning(true)
    setError(undefined)
    try {
      const proposed: ReviewRow[] = []
      for (const { locale, entries } of batches) {
        if (!entries.length) continue
        const result = await request({ rev: revision, targetLocales: [locale], sourceIds: entries.map(entry => entry.id) }, controller.signal)
        controller.signal.throwIfAborted()
        const textById = new Map(result.rows.filter(row => row.locale === locale).map(row => [row.id, row.text]))
        if (result.rev !== revision || result.rows.length !== entries.length || textById.size !== entries.length) {
          throw new Error('Unexpected translation proposal')
        }
        for (const source of entries) {
          const text = textById.get(source.id)
          if (text === undefined) throw new Error('Missing translation')
          proposed.push({ id: source.id, locale, text, selected: true, source })
        }
      }
      if (!controller.signal.aborted) setReview({ revision, rows: proposed })
    } catch (failure) {
      if (!controller.signal.aborted) setError(aiRequestErrorCode(failure))
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setRunning(false)
      }
    }
  }

  function editRow(index: number, patch: Partial<Pick<ReviewRow, 'selected' | 'text'>>) {
    setReview(previous => previous && ({ ...previous, rows: previous.rows.map((row, position) => position === index ? { ...row, ...patch } : row) }))
    setError(undefined)
  }

  function apply() {
    if (!review || stale || blocked || saving || invalid) return
    const planned = planTranslationOperations(schema, fields, review.rows.filter(row => row.selected))
    if (!planned.success || !planned.data.length) {
      setError(planned.success ? 'translation.empty' : planned.error.code)
      return
    }
    const operations = planned.data
    setSaving(true)
    const queued = submit(createTranslationTransaction(review.revision, operations, t('builder.aiTranslate.apply')), receipt => {
      if (receipt?.applied.length === operations.length && !receipt.rejected.length) done()
      else { setSaving(false); setError('save') }
    })
    if (!queued) { setSaving(false); setError('save') }
  }

  const alert = stale || error === 'conflict.stale' ? t('builder.aiTranslate.stale') :
    tooMany || error === 'translation.too_many_operations' ? t('builder.aiTranslate.tooMany') :
    error === 'translation.empty' ? t('builder.aiTranslate.empty') :
    error === 'save' ? t('builder.aiCommand.saveUnavailable') : error && t(aiErrorMessage(error))
  return <section className="grid min-w-0 gap-4">
    {review ? <section ref={reviewRegion} tabIndex={-1} aria-label={t('builder.aiTranslate.review')} className="grid min-w-0 gap-3">
      <h3 className="m-0 text-base font-semibold">{t('builder.aiTranslate.review')}</h3>
      <ul className="m-0 grid max-h-[50dvh] min-w-0 list-none gap-3 overflow-y-auto p-0.5">
        {review.rows.map((row, index) => {
          const previous = row.source.translations[row.locale]
          const invalidText = !row.text.trim() || translationTextIssues(row.source.source, row.text).length > 0
          return <li key={JSON.stringify([row.id, row.locale])} className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox checked={row.selected} disabled={saving} onCheckedChange={value => editRow(index, { selected: value === true })} />
              {t('builder.aiTranslate.include', { number: index + 1, language: languageName(row.locale) })}
            </label>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div className="grid min-w-0 content-start gap-1">
                <span className="text-sm font-medium">{languageName(defaultLocale)}</span>
                <p lang={defaultLocale} className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm whitespace-pre-wrap wrap-anywhere">{row.source.source}</p>
                {previous && <p className="m-0 text-xs text-(--wf-color-muted) wrap-anywhere">
                  {t('builder.aiTranslate.current')} <span lang={row.locale}>{previous}</span>
                </p>}
              </div>
              <Field label={t('builder.aiTranslate.text', { number: index + 1, language: languageName(row.locale) })}
                error={row.selected && invalidText ? t('builder.aiTranslate.invalidText') : undefined}>
                {control => <Textarea {...control} lang={row.locale} rows={3} value={row.text} disabled={saving}
                  onChange={event => editRow(index, { text: event.currentTarget.value })} maxLength={16_384} />}
              </Field>
            </div>
          </li>
        })}
      </ul>
    </section> : <>
      <Field label={t('builder.aiTranslate.scope')}>{control => <Select triggerProps={control} value={scope} onValueChange={setScope}
        options={[{ value: 'page', label: t('builder.aiTranslate.page') }, { value: 'form', label: t('builder.aiTranslate.form') }]} />}</Field>
      <fieldset className="m-0 flex min-w-0 flex-wrap gap-3 rounded-xl border border-(--wf-color-border) p-3" disabled={running}>
        <legend className="px-1 text-sm font-medium">{t('builder.aiTranslate.languages')}</legend>
        {enabled.map(locale => <label key={locale} className="flex items-center gap-2 text-sm">
          <Checkbox checked={targets.includes(locale)} disabled={!targets.includes(locale) && targets.length === 4}
            onCheckedChange={value => toggleLanguage(locale, value === true)} />
          {languageName(locale)}
        </label>)}
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={missingOnly} disabled={running} onCheckedChange={value => setMissingOnly(value === true)} />
        {t('builder.onlyMissingTranslations')}
      </label>
    </>}
    {alert && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{alert}</p>}
    {error && settingsHref && aiErrorHasSettings(error) && <a className="w-fit text-sm" href={settingsHref}>{t('navigation.ai')}</a>}
    {(running || saving) && <p role="status">{t(running ? 'builder.aiCommand.working' : 'builder.saving')}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {review && <Button variant="secondary" disabled={saving} onClick={() => { setReview(undefined); setError(undefined) }}>
        {t('builder.aiTranslate.back')}
      </Button>}
      {running ? <Button variant="secondary" onClick={() => {
        pending.current?.abort()
        pending.current = null
        setRunning(false)
      }}>{t('forms.aiStop')}</Button> : review ?
        <Button onClick={apply} disabled={!selectedCount || stale || invalid || saving || Boolean(blocked)}>
          {t('builder.aiTranslate.apply')}
        </Button> : <Button onClick={() => void generate()} disabled={!candidateCount || tooMany || Boolean(blocked)}>
          {t('builder.aiTranslate.propose', { count: candidateCount })}
        </Button>}
    </div>
  </section>
}
