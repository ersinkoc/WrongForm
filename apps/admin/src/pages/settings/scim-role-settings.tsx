import { Badge, Button, Field, Input, Select, Skeleton } from '@wrongform/ui'
import type { Revision, ScimGroupOption, ScimRoleMapping, ScimRoleOption } from '@wrongform/sdk'
import { useCallback, useDeferredValue, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../api.js'
import { roleName, useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import { SettingsDialog } from './settings-form.js'

type Rule = ScimRoleMapping['rules'][number]

function GroupTitle({ group }: { readonly group: string }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.scimGroupOption(group, signal), [client, group])
  const [resource] = useResource(load)
  if (resource.kind === 'loading') return <Skeleton className="h-5 w-28 rounded" />
  if (resource.kind === 'error') return <span className="text-sm text-(--wf-color-muted)">{t('scim.groupUnavailable')}</span>
  return <strong className="wrap-anywhere">{resource.value.displayName}</strong>
}

function GroupPicker({ rows, choose, close }: {
  readonly rows: readonly Rule[]
  readonly choose: (option: ScimGroupOption) => void
  readonly close: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search.trim())
  const load = useCallback((cursor?: string | null, signal?: AbortSignal) => client.scimGroupOptions(cursor, signal, query), [client, query])
  return <SettingsDialog title={t('scim.addMapping')} close={close}>
    <Field label={t('scim.groupSearch')}>{control => <Input {...control} type="search" maxLength={160} value={search}
      onChange={event => setSearch(event.currentTarget.value)} />}</Field>
    <PagedTable key={query} heading={false} title={t('scim.groupResults')} load={load} empty={t('scim.noGroups')} columns={[{
      id: 'group', header: t('scim.group'),
      cell: group => <Button variant="ghost" className="max-w-full whitespace-normal text-start"
        disabled={rows.some(row => row.equals === group.id)} onClick={() => choose(group)}>{group.displayName}</Button>,
    }]} />
  </SettingsDialog>
}

export function ScimRoleSettings() {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => Promise.all([
    client.scimRoleMapping(signal), collectPages(client.scimRoleOptions, signal),
  ]), [client])
  const [resource, reload] = useResource(load)
  const [saved, setSaved] = useState<Revision<ScimRoleMapping> | null>(null)
  if (resource.kind === 'loading') return <Skeleton className="h-24 rounded-xl" />
  if (resource.kind === 'error') return <div className="grid gap-3">
    <RequestError error={resource.error} />
    <Button variant="secondary" className="justify-self-start" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const [record, options] = resource.value
  const current = saved ?? record
  return <RoleMappingForm key={current.etag} record={current} options={options} saved={saved !== null} onSaved={setSaved}
    reload={() => { setSaved(null); reload() }} />
}

function RoleMappingForm({ record, options, saved, onSaved, reload }: {
  readonly record: Revision<ScimRoleMapping>
  readonly options: readonly ScimRoleOption[]
  readonly saved: boolean
  readonly onSaved: (record: Revision<ScimRoleMapping>) => void
  readonly reload: () => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [rows, setRows] = useState(record.value.rules)
  const [picking, setPicking] = useState(false)
  const roles = options.map(role => ({ value: role.key, label: roleName(role, locale) }))
  const changed = JSON.stringify(rows) !== JSON.stringify(record.value.rules)
  const valid = rows.every(row => roles.some(role => role.value === row.roleKey))
  function adjacent(index: number, offset: -1 | 1) {
    const target = rows[index + offset]
    const current = rows[index]
    if (!current || !target) return
    const next = [...rows]
    next[index] = target
    next[index + offset] = current
    setRows(next)
  }
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (changed && valid) void run(async () => onSaved(await client.updateScimRoleMapping({ rules: rows }, record.etag)))
  }}>
    <p className="m-0 text-sm text-(--wf-color-muted)">{t('scim.mappingHelp')}</p>
    {rows.length ? <ol className="m-0 grid min-w-0 list-none gap-2 p-0">
      {rows.map((rule, index) => <li key={rule.equals} className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) p-3
        sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 content-start gap-1">
          <GroupTitle group={rule.equals} />
          {rule.workspaceGrants?.length ? <div><Badge>{t('scim.workspaceGrants', { count: rule.workspaceGrants.length })}</Badge></div> : null}
        </div>
        <Field label={t('scim.organizationRole')}>{control => <Select value={rule.roleKey} triggerProps={control} disabled={busy}
          options={roles.some(role => role.value === rule.roleKey) ? roles : [...roles, { value: rule.roleKey, label: t('scim.roleUnavailable'), disabled: true }]}
          onValueChange={roleKey => setRows(current => current.map(item => item.equals === rule.equals ? { ...item, roleKey } : item))} />}</Field>
        <div className="flex flex-wrap gap-1 sm:col-span-2">
          <Button type="button" variant="ghost" disabled={busy || index === 0} onClick={() => adjacent(index, -1)}>{t('scim.moveUp')}</Button>
          <Button type="button" variant="ghost" disabled={busy || index === rows.length - 1} onClick={() => adjacent(index, 1)}>{t('scim.moveDown')}</Button>
          <Button type="button" variant="ghost" disabled={busy}
            onClick={() => setRows(current => current.filter(item => item.equals !== rule.equals))}>{t('scim.removeMapping')}</Button>
        </div>
      </li>)}
    </ol> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('scim.noMappings')}</p>}
    <RequestError error={error} />
    {saved && !changed && <p role="status" className="m-0 text-sm">{t('scim.mappingSaved')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" disabled={busy || !roles.length || rows.length >= 200}
        onClick={() => setPicking(true)}>{t('scim.addMapping')}</Button>
      <Button type="submit" disabled={busy || !changed || !valid}>{t('settings.save')}</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>
    </div>
    {picking && <GroupPicker rows={rows} close={() => setPicking(false)} choose={group => {
      const role = roles.find(option => option.value === 'viewer') ?? roles[0]
      if (role) setRows(current => [...current, { equals: group.id, roleKey: role.value }])
      setPicking(false)
    }} />}
  </form>
}
