import { v } from '@oxog/vld'
import { Badge, Button } from '@wrongform/ui'
import type { Revision, TenantRole } from '@wrongform/sdk'
import { useState } from 'react'
import { useApi, useTenantPermissions } from '../../api.js'
import { roleName, useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import styles from './settings.module.css'
import { PermissionFields, RecordDetails, RemoveAction, SettingsDialog, SettingsForm, TextField } from './settings-form.js'

const nameField = v.string().trim().min(1).max(160)
const roleForm = v.strictObject({ key: v.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/u), name: nameField, permissions: v.array(v.string()) })

function RoleForm({ item, complete }: { readonly item?: Revision<TenantRole>; readonly complete: () => void }) {
  const client = useApi()
  const { t } = useMessages()
  const allowed = useTenantPermissions()
  const role = item?.value
  return <>
    <SettingsForm initial={{ key: role?.key ?? '', name: role?.name ?? '', permissions: role?.permissions ?? [] }} schema={roleForm}
      save={async ({ key, name, permissions }, requestKey) => {
        if (item) await client.updateRole(item.value.id, { name, permissions }, item.etag)
        else await client.createRole({ key, name, permissions }, requestKey)
        complete()
      }}>
      {form => <>
        <TextField form={form} name="key" label={t('roles.key')} required readOnly={!!item} />
        <TextField form={form} name="name" label={t('settings.name')} required maxLength={160} />
        <PermissionFields form={form} label={t('settings.permissions')} options={allowed} />
      </>}
    </SettingsForm>
    {item && <RemoveAction label={t('settings.archive')} remove={async () => { await client.archiveRole(item.value.id, item.etag); complete() }} />}
  </>
}

/** Groups permission names such as `forms:read` by their resource. */
function RolePermissions({ permissions }: { readonly permissions: readonly string[] }) {
  const { t } = useMessages()
  if (!permissions.length) return t('app.none')
  const groups = new Map<string, string[]>()
  for (const permission of permissions) {
    const [resource = permission, action = ''] = permission.split(':')
    groups.set(resource, [...groups.get(resource) ?? [], action])
  }
  return <details className={styles.permissionSummary}>
    <summary>{t('roles.permissionCount', { count: permissions.length })}</summary>
    <dl>{[...groups].map(([resource, actions]) => <div key={resource}><dt>{resource}</dt><dd>{actions.join(', ')}</dd></div>)}</dl>
  </details>
}

export default function Roles() {
  const client = useApi()
  const { t, locale } = useMessages()
  const allowed = useTenantPermissions()
  const [selection, select] = useState<'new' | { id: string; name: string } | null>(null)
  const [generation, refresh] = useState(0)
  const complete = () => { select(null); refresh(previous => previous + 1) }
  return <>
    <PagedTable key={generation} title={t('navigation.roles')} empty={t('roles.empty')} load={client.roles}
      action={<Button onClick={() => select('new')}>{t('roles.new')}</Button>} columns={[
        { id: 'name', header: t('settings.name'), rowHeader: true, cell: role => roleName(role, locale) },
        { id: 'key', header: t('roles.key'), cell: role => <code>{role.key}</code> },
        { id: 'permissions', header: t('settings.permissions'), cell: role => <RolePermissions permissions={role.permissions} /> },
        { id: 'actions', header: t('settings.action'), cell: role => role.isSystem ? <Badge>{t('roles.system')}</Badge>
          : role.permissions.every(permission => allowed.includes(permission)) && <Button variant="secondary"
            aria-label={`${t('settings.edit')} ${role.name}`} onClick={() => select(role)}>{t('settings.edit')}</Button> },
      ]} />
    {selection && <SettingsDialog title={selection === 'new' ? t('roles.new') : selection.name} close={() => select(null)}>
      {selection === 'new' ? <RoleForm complete={complete} /> : <RecordDetails id={selection.id} load={client.role}>
        {item => item.value.isSystem || !item.value.permissions.every(permission => allowed.includes(permission))
          ? <p>{t('error.forbidden')}</p> : <RoleForm item={item} complete={complete} />}
      </RecordDetails>}
    </SettingsDialog>}
  </>
}
