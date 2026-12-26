import { createPublishedRendererEngine, FormView, shuffleForm } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import type { FormSchema, InboxActionDescriptor, SubmissionAttachment, SubmissionDetail, SubmissionListItem, SubmissionsPage } from '@wrongform/sdk'
import { WrongformApiError } from '@wrongform/sdk'
import { Badge, Button, Dialog, Field, Switch, Tabs } from '@wrongform/ui'
import { useCallback, useMemo, useRef, useState } from 'react'
import '@wrongform/renderer/styles.css'
import { fetchAdmin } from '../../admin-session.js'
import { RequestError, useAction, useActiveTenantId, useApi, useResource, useTenantPermissions, useWorkspacePermission } from '../../api.js'
import { createAdminI18n, languageOf, useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { useRoute } from '../../router.js'
import { loadPublicationModules } from '../forms/builder-modules.js'
import { AiPanel } from './ai-panel.js'
import { DeliverySummary } from './delivery-summary.js'
import { DocumentsTab } from './documents-tab.js'
import styles from './detail.module.css'
import { PaymentPanel } from './payment-panel.js'
import { PluginActions } from './plugin-actions.js'
import { RemovalButton } from './removal-confirmation.js'
import { ResponseCorrection } from './response-correction.js'
import { ResponseMetadata } from './response-metadata.js'
import { ResponseNote } from './response-note.js'
import { ResponseValues } from './response-values.js'
import type { ExtractionReview } from './response-values.js'
import { WorkflowTasks } from './workflow-tasks.js'
import { WorkflowRuns } from './workflow-runs.js'
import { submissionValueLabels } from './value-labels.js'

type DrawerItem = Pick<SubmissionListItem, 'id' | 'formId' | 'version' | 'number' | 'createdAt'>
type MetadataStatuses = SubmissionsPage['form']['statuses']

export function SubmissionDrawer({ item, onClose, onRestoreFocus, pluginActions = [], onActionApplied, editableStatuses, canComment = false, canReadDocuments = false, canRegenerateDocuments = false, canManageWorkflows = false, onHidden }: {
  readonly item: DrawerItem | undefined
  readonly onClose: () => void
  readonly onRestoreFocus: () => void
  readonly pluginActions?: readonly InboxActionDescriptor[]
  readonly onActionApplied?: () => void
  readonly editableStatuses?: MetadataStatuses
  readonly canComment?: boolean
  readonly canReadDocuments?: boolean
  readonly canRegenerateDocuments?: boolean
  readonly canManageWorkflows?: boolean
  readonly onHidden?: () => void
}) {
  return <Dialog.Root open={item !== undefined} onOpenChange={open => { if (!open) onClose() }}>
    {item && <Dialog.Content className={styles.drawer} onCloseAutoFocus={event => {
      event.preventDefault()
      onRestoreFocus()
    }}>
      <DrawerContent key={item.id} item={item} pluginActions={pluginActions} onActionApplied={onActionApplied} editableStatuses={editableStatuses}
        canComment={canComment} canReadDocuments={canReadDocuments} canRegenerateDocuments={canRegenerateDocuments} canManageWorkflows={canManageWorkflows} onHidden={onHidden} />
    </Dialog.Content>}
  </Dialog.Root>
}

function DrawerContent({ item, pluginActions, onActionApplied, editableStatuses, canComment, canReadDocuments, canRegenerateDocuments, canManageWorkflows, onHidden }: {
  readonly item: DrawerItem
  readonly pluginActions: readonly InboxActionDescriptor[]
  readonly onActionApplied: (() => void) | undefined
  readonly editableStatuses: MetadataStatuses | undefined
  readonly canComment: boolean
  readonly canReadDocuments: boolean
  readonly canRegenerateDocuments: boolean
  readonly canManageWorkflows: boolean
  readonly onHidden: (() => void) | undefined
}) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const { t, locale } = useMessages()
  const [revision, setRevision] = useState(0)
  const [message, setMessage] = useState('')
  const { searchParams } = useRoute()
  const currentResponse = searchParams.get('response') === item.id
  const note = currentResponse ? searchParams.get('note') : null
  const task = currentResponse ? searchParams.get('task') : null
  const linkedNote = note && /^evt_[0-9A-HJKMNP-TV-Z]{26}$/u.test(note) ? note : undefined
  const linkedTask = task && /^wft_[0-9A-HJKMNP-TV-Z]{26}$/u.test(task) ? task : undefined
  return <>
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-(--wf-color-control-border)/55 px-5 py-5 sm:px-7">
      <div className="grid min-w-0 gap-1">
        <Dialog.Title>{t('inbox.row', { number: item.number })}</Dialog.Title>
        <Dialog.Description>
          {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.createdAt))}
          {' · '}{t('forms.versionNumber', { version: item.version })}
        </Dialog.Description>
      </div>
      <div className="flex flex-wrap gap-2">
        <PluginActions actions={pluginActions} mode="single" formId={item.formId} ids={[item.id]} onApplied={result => {
          setMessage(result)
          setRevision(current => current + 1)
          onActionApplied?.()
        }} />
        {editableStatuses && <ResponseCorrection id={item.id} onQueued={() => {
          setMessage(t('inbox.correctionQueued'))
          setRevision(current => current + 1)
          onActionApplied?.()
        }} />}
        <Dialog.Close asChild><Button ref={closeButton} variant="secondary">{t('inbox.close')}</Button></Dialog.Close>
      </div>
    </header>
    {message && <p className="mx-5 rounded-lg bg-(--wf-color-primary)/5 px-3 py-2 text-sm sm:mx-7" role="status">{message}</p>}
    <SubmissionContent key={revision + ':' + (linkedNote ?? linkedTask ?? '')} id={item.id} linkedNote={linkedNote} linkedTask={linkedTask} editableStatuses={editableStatuses} canComment={canComment} canReadDocuments={canReadDocuments} canRegenerateDocuments={canRegenerateDocuments} canManageWorkflows={canManageWorkflows}
      onHidden={onHidden} onRestoreFocus={() => closeButton.current?.focus()} onPaymentUpdated={onActionApplied}
      onNoteAdded={() => setMessage(t('inbox.teamNoteAdded'))} onValuesSaved={() => {
        setMessage(t('inbox.responseValuesSaved'))
        onActionApplied?.()
      }} onMetadataSaved={() => {
        setMessage(t('inbox.responseMetadataSaved'))
        onActionApplied?.()
      }} />
  </>
}

