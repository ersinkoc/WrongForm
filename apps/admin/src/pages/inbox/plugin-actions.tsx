import type { InboxActionDescriptor, InboxActionMode, InboxActionResult } from '@wrongform/sdk'
import { Button, Dialog, DropdownMenu } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { ActionParameters, readSimpleParameters, simpleParameterFields } from './action-parameters.js'

function localText(text: Readonly<Record<string, string>>, locale: string) {
  return text[locale] || Object.values(text)[0] || ''
}

export function PluginActions({ actions, mode, formId, ids, onApplied, onRestoreFocus }: {
  readonly actions: readonly InboxActionDescriptor[]
  readonly mode: InboxActionMode
  readonly formId: string
  readonly ids: readonly string[]
  readonly onApplied: (message: string) => void
  readonly onRestoreFocus?: () => void
}) {
  const { t, locale } = useMessages()
  const [selected, setSelected] = useState<InboxActionDescriptor>()
  const trigger = useRef<HTMLButtonElement>(null)
  const committed = useRef<InboxActionResult | undefined>(undefined)
  if (!actions.length || !ids.length) return null

  return <>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild><Button ref={trigger} variant="secondary">{t('inbox.pluginActions')}</Button></DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        {actions.map(action => <DropdownMenu.Item key={action.pluginId + '/' + action.name} onSelect={() => setSelected(action)}>
          <span className="wrap-anywhere">{localText(action.label, locale) || action.name}</span>
        </DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <Dialog.Root open={selected !== undefined} onOpenChange={open => { if (!open) setSelected(undefined) }}>
      {selected && <PluginActionDialog action={selected} formId={formId} ids={ids} mode={mode}
        onApplied={result => { committed.current = result; setSelected(undefined) }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          const result = committed.current
          if (result) {
            committed.current = undefined
            onApplied((result.message && localText(result.message, locale)) || t('inbox.pluginCompleted'))
            if (onRestoreFocus) { onRestoreFocus(); return }
          }
          trigger.current?.focus()
        }} />}
    </Dialog.Root>
  </>
}

function PluginActionDialog({ action, formId, ids, mode, onApplied, onCloseAutoFocus }: {
  readonly action: InboxActionDescriptor
  readonly formId: string
  readonly ids: readonly string[]
  readonly mode: InboxActionMode
  readonly onApplied: (result: InboxActionResult) => void
  readonly onCloseAutoFocus: (event: Event) => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const request = useAction()
  const [jsonError, setJsonError] = useState(false)
  const fields = action.paramsSchema && simpleParameterFields(action.paramsSchema)

  function run(form: HTMLFormElement) {
    const data = new FormData(form)
    let params: unknown
    if (fields) params = readSimpleParameters(fields, data)
    else if (action.paramsSchema) {
      try { params = JSON.parse(String(data.get('json') ?? '')) }
      catch { setJsonError(true); return }
    }
    setJsonError(false)
    void request.run(async () => onApplied(await client.runInboxAction(formId, action, { ids, mode, ...(params !== undefined && { params }) })))
  }

  return <Dialog.Content className="grid gap-4" onCloseAutoFocus={onCloseAutoFocus}
    onEscapeKeyDown={event => { if (request.busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (request.busy) event.preventDefault() }}>
    <Dialog.Title>{localText(action.label, locale) || action.name}</Dialog.Title>
    <Dialog.Description>{t('inbox.pluginDescription', { count: ids.length })}</Dialog.Description>
    <form className="grid gap-3" aria-busy={request.busy} onSubmit={event => { event.preventDefault(); run(event.currentTarget) }}>
      {action.paramsSchema && <ActionParameters fields={fields} disabled={request.busy} jsonError={jsonError} />}
      <RequestError error={request.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={request.busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={request.busy}>{t('inbox.pluginRun')}</Button>
      </div>
    </form>
  </Dialog.Content>
}
