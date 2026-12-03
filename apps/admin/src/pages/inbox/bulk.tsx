import type { SubmissionAssignee, SubmissionBulkAction, SubmissionBulkResult, SubmissionsPage } from '@wrongform/sdk'
import { Button, Dialog, Field, Input, Select, Textarea } from '@wrongform/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useCurrentUserId, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'

const actionLabels = {
  setStatus: 'inbox.bulkStatus',
  assign: 'inbox.bulkAssign',
  addTags: 'inbox.bulkAddTags',
  removeTags: 'inbox.bulkRemoveTags',
} as const satisfies Record<SubmissionBulkAction['action'], Message>
const actions = ['setStatus', 'assign', 'addTags', 'removeTags'] as const
const unassigned = '$unassigned'

export function BulkActions({ form, ids, onApplied, onRestoreFocus }: {
  readonly form: SubmissionsPage['form']
  readonly ids: readonly string[]
  readonly onApplied: (result: SubmissionBulkResult) => void
  readonly onRestoreFocus: () => void
}) {
  const { t } = useMessages()
  const [opened, setOpened] = useState(false)
  const committed = useRef<SubmissionBulkResult | null>(null)

  return <Dialog.Root open={opened} onOpenChange={setOpened}>
    <Dialog.Trigger asChild><Button disabled={!ids.length}>{t('inbox.bulkActions')}</Button></Dialog.Trigger>
    {opened && <BulkEditor form={form} ids={ids} onApplied={result => {
      committed.current = result
      setOpened(false)
    }} onCloseAutoFocus={event => {
      const result = committed.current
      if (!result) return
      event.preventDefault()
      committed.current = null
      onApplied(result)
      onRestoreFocus()
    }} />}
  </Dialog.Root>
}