function SubmissionContent({ id, linkedNote, linkedTask, editableStatuses, canComment, canReadDocuments, canRegenerateDocuments, canManageWorkflows, onNoteAdded, onMetadataSaved, onValuesSaved, onHidden, onRestoreFocus, onPaymentUpdated }: {
  readonly id: string
  readonly linkedNote: string | undefined
  readonly linkedTask: string | undefined
  readonly editableStatuses: MetadataStatuses | undefined
  readonly canComment: boolean
  readonly canReadDocuments: boolean
  readonly canRegenerateDocuments: boolean
  readonly canManageWorkflows: boolean
  readonly onNoteAdded: () => void
  readonly onMetadataSaved: () => void
  readonly onValuesSaved: () => void
  readonly onPaymentUpdated: (() => void) | undefined
  readonly onHidden: (() => void) | undefined
  readonly onRestoreFocus: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const canHide = onHidden !== undefined
  const canAnalyze = useTenantPermissions().includes('ai:use')
  const canRefund = useTenantPermissions().includes('tenant:manage')
  const load = useCallback(async (signal: AbortSignal) => canHide || canAnalyze
    ? client.submissionRevision(id, signal) : { value: await client.submission(id, null, signal), etag: null }, [client, id, canHide, canAnalyze])
  const [resource, reload] = useResource(load)
  const [tab, setTab] = useState(linkedNote ? 'events' : linkedTask ? 'work-items' : 'answers')
  const [review, setReview] = useState<ExtractionReview>()
  const editorTab = useRef<HTMLButtonElement>(null)
  if (resource.kind === 'loading') return <p role="status" className="px-5">{t('app.loading')}</p>
  if (resource.kind === 'error') return <div className="grid justify-items-start gap-3 px-5">
    <RequestError error={resource.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const { value: detail, etag } = resource.value
  const ai = detail.publication.schema.settings.ai
  const showAnalysis = canAnalyze && Boolean(ai?.summarize || ai?.classify || ai?.extract?.length)
  const canEditValues = editableStatuses !== undefined && !detail.sensitiveValuesHidden
  const notifications = detail.publication.schema.settings.notifications
  const showNotifications = notifications?.respondentReceipt?.enabled === true || (notifications?.team?.recipients.length ?? 0) > 0
  const activeTab = (tab === 'analysis' && !showAnalysis) || (tab === 'edit-values' && !canEditValues) ||
    (tab === 'payment' && !detail.payment) ? 'answers' : tab
  return <Tabs.Root value={activeTab} onValueChange={next => {
    if (next !== 'edit-values') setReview(undefined)
    setTab(next)
  }} className="min-w-0 px-5 pb-5 sm:px-7">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
      <Tabs.List aria-label={t('inbox.detailTabs')}>
        <Tabs.Trigger value="answers">{t('inbox.answers')}</Tabs.Trigger>
        <Tabs.Trigger value="files">{t('inbox.files')}</Tabs.Trigger>
        {detail.payment && <Tabs.Trigger value="payment">{t('inbox.paymentTab')}</Tabs.Trigger>}
        {showAnalysis && <Tabs.Trigger value="analysis">{t('inbox.analysis')}</Tabs.Trigger>}
        {canReadDocuments && <Tabs.Trigger value="documents">{t('inbox.documents')}</Tabs.Trigger>}
        {canManageWorkflows && <Tabs.Trigger value="workflows">{t('workflows.responseWorkflows')}</Tabs.Trigger>}
        <Tabs.Trigger value="work-items">{t('workflows.myTasks')}</Tabs.Trigger>
        <Tabs.Trigger value="events">{t('inbox.timeline')}</Tabs.Trigger>
        {canEditValues && <Tabs.Trigger ref={editorTab} value="edit-values">{t('inbox.editResponseValues')}</Tabs.Trigger>}
        {editableStatuses && <Tabs.Trigger value="metadata">{t('inbox.responseMetadata')}</Tabs.Trigger>}
        {showNotifications && <Tabs.Trigger value="notifications">{t('inbox.notifications')}</Tabs.Trigger>}
      </Tabs.List>
      {onHidden && etag && <RemovalButton label={t('inbox.hideResponse')} title={t('inbox.hideResponseTitle', { number: detail.number })}
        description={t('inbox.hideResponseDescription')} onRemove={() => client.hideSubmission(id, etag)}
        onRemoved={onHidden} onReload={reload} onRestoreFocus={onRestoreFocus} />}
    </div>
    <Tabs.Content value="answers"><SnapshotAnswers detail={detail} /></Tabs.Content>
    <Tabs.Content value="files"><Attachments files={detail.files} /></Tabs.Content>
    {detail.payment && <Tabs.Content value="payment"><PaymentPanel id={id} payment={detail.payment} canRefund={canRefund}
      onReload={() => { reload(); onPaymentUpdated?.() }} /></Tabs.Content>}
    {showAnalysis && etag && <Tabs.Content value="analysis"><AiPanel key={etag} detail={detail} etag={etag} onReload={reload}
      {...(canEditValues && { onReview: (selection: ExtractionReview) => {
        setReview(selection)
        setTab('edit-values')
        editorTab.current?.focus()
      } })} /></Tabs.Content>}
    {canReadDocuments && <Tabs.Content value="documents"><DocumentsTab submissionId={id} canRegenerate={canRegenerateDocuments} /></Tabs.Content>}
    {canManageWorkflows && <Tabs.Content value="workflows"><WorkflowRuns submissionId={id} /></Tabs.Content>}
    <Tabs.Content value="work-items"><WorkflowTasks submissionId={id} {...(linkedTask && { linkedTask })} /></Tabs.Content>
    <Tabs.Content value="events" className="grid gap-3">
      {canComment && <ResponseNote id={id} onAdded={() => { onNoteAdded(); reload() }} />}
      <Timeline detail={detail} linkedNote={linkedNote} />
    </Tabs.Content>
    {canEditValues && <Tabs.Content value="edit-values"><ResponseValues id={id} {...(review && { review })} onSaved={() => {
      setReview(undefined)
      setTab('answers')
      onValuesSaved()
      reload()
    }} /></Tabs.Content>}
    {editableStatuses && <Tabs.Content value="metadata"><ResponseMetadata id={id} statuses={editableStatuses} onSaved={() => {
      onMetadataSaved()
      reload()
    }} /></Tabs.Content>}
    {showNotifications && <Tabs.Content value="notifications"><DeliverySummary id={id} /></Tabs.Content>}
  </Tabs.Root>
}

const readonlyUploads: FormViewProps['uploads'] = { async upload() { throw new Error('Stored responses are read only') } }
const noDataSource: FormViewProps['dataSource'] = async () => []

function SnapshotAnswers({ detail }: { readonly detail: SubmissionDetail }) {
  const canReadForms = useWorkspacePermission('forms:read') && !detail.sensitiveValuesHidden
  const { t } = useMessages()
  const { shuffleSeed: seed } = detail
  const [shownOrder, setShownOrder] = useState(false)
  const original = detail.publication.schema
  const schema = useMemo(() => seed !== undefined && shownOrder ? shuffleForm(original, seed) : original, [original, seed, shownOrder])
  const load = useCallback((signal: AbortSignal) =>
    canReadForms ? loadPublicationModules(signal, detail.formId, detail.publication.pluginLock) : Promise.resolve(null),
  [canReadForms, detail])
  const [modules] = useResource(load)
  const locale = typeof detail.meta.locale === 'string' && schema.settings.locales.includes(detail.meta.locale)
    ? detail.meta.locale : schema.settings.defaultLocale
  const ready = modules.kind === 'ready' ? modules.value : null
  const renderer = useMemo(() => ready ? createPublishedRendererEngine(schema, ready.engineRegistry, {
    now: detail.createdAt, timezone: 'UTC', locale,
  }, detail.values) : null, [detail.createdAt, detail.values, locale, ready, schema])
  const messages = useMemo(() => createAdminI18n(languageOf(locale)), [locale])
  const translate: FormViewProps['t'] = (key, parameters) => {
    const values = Object.fromEntries(Object.entries(parameters ?? {}).flatMap(([name, value]) =>
      typeof value === 'string' || typeof value === 'number' ? [[name, value] as const] : []))
    return ready?.messages.get(locale)?.get(key) ?? messages.t(key as Message, values)
  }
  const hasValues = Object.keys(detail.values).length > 0
  const answers = ready && renderer?.engine && !renderer.hasUnavailableFields
    ? <FormView key={String(shownOrder)} mode="readonly" revealHidden schema={schema}
      engine={renderer.engine} registry={ready.fieldRegistry} pageIds={schema.pages.map(page => page.id)}
      uploads={readonlyUploads} dataSource={noDataSource} locale={locale} t={translate} />
    : hasValues ? <StoredValues values={detail.values} schema={schema} locale={locale} />
      : <p className="text-sm text-(--wf-color-muted)">{t('inbox.noValues')}</p>
  const late = detail.meta.timeLimit === 'exceeded'
  const canReorder = seed !== undefined && hasValues
  if (!late && !canReorder) return answers
  return <div className="grid min-w-0 gap-4">
    {late && <p className="m-0"><Badge tone="danger">{t('inbox.timeExceeded')}</Badge></p>}
    {canReorder && <Field label={t('inbox.shownOrder')} description={t('inbox.shownOrderDescription')}>{control =>
      <Switch {...control} checked={shownOrder} onCheckedChange={setShownOrder} />}</Field>}
    {answers}
  </div>
}

function StoredValues({ values, schema, locale }: {
  readonly values: Readonly<Record<string, unknown>>
  readonly schema: FormSchema
  readonly locale: string
}) {
  const { t } = useMessages()
  const labels = submissionValueLabels(schema, values, locale)
  return <dl className="m-0 grid gap-2">
    {[...labels].map(([key, label]) => <div key={key} className="grid gap-1 rounded-xl border border-(--wf-color-control-border)/60 p-3">
      <dt className="text-sm font-semibold wrap-anywhere">{label}</dt>
      <dd className="m-0 text-sm wrap-anywhere whitespace-pre-wrap">
        {displayValue(values[key], t('inbox.yes'), t('inbox.no'))}
      </dd>
    </div>)}
  </dl>
}

function displayValue(value: unknown, yes: string, no: string): string {
  if (value === undefined || value === null || value === '') return '—'
  if (typeof value === 'boolean') return value ? yes : no
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) return value.join(', ')
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)
}

