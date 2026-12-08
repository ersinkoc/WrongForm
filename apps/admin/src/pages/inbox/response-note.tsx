import type { SubmissionAssignee } from '@wrongform/sdk'
import { Button, Field, Input, Select, Textarea } from '@wrongform/ui'
import { useCallback, useDeferredValue, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

function MentionPicker({ id, selected, disabled, onSelect }: {
  readonly id: string
  readonly selected: readonly SubmissionAssignee[]
  readonly disabled: boolean
  readonly onSelect: (member: SubmissionAssignee) => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const [query, setQuery] = useState('')
  const search = useDeferredValue(query.trim())
  const load = useCallback((signal: AbortSignal) => client.findSubmissionNoteMentions(id, search, signal), [client, id, search])
  const [result, reload] = useResource(load)
  const choices = result.kind === 'ready' ? result.value.items.filter(member => !selected.some(item => item.id === member.id)) : []
  return <div className="grid gap-2 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-2.5">
    <Field label={t('inbox.findMention')}>{control => <Input {...control} type="search" maxLength={120} value={query} disabled={disabled}
      onChange={event => setQuery(event.currentTarget.value)} />}</Field>
    {result.kind === 'ready' && choices.length > 0 && <Field label={t('inbox.chooseMention')}>{control =>
      <Select key={selected.length} triggerProps={control} disabled={disabled || search !== query.trim()} placeholder={t('inbox.chooseMention')}
        options={choices.map(member => ({ value: member.id, label: choices.some(other => other.id !== member.id && other.name === member.name)
          ? member.name + ' · ' + member.id.slice(-8) : member.name }))}
        onValueChange={value => {
          const member = choices.find(item => item.id === value)
          if (member) { onSelect(member); setQuery('') }
        }} />}</Field>}
    {result.kind === 'ready' && !choices.length && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.noAssignees')}</p>}
    {result.kind === 'loading' && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('app.loading')}</p>}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={result.error} /><Button type="button" variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
  </div>
}

export function ResponseNote({ id, onAdded }: { readonly id: string; readonly onAdded: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const action = useAction()
  const makeKey = useCreationKey()
  const submitted = useRef(0)
  const [draft, setDraft] = useState('')
  const [showMentions, setShowMentions] = useState(false)
  const [mentions, setMentions] = useState<readonly SubmissionAssignee[]>([])
  const text = draft.trim()
  const mentionUserIds = mentions.map(member => member.id).sort()
  return <form className="grid min-w-0 gap-2.5 rounded-2xl bg-(--wf-color-background) p-3.5" aria-busy={action.busy} onSubmit={event => {
    event.preventDefault()
    if (!text || action.busy) return
    void action.run(async () => {
      await client.addSubmissionNote(id, { text, ...(mentionUserIds.length > 0 && { mentionUserIds }) }, makeKey([id, submitted.current, text, ...mentionUserIds]))
      submitted.current += 1
      setDraft('')
      setMentions([])
      setShowMentions(false)
      onAdded()
    })
  }}>
    <Field label={t('inbox.teamNote')}>{control => <Textarea {...control} rows={3} maxLength={4000} value={draft} disabled={action.busy}
      onChange={event => setDraft(event.currentTarget.value)} />}</Field>
    {mentions.length > 0 && <ul aria-label={t('inbox.noteMentions')} className="m-0 flex list-none flex-wrap gap-1 p-0">
      {mentions.map(member => <li key={member.id}>
        <Button type="button" variant="secondary" disabled={action.busy}
          aria-label={t('inbox.removeMention', { name: member.name })}
          onClick={() => setMentions(current => current.filter(item => item.id !== member.id))}>@{member.name} <span aria-hidden="true">×</span></Button>
      </li>)}
    </ul>}
    {showMentions && <MentionPicker id={id} selected={mentions} disabled={action.busy || mentions.length >= 10}
      onSelect={member => setMentions(current => [...current, member])} />}
    <RequestError error={action.error} />
    <div className="flex flex-wrap justify-between gap-2">
      <Button type="button" variant="ghost" aria-expanded={showMentions} disabled={action.busy || (!showMentions && mentions.length >= 10)}
        onClick={() => setShowMentions(current => !current)}>{t('inbox.noteMentions')}</Button>
      <Button type="submit" disabled={action.busy || !text}>{t('inbox.addTeamNote')}</Button>
    </div>
  </form>
}
