import type { Query, Revision, SavedView, SavedViewVisibility } from '@wrongform/sdk'
import { Badge, Button, Dialog, Field, Input, Select } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { RemovalButton } from './removal-confirmation.js'

const manual = '$manual'

export function SavedViewControls({ formId, query, views, active, modified, canShare, disabled, onSelect, onSaved, onDeleted, onRestoreFocus }: {
  readonly formId: string
  readonly query: Query
  readonly views: readonly SavedView[]
  readonly active: Revision<SavedView> | undefined
  readonly modified: boolean
  readonly canShare: boolean
  readonly disabled: boolean
  readonly onRestoreFocus: () => void
  readonly onDeleted: () => void
  readonly onSelect: (id: string | undefined) => void
  readonly onSaved: (view: Revision<SavedView>) => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const [dialog, setDialog] = useState<'new' | 'edit'>()
  const trigger = useRef<HTMLButtonElement>(null)
  const editable = active && (active.value.visibility === 'personal' || canShare) ? active : undefined

  return <div className="flex flex-wrap items-end gap-2 max-sm:col-span-2">
    <div className="min-w-36 flex-1 sm:flex-none">
      <Field label={t('inbox.view')}>{control => <Select triggerProps={control} value={active?.value.id ?? manual} disabled={disabled}
        onValueChange={value => onSelect(value === manual ? undefined : value)}
        options={[{ value: manual, label: t('inbox.manualView') }, ...views.map(view => ({
          value: view.id, label: view.visibility === 'shared' ? view.name + ' · ' + t('inbox.shared') : view.name,
        }))]} />}</Field>
    </div>
    {active && modified && <Badge className="mb-1.5">{t('inbox.viewModified')}</Badge>}
    <Button variant="secondary" disabled={disabled} onClick={event => {
      trigger.current = event.currentTarget
      setDialog('new')
    }}>{t('inbox.saveView')}</Button>
    {editable && <Button variant="ghost" disabled={disabled} onClick={event => {
      trigger.current = event.currentTarget
      setDialog('edit')
    }}>{t('inbox.editView')}</Button>}
    {editable && <RemovalButton label={t('inbox.deleteView')} title={t('inbox.deleteViewTitle', { name: editable.value.name })}
      description={t('inbox.deleteViewDescription')} disabled={disabled}
      onRemove={() => client.deleteSavedView(formId, editable.value.id, editable.etag)}
      onRemoved={onDeleted} onReload={() => onSelect(editable.value.id)} onRestoreFocus={onRestoreFocus} />}
    <Dialog.Root open={dialog !== undefined} onOpenChange={open => { if (!open) setDialog(undefined) }}>
      {dialog && <ViewEditor formId={formId} query={query} current={dialog === 'edit' ? active : undefined}
        canShare={canShare} onSaved={view => { onSaved(view); setDialog(undefined) }} onRestoreFocus={() => {
          if (trigger.current?.isConnected) trigger.current.focus()
          else onRestoreFocus()
        }} />}
    </Dialog.Root>
  </div>
}

function ViewEditor({ formId, query, current, canShare, onSaved, onRestoreFocus }: {
  readonly formId: string
  readonly query: Query
  readonly current: Revision<SavedView> | undefined
  readonly onRestoreFocus: () => void
  readonly canShare: boolean
  readonly onSaved: (view: Revision<SavedView>) => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const [name, setName] = useState(current?.value.name ?? '')
  const [visibility, setVisibility] = useState<SavedViewVisibility>(current?.value.visibility ?? 'personal')
  const keyed = useCreationKey()
  const action = useAction()

  function save() {
    const input = { name: name.trim(), visibility, query }
    if (!input.name) return
    void action.run(async () => {
      const updated = current ? await client.updateSavedView(formId, current.value.id, input, current.etag)
        : await client.createSavedView(formId, input, keyed(input))
      onSaved(updated)
    })
  }
  return <Dialog.Content className="grid gap-4"
    onEscapeKeyDown={event => { if (action.busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (action.busy) event.preventDefault() }}
    onCloseAutoFocus={event => { event.preventDefault(); onRestoreFocus() }}>
    <Dialog.Title>{t(current ? 'inbox.editView' : 'inbox.saveView')}</Dialog.Title>
    <Dialog.Description>{t('inbox.viewDescription')}</Dialog.Description>
    <form className="grid gap-3" aria-busy={action.busy} onSubmit={event => { event.preventDefault(); save() }}>
      <Field label={t('inbox.viewName')} required>{control =>
        <Input {...control} autoComplete="off" disabled={action.busy} maxLength={120} value={name} onChange={event => setName(event.target.value)} />
      }</Field>
      {canShare && <Field label={t('inbox.visibility')}>{control => <Select triggerProps={control} value={visibility} disabled={action.busy}
        options={[{ value: 'personal', label: t('inbox.personal') }, { value: 'shared', label: t('inbox.shared') }]}
        onValueChange={value => setVisibility(value === 'shared' ? 'shared' : 'personal')} />}</Field>}
      <RequestError error={action.error} />
      <div className="flex justify-end gap-2">
        <Dialog.Close asChild><Button disabled={action.busy} variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={action.busy || !name.trim()}>{t('settings.save')}</Button>
      </div>
    </form>
  </Dialog.Content>
}
