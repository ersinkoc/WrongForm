import type { ApprovedAiForm } from '@wrongform/builder-react/ai'
import type { FormSchema } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { lazy, Suspense, useCallback } from 'react'
import { useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

const FormSnapshotPreview = lazy(() => import('./form-snapshot-preview.js').then(({ FormSnapshotPreview }) => ({ default: FormSnapshotPreview })))
const loadPreviewModules = async (signal: AbortSignal) =>
  (await import('./builder-modules.js')).loadTemplatePreviewModules(signal)

export interface Proposal {
  readonly approval: ApprovedAiForm
  readonly preview: FormSchema
  readonly capturedAt: string
}

export function ProposalPreview({ proposal, onApproval }: {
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
