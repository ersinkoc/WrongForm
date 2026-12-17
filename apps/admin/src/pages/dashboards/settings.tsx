import { WrongformApiError } from '@wrongform/sdk'
import type { Dashboard, DashboardDefinition, DashboardScopeOptions, Revision } from '@wrongform/sdk'
import { Button, CheckboxGroup, Dialog, Field, Input, RadioGroup, Select } from '@wrongform/ui'
import { useCallback, useId, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

interface SettingsProps {
  readonly record: Revision<Dashboard>
  readonly onChange: (record: Revision<Dashboard>) => void
}

export function DashboardSettings({ record, onChange }: SettingsProps) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('dashboards.settings')}</Button></Dialog.Trigger>
    {open && <SettingsDialog key={record.etag} record={record} onChange={onChange} onSaved={() => setOpen(false)} />}
  </Dialog.Root>
}

function choices(items: DashboardScopeOptions['items']) {
  return [...items].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map(item => ({ value: item.id, label: item.name }))
}

function SettingsDialog({ record, onChange, onSaved }: SettingsProps & { readonly onSaved: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const original: DashboardDefinition = record.value.definition
  const visibilityLabel = useId()
  const [name, setName] = useState<string>(original.name)
  const [workspaceId, setWorkspace] = useState<string>(original.workspaceId ?? '')
  const [kind, setKind] = useState<'private' | 'tenant' | 'roles'>(original.visibility.kind)
  const [roleKeys, setRoleKeys] = useState<string[]>(original.visibility.kind === 'roles' ? original.visibility.roleKeys : [])
  const { busy, error, run } = useAction()
  const [stale, setStale] = useState(false)
  const load = useCallback((signal: AbortSignal) => Promise.all([
    collectPages((cursor, requestSignal) => client.dashboardScopeOptions('workspaces', cursor, requestSignal), signal),
    collectPages((cursor, requestSignal) => client.dashboardScopeOptions('roles', cursor, requestSignal), signal),
  ]), [client])
  const [targets, reloadTargets] = useResource(load)
  const roles = targets.kind === 'ready' ? choices(targets.value[1]) : []
  const unavailable = roleKeys.filter(key => !roles.some(option => option.value === key))
  const invalidRoles = kind === 'roles' && (roleKeys.length < 1 || roleKeys.length > 64 || unavailable.length > 0)
  return <Dialog.Content className="grid gap-4" onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (busy) event.preventDefault() }}>
    <Dialog.Title>{t('dashboards.settings')}</Dialog.Title>
    <Dialog.Description>{t('dashboards.sharingDescription')}</Dialog.Description>
    {targets.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {targets.kind === 'error' && <div><RequestError error={targets.error} /><Button variant="secondary" onClick={reloadTargets}>{t('app.retry')}</Button></div>}
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault()
      if (targets.kind !== 'ready' || stale || invalidRoles || !name.trim()) return
      void run(async () => {
        const visibility = kind === 'roles' ? { kind, roleKeys } : { kind }
        const definition: DashboardDefinition = { name: name.trim(), visibility, widgets: original.widgets, layout: original.layout,
          ...(workspaceId && { workspaceId }) }
        try {
          onChange(await client.updateDashboard(record.value.id, definition, record.etag))
          onSaved()
        } catch (failure) {
          if (failure instanceof WrongformApiError && failure.code === 'conflict.stale') setStale(true)
          throw failure
        }
      })
    }}>
      <Field label={t('dashboards.name')}>{control => <Input {...control} required maxLength={160} value={name}
        disabled={busy} onChange={event => setName(event.currentTarget.value)} />}</Field>
      {targets.kind === 'ready' && <>
        <Field label={t('dashboards.workspace')}>{control => <Select triggerProps={control} disabled={busy}
          value={workspaceId || 'none'} onValueChange={value => setWorkspace(value === 'none' ? '' : value)}
          options={[{ value: 'none', label: t('dashboards.allWorkspaces') }, ...choices(targets.value[0])]} />}</Field>
        <fieldset className="m-0 grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) p-3" disabled={busy}>
          <legend id={visibilityLabel} className="px-1 text-sm font-medium">{t('dashboards.visibility')}</legend>
          <RadioGroup aria-labelledby={visibilityLabel} value={kind} disabled={busy} onValueChange={value => {
            if (value === 'private' || value === 'tenant' || value === 'roles') setKind(value)
          }} options={[
            { value: 'private', label: t('dashboards.private') },
            { value: 'tenant', label: t('dashboards.organization') },
            { value: 'roles', label: t('dashboards.roles') },
          ]} />
          {kind === 'roles' && <CheckboxGroup aria-label={t('dashboards.roles')} columns={2} value={roleKeys}
            options={[...roles, ...unavailable.map(key => ({ value: key, label: t('dashboards.inactiveRole', { key }) }))].map(option =>
              ({ ...option, disabled: busy || (roleKeys.length >= 64 && !roleKeys.includes(option.value)) }))}
            onValueChange={setRoleKeys} />}
        </fieldset>
      </>}
      <RequestError error={error} />
      {stale && <Button variant="secondary" className="justify-self-start" disabled={busy}
        onClick={() => void run(async () => { onChange(await client.dashboard(record.value.id)) })}>{t('dashboards.reload')}</Button>}
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" type="button" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={busy || stale || invalidRoles || !name.trim() || targets.kind !== 'ready'}>{t('settings.save')}</Button>
      </div>
    </form>
  </Dialog.Content>
}
