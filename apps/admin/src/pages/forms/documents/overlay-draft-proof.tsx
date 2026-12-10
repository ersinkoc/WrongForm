import { languageName, previewScenarioScope, previewScenarios } from '@wrongform/builder-react'
import type { FormSchema } from '@wrongform/plugin-sdk/client'
import { WrongformApiError } from '@wrongform/sdk'
import { Button, Dialog, Field, LocalImagePreview, Select, Skeleton } from '@wrongform/ui'
import { useCallback, useMemo, useState } from 'react'
import { RequestError, useActiveTenantId, useApi, useCurrentUserId, useResource, useWorkspacePermission } from '../../../api.js'
import { ResponsePreviewPicker } from './response-preview.js'
import type { PreviewResponse } from './response-preview.js'

export interface ProofDraft {
  readonly schema: FormSchema
  readonly rev: number
  readonly workspaceId: string
  readonly reload: () => void
}

const labels = {
  en: {
    open: 'Print preview', title: 'Layout print preview', language: 'Document language', sample: 'Sample response', defaults: 'Form defaults',
    page: 'Page', previous: 'Previous page', next: 'Next page', preparing: 'Preparing preview…', retry: 'Try again', close: 'Close',
    fresh: 'Reload the form draft', outdated: 'The form draft changed while this editor was open.',
  },
  tr: {
    open: 'Baskı önizlemesi', title: 'Yerleşim baskı önizlemesi', language: 'Belge dili', sample: 'Örnek yanıt', defaults: 'Form varsayılanları',
    page: 'Sayfa', previous: 'Önceki sayfa', next: 'Sonraki sayfa', preparing: 'Önizleme hazırlanıyor…', retry: 'Tekrar dene', close: 'Kapat',
    fresh: 'Form taslağını yenile', outdated: 'Bu editör açıkken form taslağı değişti.',
  },
} as const

type Copy = (typeof labels)[keyof typeof labels]
type Client = ReturnType<typeof useApi>

export function OverlayDraftProof({ formId, draft, locale, definition }: {
  readonly formId: string; readonly draft: ProofDraft; readonly locale: string; readonly definition: Record<string, unknown> | undefined
}) {
  const [open, setOpen] = useState(false)
  const copy = locale.startsWith('tr') ? labels.tr : labels.en
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary" disabled={!definition}>{copy.open}</Button></Dialog.Trigger>
    {open && definition && <OverlayProofDialog formId={formId} draft={draft} locale={locale} copy={copy} definition={definition} />}
  </Dialog.Root>
}

function OverlayProofDialog({ formId, draft, locale, copy, definition }: {
  readonly formId: string; readonly draft: ProofDraft; readonly locale: string; readonly copy: Copy; readonly definition: Record<string, unknown>
}) {
  const tenantId = useActiveTenantId()
  const userId = useCurrentUserId()
  const { locales, defaultLocale } = draft.schema.settings
  const [language, setLanguage] = useState(locales.includes(locale) ? locale : defaultLocale)
  const [sample, setSample] = useState('defaults')
  const [response, setResponse] = useState<PreviewResponse>()
  const canReadResponses = useWorkspacePermission('submissions:read', draft.workspaceId)
  const canReadDocuments = useWorkspacePermission('documents:read', draft.workspaceId)
  const scenarios = useMemo(() => {
    if (!tenantId || !userId) return []
    try { return previewScenarios(window.localStorage, previewScenarioScope(tenantId, userId, formId), draft.schema) } catch { return [] }
  }, [draft.schema, formId, tenantId, userId])
  const scenario = scenarios.find(entry => 'scenario:' + entry.name === sample)
  const values = response ? { submissionId: response.id } : scenario ? { sampleValues: scenario.values } : {}
  return <Dialog.Content portalContainer={document.body} aria-describedby={undefined}
    className="grid max-h-[92dvh] w-[calc(100%-1rem)] max-w-4xl grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden sm:w-[calc(100%-2rem)]">
    <header className="grid gap-3">
      <Dialog.Title>{copy.title}</Dialog.Title>
      {(locales.length > 1 || scenarios.length > 0 || canReadResponses && canReadDocuments) && <div className="grid gap-3 sm:grid-cols-2">
        {locales.length > 1 && <Field label={copy.language}>{control => <Select value={language} triggerProps={control}
          options={locales.map(value => ({ value, label: languageName(value) }))} onValueChange={setLanguage} />}</Field>}
        {!response && scenarios.length > 0 && <Field label={copy.sample}>{control => <Select value={sample} triggerProps={control}
          options={[{ value: 'defaults', label: copy.defaults }, ...scenarios.map(entry => ({ value: 'scenario:' + entry.name, label: entry.name }))]}
          onValueChange={setSample} />}</Field>}
        {canReadResponses && canReadDocuments && <ResponsePreviewPicker formId={formId} locale={locale} response={response} select={setResponse} />}
      </div>}
    </header>
    <OverlayProofPages key={JSON.stringify([language, sample, response?.id])} formId={formId} draft={draft} copy={copy}
      input={{ rev: draft.rev, definition, layout: 'overlay', locale: language, ...values }} />
    <Dialog.Close asChild><Button variant="ghost" className="justify-self-end">{copy.close}</Button></Dialog.Close>
  </Dialog.Content>
}

function OverlayProofPages({ formId, draft, copy, input }: {
  readonly formId: string; readonly draft: ProofDraft; readonly copy: Copy; readonly input: Parameters<Client['draftPrintPreview']>[1]
}) {
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.draftPrintPreview(formId, input, signal), [client, formId, input])
  const [result, retry] = useResource(load)
  const [page, setPage] = useState(0)
  const pages = result.kind === 'ready' ? result.value.pages : undefined
  const image = pages?.[page]
  const blob = useMemo(() => image ? new Blob([Uint8Array.from(atob(image.png), value => value.charCodeAt(0))], { type: 'image/png' }) : undefined,
    [image])
  const stale = result.kind === 'error' && result.error instanceof WrongformApiError && result.error.code === 'conflict.stale'
  return <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-xl border border-(--wf-color-border)">
    <div className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="text-sm font-medium">{copy.page}</span>
      <div className="flex items-center gap-2">
        <Button variant="secondary" aria-label={copy.previous} disabled={page === 0} onClick={() => setPage(current => current - 1)}>‹</Button>
        <span aria-live="polite" className="min-w-12 text-center text-sm tabular-nums">{pages ? `${page + 1} / ${pages.length}` : '—'}</span>
        <Button variant="secondary" aria-label={copy.next} disabled={!pages || page >= pages.length - 1} onClick={() => setPage(current => current + 1)}>›</Button>
      </div>
    </div>
    <div className="min-h-36 overflow-auto bg-slate-100 p-3 dark:bg-slate-950 sm:p-5">
      {result.kind === 'loading' && <Skeleton aria-label={copy.preparing} className="mx-auto aspect-[210/297] w-full max-w-sm rounded-sm" />}
      {result.kind === 'error' && <div className="grid justify-items-start gap-2">
        {stale ? <><p role="alert" className="m-0">{copy.outdated}</p>
          <Dialog.Close asChild><Button variant="secondary" onClick={draft.reload}>{copy.fresh}</Button></Dialog.Close></>
          : <><RequestError error={result.error} /><Button variant="secondary" onClick={retry}>{copy.retry}</Button></>}
      </div>}
      {image && blob && <LocalImagePreview blob={blob} label={`${copy.page} ${image.page}`}
        className="mx-auto block h-auto max-w-full rounded-sm bg-white shadow-sm" />}
    </div>
  </div>
}
