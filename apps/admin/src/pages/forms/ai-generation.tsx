import { approvedAiFormSchema, readBuilderAiEvents } from '@wrongform/builder-react/ai'
import type { ApprovedAiForm } from '@wrongform/builder-react/ai'
import { WrongformApiError } from '@wrongform/sdk'
import type { FormSchema } from '@wrongform/sdk'
import { Button, Field, Select, Textarea } from '@wrongform/ui'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { RequestError, useApi, useResource, useTenantPermissions } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { Link } from '../../router.js'
const FormSnapshotPreview = lazy(() => import('./form-snapshot-preview.js').then(({ FormSnapshotPreview }) => ({ default: FormSnapshotPreview })))
const loadPreviewModules = async (signal: AbortSignal) =>
  (await import('./builder-modules.js')).loadTemplatePreviewModules(signal)

type Mode = ApprovedAiForm['base']['mode']
interface Proposal {
  readonly approval: ApprovedAiForm
  readonly preview: FormSchema
  readonly capturedAt: string
}
type State = { kind: 'idle' } | { kind: 'generating'; attempt: number }
  | { kind: 'preview'; proposal: Proposal } | { kind: 'error'; error: unknown }

const errorMessages: ReadonlyMap<string, Message> = new Map([
  ['ai.provider_unavailable', 'forms.aiProviderMissing'],
  ['validation.ai_configuration', 'forms.aiProviderConfig'],
  ['quota.ai_tokens', 'forms.aiQuota'],
  ['ai.timed_out', 'forms.aiTimeout'],
  ['ai.proposal_invalid', 'forms.aiInvalidProposal'],
  ['ai.provider_failed', 'forms.aiProviderFailed'],
])

function ProposalPreview({ proposal, onApproval }: {
  readonly proposal: Proposal
  readonly onApproval: (approval: ApprovedAiForm | undefined) => void
}) {
  const { t } = useMessages()
  const [modules, retry] = useResource(loadPreviewModules)
  const markReady = useCallback((ready: boolean) => onApproval(ready ? proposal.approval : undefined), [onApproval, proposal.approval])
  if (modules.kind === 'loading') return <p role="status" className="m-0">{t('app.loading')}</p>
  if (modules.kind === 'error') return <div className="grid gap-2">
    <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('forms.aiPreviewUnavailable')}</p>
    <Button type="button" className="justify-self-start" variant="secondary" onClick={retry}>{t('app.retry')}</Button>
  </div>
  return <Suspense fallback={<p role="status" className="m-0">{t('app.loading')}</p>}>
    <FormSnapshotPreview schema={proposal.preview} modules={modules.value} capturedAt={proposal.capturedAt}
      label={t('forms.aiPreview')} onReady={markReady} unavailable={t('forms.aiPreviewUnavailable')}
      heading={<h3 className="m-0 text-base font-semibold">{t('forms.aiPreview')}</h3>} />
  </Suspense>
}

export default function AiGeneration({ workspaceId, disabled, onApproval }: {
  readonly workspaceId: string | undefined
  readonly disabled: boolean
  readonly onApproval: (approval: ApprovedAiForm | undefined) => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const permissions = useTenantPermissions()
  const [prompt, setPrompt] = useState('')
  const [formLocale, setFormLocale] = useState(locale)
  const [mode, setMode] = useState<Mode>('single')
  const [state, setState] = useState<State>({ kind: 'idle' })
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const generating = state.kind === 'generating'
  const locked = disabled || generating

  function clearProposal() {
    onApproval(undefined)
    setState({ kind: 'idle' })
  }

  async function generate() {
    if (pending.current || disabled || !workspaceId || !prompt.trim()) return
    const controller = new AbortController()
    pending.current = controller
    onApproval(undefined)
    setState({ kind: 'generating', attempt: 1 })
    try {
      const response = await client.generateFormAi({ workspaceId, locale: formLocale, prompt: prompt.trim(), mode }, controller.signal)
      let proposal: Proposal | undefined
      for await (const event of readBuilderAiEvents(response)) {
        if (controller.signal.aborted) return
        if (event.type === 'attempt') setState({ kind: 'generating', attempt: event.number })
        if (event.type === 'error') throw new WrongformApiError(200, event.code)
        if (event.type === 'proposal') {
          if (proposal) throw new Error('Duplicate form proposal')
          const approval = approvedAiFormSchema.parse({ base: event.base, transaction: event.transaction })
          proposal = { approval, preview: event.preview, capturedAt: new Date().toISOString() }
        }
      }
      if (!proposal) throw new Error('Missing generated form proposal')
      if (!controller.signal.aborted) setState({ kind: 'preview', proposal })
    } catch (error) {
      if (!controller.signal.aborted) setState({ kind: 'error', error })
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }

  function cancel() {
    pending.current?.abort()
    pending.current = null
    clearProposal()
  }

  const failure = state.kind === 'error' && state.error instanceof WrongformApiError ? state.error.code : undefined
  const message = failure ? errorMessages.get(failure) : undefined
  return <section className="grid min-w-0 items-start gap-4 min-[54rem]:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
    <div className="grid min-w-0 gap-3">
      <Field label={t('forms.aiPrompt')}>{control => <Textarea {...control} rows={4} maxLength={6_000}
        placeholder={t('forms.aiPromptExample')} value={prompt} disabled={locked} onChange={event => {
          setPrompt(event.currentTarget.value)
          clearProposal()
        }} />}</Field>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field label={t('forms.aiLocale')}>{control => <Select triggerProps={control} disabled={locked}
          value={formLocale} options={[{ value: 'en', label: 'English' }, { value: 'tr', label: 'Türkçe' }]} onValueChange={value => {
            if (value !== 'en' && value !== 'tr') return
            setFormLocale(value)
            clearProposal()
          }} />}</Field>
        <Field label={t('forms.aiMode')}>{control => <Select triggerProps={control} disabled={locked}
          value={mode} options={[{ value: 'single', label: t('forms.aiModeSingle') }, { value: 'wizard', label: t('forms.aiModeWizard') }]}
          onValueChange={value => {
            if (value !== 'single' && value !== 'wizard') return
            setMode(value)
            clearProposal()
          }} />}</Field>
      </div>
      {state.kind === 'error' && <div className="grid gap-1">
        {message ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t(message)}</p> : <RequestError error={state.error} />}
        {(failure === 'ai.provider_unavailable' || failure === 'validation.ai_configuration') && permissions.includes('tenant:read')
          && <Link href="/admin/settings/ai" className="w-fit text-sm">{t('navigation.ai')}</Link>}
      </div>}
      <div className="flex flex-wrap gap-2">
        {generating
          ? <Button type="button" variant="secondary" onClick={cancel}>{t('forms.aiStop')}</Button>
          : <Button type="button" variant="secondary" disabled={disabled || !workspaceId || !prompt.trim()}
            onClick={() => void generate()}>{t('forms.aiGenerate')}</Button>}
      </div>
    </div>
    {state.kind === 'preview' ? <ProposalPreview key={state.proposal.approval.transaction.txId} proposal={state.proposal} onApproval={onApproval} />
      : <div className="rounded-xl border border-dashed border-(--wf-color-border) bg-(--wf-color-background) p-4">
        <h3 className="m-0 text-base font-semibold">{t('forms.aiPreview')}</h3>
        <p role={generating ? 'status' : undefined} className="mb-0 mt-2 text-sm text-(--wf-color-muted)">
          {state.kind === 'generating' ? t(state.attempt === 1 ? 'forms.aiWorking' : 'forms.aiRepairing') : t('forms.aiPreviewEmpty')}
        </p>
      </div>}
  </section>
}