const fileStatus = { clean: 'inbox.fileReady', quarantined: 'inbox.filePending', rejected: 'inbox.fileRejected' } as const

function Attachments({ files }: { readonly files: readonly SubmissionAttachment[] }) {
  const { t, locale } = useMessages()
  const tenantId = useActiveTenantId()
  const action = useAction()
  const size = new Intl.NumberFormat(locale, { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 1 })
  if (!files.length) return <p className="text-sm text-(--wf-color-muted)">{t('inbox.noFiles')}</p>
  return <>
    <ul className="m-0 grid list-none gap-2 p-0">
      {files.map(file => <li key={file.fileId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-(--wf-color-control-border)/65 px-3 py-2.5">
        <div className="min-w-0">
          <p className="m-0 font-medium wrap-anywhere">{file.name}</p>
          <p className="m-0 text-sm text-(--wf-color-muted)">{size.format(file.size / 1024)}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={file.status === 'rejected' ? 'danger' : 'neutral'}>{t(fileStatus[file.status])}</Badge>
          {file.status === 'clean' && <Button variant="secondary" disabled={action.busy} onClick={() => void action.run(async () => {
            if (!tenantId) throw new WrongformApiError(403, 'auth.forbidden')
            const url = `/api/v1/files/${encodeURIComponent(file.fileId)}/download?${new URLSearchParams({ tenant: tenantId })}`
            const response = await fetchAdmin(url, { method: 'HEAD', headers: { 'X-WF-Tenant': tenantId },
              credentials: 'same-origin', cache: 'no-store', redirect: 'error' })
            if (!response.ok) throw new WrongformApiError(response.status, response.status === 404 ? 'file.not_found' : 'http.failed')
            const download = document.createElement('a')
            download.href = url
            download.download = file.name
            download.rel = 'noopener noreferrer'
            download.click()
          })}>{t('inbox.download')}</Button>}
        </div>
      </li>)}
    </ul>
    <RequestError error={action.error} />
  </>
}

const eventLabels = { created: 'inbox.eventCreated', file_rejected: 'inbox.fileRejected', edited: 'inbox.eventEdited',
  tagged: 'inbox.eventTagged', status_changed: 'inbox.eventStatus', note: 'inbox.eventNote', assigned: 'inbox.eventAssigned',
  anonymized: 'inbox.eventAnonymized', correction_requested: 'inbox.eventCorrectionRequested', correction_completed: 'inbox.eventCorrectionCompleted' } as const

function Timeline({ detail, linkedNote }: { readonly detail: SubmissionDetail; readonly linkedNote: string | undefined }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const action = useAction()
  const [events, setEvents] = useState(detail.events)
  const [cursor, setCursor] = useState(detail.nextEventCursor)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <div className="grid gap-3">
    {events.length > 0 ? <ol className="m-0 grid list-none gap-2 p-0">
      {events.map(event => {
        const label = Object.hasOwn(eventLabels, event.type) ? eventLabels[event.type as keyof typeof eventLabels] : undefined
        const focused = event.type === 'note' && event.id === linkedNote
        return <li key={event.id} className={'grid gap-1 rounded-xl border px-3 py-2.5 ' +
          (focused ? 'border-(--wf-color-primary) bg-(--wf-color-primary)/5' : 'border-(--wf-color-control-border)/70')}>
          <span className="font-medium">{label ? t(label) : event.type}</span>
          {event.type === 'note' && typeof event.data.text === 'string' && <p className="m-0 text-sm wrap-anywhere whitespace-pre-wrap">{event.data.text}</p>}
          <time className="text-sm text-(--wf-color-muted)" dateTime={event.createdAt}>{date.format(new Date(event.createdAt))}</time>
        </li>
      })}
    </ol> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.noEvents')}</p>}
    <RequestError error={action.error} />
    {cursor && <Button variant="secondary" className="justify-self-start" disabled={action.busy} onClick={() => void action.run(async () => {
      const next = await client.submission(detail.id, cursor)
      setEvents(previous => [...previous, ...next.events])
      setCursor(next.nextEventCursor)
    })}>{t('inbox.older')}</Button>}
  </div>
}
