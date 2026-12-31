import { v } from '@oxog/vld'
import { Button } from '@wrongform/ui'
import type { Revision, Workspace, WorkspaceGrant } from '@wrongform/sdk'
import { useCallback, useState } from 'react'
import { collectPages, useApi, useResource, useTenantPermissions } from '../../api.js'
import { roleName, useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import { PermissionSummary } from './permissions.js'
import { ChoiceField, PermissionFields, RecordDetails, RemoveAction, SettingsDialog, SettingsForm, TextField } from './settings-form.js'

const grantForm = v.strictObject({ principalId: v.string().regex(/^(usr|rol)_[0-9A-HJKMNP-TV-Z]{26}$/u), permissions: v.array(v.string()).min(1) })

function GrantForm({ workspaceId, options, item, done }: {
  readonly workspaceId: string; readonly options: readonly { value: string; label: string }[]
  readonly item?: Revision<WorkspaceGrant>; readonly done: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const tenantPermissions = useTenantPermissions()
  return <>
    <SettingsForm initial={{ principalId: item?.value.principalId ?? '', permissions: item?.value.permissions ?? [] }} schema={grantForm}
      save={async ({ principalId, permissions }, key) => {
        if (item) await client.updateGrant(workspaceId, item.value.id, permissions, item.etag)
        else await client.createGrant(workspaceId, { principalType: principalId.startsWith('rol_') ? 'role' : 'user', principalId, permissions }, key)
        done()
      }}>
      {form => <>
        {item || !options.length ? <TextField form={form} name="principalId" label={t('workspace.principal')} required readOnly={!!item} />
          : <ChoiceField form={form} name="principalId" label={t('workspace.principal')} options={options} />}
        <PermissionFields form={form} label={t('settings.permissions')} options={tenantPermissions} />
      </>}
    </SettingsForm>
    {item && <RemoveAction label={t('settings.revoke')} remove={async () => {
      await client.revokeGrant(workspaceId, item.value.id, item.etag)
      done()
    }} />}
  </>
}

export function WorkspaceGrants({ workspace, close }: { readonly workspace: Workspace; readonly close: () => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const permissions = useTenantPermissions()
  const members = permissions.includes('members:manage')
  const roles = permissions.includes('roles:manage')
  const roster = useCallback(async (signal: AbortSignal) => {
    const [people, assignedRoles] = await Promise.all([
      members ? collectPages(client.members, signal) : [], roles ? collectPages(client.roles, signal) : [],
    ])
    return [...people.filter(person => person.status === 'active').map(person => ({ value: person.userId, label: person.email })),
      ...assignedRoles.map(role => ({ value: role.id, label: roleName(role, locale) }))]
  }, [client, members, roles, locale])
  const [catalog] = useResource(roster)
  const options = catalog.kind === 'ready' ? catalog.value : []
  const [selected, select] = useState<'new' | WorkspaceGrant | null>(null)
  const [generation, refresh] = useState(0)
  const load = useCallback((cursor?: string | null, signal?: AbortSignal) => client.grants(workspace.id, cursor, signal), [client, workspace.id])
  const read = useCallback((id: string, signal?: AbortSignal) => client.grant(workspace.id, id, signal), [client, workspace.id])
  const done = () => { select(null); refresh(current => current + 1) }
  const title = `${t('workspace.grants')} · ${workspace.name}`
  return <SettingsDialog title={title} close={close}>
    {selected === 'new' ? <GrantForm workspaceId={workspace.id} options={options} done={done} />
      : selected ? <RecordDetails id={selected.id} load={read}>
        {item => <GrantForm workspaceId={workspace.id} item={item} options={options} done={done} />}
      </RecordDetails> : <PagedTable heading="h2" key={generation} title={t('workspace.grants')} empty={t('workspace.noGrants')} load={load}
        action={<Button onClick={() => select('new')}>{t('workspace.newGrant')}</Button>} columns={[
          { id: 'principal', header: t('workspace.principal'), rowHeader: true,
            cell: grant => options.find(option => option.value === grant.principalId)?.label ?? grant.principalId },
          { id: 'type', header: t('workspace.principalType'), cell: grant => t(`workspace.${grant.principalType}`) },
          { id: 'permissions', header: t('settings.permissions'), cell: grant => <PermissionSummary permissions={grant.permissions} /> },
          { id: 'action', header: t('settings.action'), stack: 'end', cell: grant => <Button variant="secondary" onClick={() => select(grant)}>{t('settings.edit')}</Button> },
        ]} />}
    {selected && <Button variant="secondary" onClick={() => select(null)}>{t('settings.cancel')}</Button>}
  </SettingsDialog>
}
