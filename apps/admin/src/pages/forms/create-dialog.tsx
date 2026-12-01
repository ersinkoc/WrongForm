import type { FormMetadata } from '@wrongform/sdk'
import { AddIcon, Button, Dialog, Field, Input, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useCreationKey, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function CreateFormDialog({ onCreated }: { readonly onCreated: (form: FormMetadata) => void }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button><AddIcon width={16} height={16} />{t('forms.new')}</Button></Dialog.Trigger>
    {open && <CreateFormPanel onCreated={form => {
      setOpen(false)
      onCreated(form)
    }} />}
  </Dialog.Root>
}

function CreateFormPanel({ onCreated }: { readonly onCreated: (form: FormMetadata) => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => collectPages(client.formWorkspaceOptions, signal), [client])
  const [result, retry] = useResource(load)
  const [name, setName] = useState('')
  const [selected, setSelected] = useState('')
  const { busy, error, run } = useAction()
  const keyFor = useCreationKey()
  const locations = result.kind === 'ready' ? result.value : []
  const workspaceId = locations.length === 1 ? locations[0]?.id : selected
  const title = name.trim()

  return <Dialog.Content className="grid gap-3"
    onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
    <Dialog.Title>{t('forms.new')}</Dialog.Title>
    <Dialog.Description>{t('forms.newDescription')}</Dialog.Description>
    <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
      event.preventDefault()
      if (!title || !workspaceId) return
      const input = { title, workspaceId }
      void run(async () => onCreated(await client.createBlankForm(input, keyFor(input))))
    }}>
      <Field label={t('forms.title')} required>{control => (
        <Input {...control} value={name} onChange={event => setName(event.target.value)} maxLength={200} disabled={busy} />
      )}</Field>
      {result.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
      {result.kind === 'error' && <div>
        <RequestError error={result.error} /><Button type="button" variant="secondary" onClick={retry}>{t('app.retry')}</Button>
      </div>}
      {result.kind === 'ready' && !locations.length && <p role="status">{t('forms.noLocation')}</p>}
      {locations.length > 1 && <Field label={t('forms.location')} required>{control => (
        <Select triggerProps={control} disabled={busy} value={selected} onValueChange={setSelected} placeholder={t('forms.pickLocation')}
          options={locations.toSorted((a, b) => a.name.localeCompare(b.name, locale)).map(({ id, name }) => ({ value: id, label: name }))} />
      )}</Field>}
      <RequestError error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" type="button" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={busy || !title || !workspaceId}>{t('forms.create')}</Button>
      </div>
    </form>
  </Dialog.Content>
}
