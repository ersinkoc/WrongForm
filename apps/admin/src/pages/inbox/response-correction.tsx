import { WrongformApiError } from '@wrongform/sdk'
import { Button, CheckboxGroup, Dialog, Field, Input, RadioGroup, Textarea } from '@wrongform/ui'
import { MailIcon } from '@wrongform/ui/icons'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function ResponseCorrection({ id, onQueued }: { readonly id: string; readonly onQueued: () => void }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary"><MailIcon width={16} height={16} aria-hidden="true" />
      {t('inbox.requestCorrection')}
    </Button></Dialog.Trigger>
    {open && <CorrectionDialog id={id} onQueued={() => { setOpen(false); onQueued() }} />}
  </Dialog.Root>
}

function CorrectionDialog({ id, onQueued }: { readonly id: string; readonly onQueued: () => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.submissionEditContext(id, signal), [client, id])
  const [resource, reload] = useResource(load)
  const action = useAction()
  const keyFor = useCreationKey()
  const [note, setNote] = useState('')
  const [mode, setMode] = useState<'all' | 'selected'>('all')
  const [selected, setSelected] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [attemptedRevision, setAttemptedRevision] = useState<string>()
  const ready = resource.kind === 'ready' ? resource.value : undefined
  const correction = ready?.value.correction
  const stale = action.error instanceof WrongformApiError && action.error.code === 'conflict.stale' && attemptedRevision === ready?.etag
  const options = (correction?.fields ?? []).map(({ key, label }) => ({ value: key,
    label: label[locale] || label[ready?.value.form.schema.settings.defaultLocale ?? 'en'] || Object.values(label)[0] || key,
    disabled: action.busy || (selected.length >= 200 && !selected.includes(key)),
  }))
  const chosen = options.filter(option => selected.includes(option.value)).map(option => option.value)
  const visible = options.filter(option => option.label.toLocaleLowerCase(locale).includes(search.trim().toLocaleLowerCase(locale)))
  const message = note.trim()

  function send() {
    if (!ready || !correction?.verifiedRecipient || !options.length || !message || stale || (mode === 'selected' && !chosen.length)) return
    const input = { note: message, fieldKeys: mode === 'selected' ? chosen : null }
    void action.run(async () => {
      setAttemptedRevision(ready.etag)
      await client.requestSubmissionCorrection(id, input, ready.etag, keyFor([id, input]))
      onQueued()
    })
  }

  const available = correction?.verifiedRecipient === true && options.length > 0
  return <Dialog.Content className="grid min-w-0 gap-4 overflow-auto"
    onEscapeKeyDown={event => { if (action.busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (action.busy) event.preventDefault() }}>
    <div className="grid gap-1">
      <Dialog.Title>{t('inbox.requestCorrection')}</Dialog.Title>
      <Dialog.Description>{t('inbox.correctionDescription')}</Dialog.Description>
    </div>
    {resource.kind === 'loading' && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('app.loading')}</p>}
    {resource.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={resource.error} />
      <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {ready && !available && <p role="status" className="m-0 rounded-xl bg-(--wf-color-background) px-4 py-3 text-sm">
      {t(correction?.verifiedRecipient ? 'inbox.correctionNoFields' : 'inbox.correctionUnverified')}
    </p>}
    <form className="grid min-w-0 gap-4" aria-busy={action.busy} onSubmit={event => { event.preventDefault(); send() }}>
      {available && <>
        <Field label={t('inbox.correctionNote')} required>{control => <Textarea {...control} rows={3} maxLength={2000}
          disabled={action.busy} value={note} onChange={event => setNote(event.currentTarget.value)} />}</Field>
        <RadioGroup aria-label={t('inbox.correctionScope')} value={mode} disabled={action.busy} onValueChange={value => {
          setMode(value === 'selected' ? 'selected' : 'all')
        }} options={[{ value: 'all', label: t('inbox.correctionAll') }, { value: 'selected', label: t('inbox.correctionSelected') }]} />
        {mode === 'selected' && <div className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-3">
          {options.length > 8 && <Input aria-label={t('inbox.correctionSearch')} placeholder={t('inbox.correctionSearch')}
            value={search} disabled={action.busy} onChange={event => setSearch(event.currentTarget.value)} />}
          {visible.length > 0 ? <CheckboxGroup className="max-h-44 overflow-y-auto" aria-label={t('inbox.correctionFields')}
            options={visible} value={selected} onValueChange={setSelected} /> : <p className="m-0 text-sm">{t('inbox.correctionEmpty')}</p>}
        </div>}
      </>}
      <RequestError error={action.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button disabled={action.busy} variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
        {stale && <Button variant="secondary" onClick={reload}>{t('inbox.correctionReload')}</Button>}
        {available && <Button type="submit" disabled={action.busy || stale || !message || (mode === 'selected' && !chosen.length)}>
          {t('inbox.correctionSend')}
        </Button>}
      </div>
    </form>
  </Dialog.Content>
}
