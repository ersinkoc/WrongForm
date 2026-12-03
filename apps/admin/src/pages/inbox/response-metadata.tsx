import { WrongformApiError } from '@wrongform/sdk'
import type { PatchSubmissionMetadata, Revision, SubmissionAssignee, SubmissionDetail, SubmissionsPage } from '@wrongform/sdk'
import { Button, Field, Input, Select, Skeleton } from '@wrongform/ui'
import { AddIcon, CloseIcon } from '@wrongform/ui/icons'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { AssigneeField } from './bulk.js'

type Statuses = SubmissionsPage['form']['statuses']

export function ResponseMetadata({ id, statuses, onSaved }: { readonly id: string; readonly statuses: Statuses; readonly onSaved: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const read = useCallback((signal: AbortSignal) => client.submissionRevision(id, signal), [client, id])
  const [record, reload] = useResource(read)
  if (record.kind === 'loading') return <div role="status" aria-label={t('app.loading')}><Skeleton className="h-28 rounded-2xl" /></div>
  if (record.kind === 'error') return <div className="grid justify-items-start gap-2">
    <RequestError error={record.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  return <MetadataFields key={record.value.etag} record={record.value} statuses={statuses} onSaved={onSaved} onReload={reload} />
}

function MetadataFields({ record, statuses, onSaved, onReload }: { readonly record: Revision<SubmissionDetail>;
  readonly statuses: Statuses; readonly onSaved: () => void; readonly onReload: () => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const action = useAction()
  const detail = record.value
  const [status, setStatus] = useState(detail.status)
  const [assignee, setAssignee] = useState<SubmissionAssignee | null>(detail.assigneeId === null ? null : {
    id: detail.assigneeId, name: t('inbox.assigneeRef', { ref: detail.assigneeId.slice(-6) }),
  })
  const [tags, setTags] = useState<readonly string[]>([...new Set(detail.tags)])
  const [input, setInput] = useState('')
  const draft = input.trim()
  const canAdd = Boolean(draft && tags.length < 32 && !tags.includes(draft))
  const tagChanged = tags.length !== detail.tags.length || tags.some(tag => !detail.tags.includes(tag))
  const assigneeId = assignee?.id ?? null
  const patch: PatchSubmissionMetadata = {
    ...(status !== detail.status && { status }), ...(assigneeId !== detail.assigneeId && { assigneeId }), ...(tagChanged && { tags: [...tags] }),
  }
  const dirty = Object.keys(patch).length > 0
  const stale = action.error instanceof WrongformApiError && action.error.code === 'conflict.stale'
  const options = statuses.map(item => ({ value: item.key, label: item.label[locale] ?? item.label.en ?? item.key }))
  if (!options.some(option => option.value === detail.status)) options.unshift({ value: detail.status, label: detail.status })

  function addTag() {
    if (!canAdd) return
    setTags(previous => [...previous, draft])
    setInput('')
  }

  return <form className="grid min-w-0 gap-4" aria-busy={action.busy} onSubmit={event => {
    event.preventDefault()
    if (!dirty) return
    void action.run(async () => {
      await client.updateSubmissionMetadata(detail.id, patch, record.etag)
      onSaved()
    })
  }}>
    <Field label={t('inbox.status')}>{control => <Select triggerProps={control} disabled={action.busy} value={status} options={options} onValueChange={setStatus} />}</Field>
    <AssigneeField formId={detail.formId} value={assignee} onChange={setAssignee} disabled={action.busy} />
    <div className="grid gap-2 rounded-2xl bg-(--wf-color-background) p-3.5">
      {tags.length > 0 && <ul aria-label={t('inbox.tags')} className="m-0 flex list-none flex-wrap gap-1.5 p-0">{tags.map(tag => <li key={tag} className="max-w-full">
        <button type="button" className="flex max-w-full items-center gap-1.5 rounded-full border border-(--wf-color-border) bg-(--wf-color-surface) px-2.5 py-1 text-xs focus-visible:outline-2"
          disabled={action.busy} aria-label={t('inbox.removeResponseTag', { tag })} onClick={() => setTags(previous => previous.filter(value => value !== tag))}>
          <span className="truncate">{tag}</span><CloseIcon width={12} height={12} aria-hidden="true" />
        </button>
      </li>)}</ul>}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <Field label={t('inbox.responseTag')}>{control => <Input {...control} maxLength={64} disabled={action.busy || tags.length >= 32}
          value={input} onChange={event => setInput(event.currentTarget.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); addTag() }
          }} />}</Field>
        <Button type="button" variant="secondary" disabled={action.busy || !canAdd} onClick={addTag}>
          <AddIcon width={16} height={16} />{t('inbox.addResponseTag')}
        </Button>
      </div>
      {tags.length >= 32 && <p className="m-0 text-xs text-(--wf-color-muted)">{t('inbox.responseTagLimit')}</p>}
    </div>
    {stale ? <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t('inbox.responseStale')}</p> : <RequestError error={action.error} />}
    <div className="flex flex-wrap justify-end gap-2">
      {stale && <Button variant="secondary" disabled={action.busy} onClick={onReload}>{t('inbox.reloadResponse')}</Button>}
      <Button type="submit" disabled={action.busy || !dirty || stale}>{t('settings.save')}</Button>
    </div>
  </form>
}
