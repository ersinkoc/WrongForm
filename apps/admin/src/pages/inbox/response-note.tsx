import { Button, Field, Textarea } from '@wrongform/ui'
import { useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function ResponseNote({ id, onAdded }: { readonly id: string; readonly onAdded: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const action = useAction()
  const makeKey = useCreationKey()
  const [draft, setDraft] = useState('')
  const text = draft.trim()
  return <form className="grid min-w-0 gap-2.5 rounded-2xl bg-(--wf-color-background) p-3.5" aria-busy={action.busy} onSubmit={event => {
    event.preventDefault()
    if (!text) return
    void action.run(async () => {
      await client.addSubmissionNote(id, { text }, makeKey([id, text]))
      onAdded()
    })
  }}>
    <Field label={t('inbox.teamNote')}>{control => <Textarea {...control} rows={3} maxLength={4000} value={draft} disabled={action.busy}
      onChange={event => setDraft(event.currentTarget.value)} />}</Field>
    <RequestError error={action.error} />
    <Button className="justify-self-end" type="submit" disabled={action.busy || !text}>{t('inbox.addTeamNote')}</Button>
  </form>
}
