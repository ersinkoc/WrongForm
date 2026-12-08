import { Button, Dialog, Field, Input, Select, Skeleton } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function TaskDelegation({ id, onTransferred }: { readonly id: string; readonly onTransferred: () => void }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('workflows.delegateTask')}</Button></Dialog.Trigger>
    {open && <DelegateDialog id={id} onTransferred={() => { setOpen(false); onTransferred() }} />}
  </Dialog.Root>
}

function DelegateDialog({ id, onTransferred }: { readonly id: string; readonly onTransferred: () => void }) {
  const client = useApi()
  const { t } = useMessages()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const action = useAction()
  const load = useCallback((signal: AbortSignal) => client.workflowTaskAssignees(id, search, signal), [client, id, search])
  const [record, retry] = useResource(load)
  const options = record.kind === 'ready' ? record.value.items.map(member => ({ value: member.id, label: member.name })) : []
  const recipient = options.some(member => member.value === selected) ? selected : ''
  return <Dialog.Content className="grid gap-3"
    onEscapeKeyDown={event => { if (action.busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (action.busy) event.preventDefault() }}>
    <Dialog.Title>{t('workflows.delegateTask')}</Dialog.Title>
    <Dialog.Description>{t('workflows.delegateDescription')}</Dialog.Description>
    <form className="grid gap-3" onSubmit={event => {
      event.preventDefault()
      event.stopPropagation()
      if (!recipient) return
      void action.run(async () => {
        await client.reassignWorkflowTask(id, recipient)
        onTransferred()
      })
    }}>
      <Field label={t('workflows.findTaskMember')}>{control => <Input {...control} value={search} maxLength={120} disabled={action.busy}
        onChange={event => { setSelected(''); setSearch(event.currentTarget.value) }} />}</Field>
      {record.kind === 'loading' && <Skeleton className="h-10" aria-label={t('app.loading')} />}
      {record.kind === 'error' && <div className="grid justify-items-start gap-2">
        <RequestError error={record.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
      </div>}
      {record.kind === 'ready' && <Field label={t('workflows.taskMember')}>{control => <Select triggerProps={control} disabled={action.busy || !options.length}
        value={recipient} options={options} onValueChange={setSelected} placeholder={t(options.length ? 'workflows.taskMember' : 'workflows.noTaskMembers')} />}</Field>}
      <RequestError error={action.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={action.busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={!recipient || action.busy}>{t('workflows.delegateTask')}</Button>
      </div>
    </form>
  </Dialog.Content>
}