function BulkEditor({ form, ids, onApplied, onCloseAutoFocus }: {
  readonly form: SubmissionsPage['form']
  readonly ids: readonly string[]
  readonly onApplied: (result: SubmissionBulkResult) => void
  readonly onCloseAutoFocus: (event: Event) => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const request = useAction()
  const [action, setAction] = useState<SubmissionBulkAction['action']>('setStatus')
  const [status, setStatus] = useState('')
  const [assignee, setAssignee] = useState<SubmissionAssignee | null>()
  const [tagText, setTagText] = useState('')
  const tags = [...new Set(tagText.split(/\r?\n/u).map(tag => tag.trim()).filter(Boolean))]
  const tagsValid = tags.length > 0 && tags.length <= 32 && tags.every(tag => tag.length <= 64 && !tag.includes('\0'))
  const tagging = action === 'addTags' || action === 'removeTags'
  const invalid = action === 'setStatus' ? !status : action === 'assign' ? assignee === undefined : !tagsValid

  function apply() {
    if (invalid || !ids.length) return
    let update: SubmissionBulkAction
    switch (action) {
      case 'setStatus': update = { action, params: { status } }; break
      case 'assign': update = { action, params: { assigneeId: assignee?.id ?? null } }; break
      case 'addTags':
      case 'removeTags': update = { action, params: { tags } }; break
    }
    void request.run(async () => onApplied(await client.updateSubmissions({ ...update, formId: form.id, ids })))
  }

  return <Dialog.Content className="grid gap-4"
    onEscapeKeyDown={event => { if (request.busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (request.busy) event.preventDefault() }}
    onCloseAutoFocus={onCloseAutoFocus}>
    <Dialog.Title>{t('inbox.bulkActions')}</Dialog.Title>
    <Dialog.Description>{t('inbox.bulkDescription', { count: ids.length })}</Dialog.Description>
    <form className="grid gap-4" aria-busy={request.busy} onSubmit={event => { event.preventDefault(); apply() }}>
      <Field label={t('inbox.bulkAction')}>{control => <Select triggerProps={control} disabled={request.busy}
        value={action} options={actions.map(value => ({ value, label: t(actionLabels[value]) }))}
        onValueChange={value => {
          const next = actions.find(item => item === value)
          if (next) setAction(next)
        }} />}</Field>
      {action === 'setStatus' && <Field label={t('inbox.status')}>{control => <Select triggerProps={control} disabled={request.busy}
        value={status} onValueChange={setStatus} placeholder={t('inbox.chooseStatus')}
        options={form.statuses.map(({ key, label }) => ({ value: key, label: label[locale] || Object.values(label)[0] || key }))} />}</Field>}
      {action === 'assign' && <AssigneeField formId={form.id} value={assignee} onChange={setAssignee} disabled={request.busy} />}
      {tagging && <Field label={t('inbox.tags')} description={t('inbox.bulkTagsHelp')}
        error={tagText.trim() && !tagsValid ? t('inbox.bulkTagsInvalid') : undefined}>{control =>
          <Textarea {...control} rows={4} maxLength={2080} disabled={request.busy}
            value={tagText} onChange={event => setTagText(event.currentTarget.value)} />
      }</Field>}
      <RequestError error={request.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={request.busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={request.busy || invalid}>{t('inbox.bulkApply')}</Button>
      </div>
    </form>
  </Dialog.Content>
}

interface AssigneeInput {
  readonly formId: string
  readonly value: SubmissionAssignee | null | undefined
  readonly onChange: (value: SubmissionAssignee | null) => void
  readonly disabled: boolean
}

export function AssigneeField(props: AssigneeInput) {
  const { t } = useMessages()
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 200)
    return () => clearTimeout(timer)
  }, [input])

  return <div className="grid gap-3">
    <Field label={t('inbox.findAssignee')}>{control =>
      <Input {...control} type="search" autoComplete="off" maxLength={120} disabled={props.disabled}
        value={input} onChange={event => setInput(event.currentTarget.value)} />
    }</Field>
    <AssigneeOptions key={search} search={search} {...props} />
  </div>
}

function AssigneeOptions({ formId, search, value, onChange, disabled }: AssigneeInput & { readonly search: string }) {
  const { t } = useMessages()
  const client = useApi()
  const me = useCurrentUserId()
  const [cursors, setCursors] = useState<(string | null)[]>([null])
  const cursor = cursors.at(-1) ?? null
  const load = useCallback((signal: AbortSignal) => client.submissionAssignees(formId, search, cursor, signal), [client, formId, search, cursor])
  const [result, reload] = useResource(load)
  const page = result.kind === 'ready' ? result.value : undefined
  const selected = value === null ? unassigned : value?.id ?? ''
  const items = page?.items ?? []
  const visible = value && !items.some(member => member.id === value.id) ? [...items, value] : items
  const nameCounts = new Map<string, number>()
  for (const member of visible) nameCounts.set(member.name, (nameCounts.get(member.name) ?? 0) + 1)
  const choices = [
    { value: unassigned, label: t('inbox.unassigned') },
    ...visible.map(member => {
      const suffix = member.id === me ? t('inbox.me') : (nameCounts.get(member.name) ?? 0) > 1 ? member.id.slice(-8) : ''
      return { value: member.id, label: suffix ? member.name + ' · ' + suffix : member.name }
    }),
  ]

  return <>
    <Field label={t('inbox.assignee')}>{control => <Select triggerProps={control} value={selected}
      disabled={disabled} placeholder={t('inbox.chooseAssignee')} options={choices}
      onValueChange={id => {
        if (id === unassigned) { onChange(null); return }
        const member = visible.find(item => item.id === id)
        if (member) onChange(member)
      }} />}</Field>
    {result.kind === 'loading' && <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('app.loading')}</p>}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {page && !items.length && <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('inbox.noAssignees')}</p>}
    {page && (page.nextCursor || cursors.length > 1) && <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={disabled || cursors.length < 2}
        onClick={() => { setCursors(current => current.slice(0, -1)); reload() }}>{t('inbox.previous')}</Button>
      <Button variant="secondary" disabled={disabled || !page.nextCursor}
        onClick={() => { setCursors(current => [...current, page.nextCursor]); reload() }}>{t('inbox.next')}</Button>
    </div>}
  </>
}
