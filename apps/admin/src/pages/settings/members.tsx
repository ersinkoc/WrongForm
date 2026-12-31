import { v } from '@oxog/vld'
import { Badge, Button } from '@wrongform/ui'
import type { Revision, TenantMember, TenantRole } from '@wrongform/sdk'
import { useCallback, useState } from 'react'
import { collectPages, useActiveTenantId, useActiveTenantRoleId, useApi, useCurrentUserId, useResource, useTenantPermissions } from '../../api.js'
import { roleName, useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import { EndSessionControl } from '../auth/account-sessions.js'
import { MemberSessionsDialog } from './member-sessions.js'
import { ChoiceField, RecordDetails, RemoveAction, SettingsDialog, SettingsForm, TextField } from './settings-form.js'
import styles from './settings.module.css'

const roleId = v.string().regex(/^rol_[0-9A-HJKMNP-TV-Z]{26}$/u)
const inviteForm = v.strictObject({ email: v.string().trim().email(), roleId })
const membershipForm = v.strictObject({ roleId })
type MemberFormProps = { readonly roles: readonly TenantRole[]; readonly complete: () => void }

function RoleField({ form, roles }: { readonly form: Parameters<typeof ChoiceField>[0]['form']; readonly roles: readonly TenantRole[] }) {
  const { t, locale } = useMessages()
  return roles.length ? <ChoiceField form={form} name="roleId" label={t('members.role')}
    options={roles.map(role => ({ value: role.id, label: roleName(role, locale) }))} />
    : <TextField form={form} name="roleId" label={t('members.roleId')} required />
}

function InviteForm({ roles, complete }: MemberFormProps) {
  const client = useApi()
  const { t } = useMessages()
  return <SettingsForm initial={{ email: '', roleId: '' }} schema={inviteForm} submitLabel={t('members.invite')}
    save={async (input, key) => { await client.inviteMember(input, key); complete() }}>
    {form => <>
      <TextField form={form} name="email" label={t('members.email')} type="email" required />
      <RoleField form={form} roles={roles} />
    </>}
  </SettingsForm>
}

function MemberForm({ item, roles, complete }: MemberFormProps & { readonly item: Revision<TenantMember> }) {
  const client = useApi()
  const { t } = useMessages()
  const { id, userId } = item.value
  return <>
    <p className={styles.secondary}>{t('members.userId')} <code>{userId}</code></p>
    <SettingsForm initial={{ roleId: item.value.roleId }} schema={membershipForm}
      save={async input => { await client.updateMember(id, input, item.etag); complete() }}>
      {form => <RoleField form={form} roles={roles} />}
    </SettingsForm>
    <RemoveAction label={t('settings.remove')} remove={async () => { await client.removeMember(id, item.etag); complete() }} />
  </>
}

export default function Members() {
  const client = useApi()
  const { t, locale } = useMessages()
  const permissions = useTenantPermissions()
  const readsRoles = permissions.includes('roles:manage')
  const load = useCallback((signal: AbortSignal) => readsRoles ? collectPages(client.roles, signal) : Promise.resolve([]), [client, readsRoles])
  const [catalog] = useResource(load)
  const roles = catalog.kind === 'ready' ? catalog.value : []
  const choices = roles.filter(role => role.permissions.every(permission => permissions.includes(permission)))
  const tenantId = useActiveTenantId()
  const roleId = useActiveTenantRoleId()
  const userId = useCurrentUserId()
  const canManageSessions = roles.some(role => role.id === roleId && role.key === 'owner' && role.isSystem)
  const [sessionMember, showSessions] = useState<{ readonly member: TenantMember; readonly tenantId: string } | null>(null)
  const nameByRole = new Map(roles.map(role => [role.id, roleName(role, locale)]))
  const [selection, select] = useState<'invite' | { id: string; email: string } | null>(null)
  const [generation, refresh] = useState(0)
  const [sessionsClosedFor, setSessionsClosedFor] = useState<string | null>(null)
  const complete = () => { select(null); refresh(previous => previous + 1) }

  return <>
    {tenantId && sessionsClosedFor === tenantId && canManageSessions && <p role="status">{t('memberSessions.organizationClosed')}</p>}
    <PagedTable key={generation} title={t('navigation.members')} empty={t('members.empty')} load={client.members}
      action={<div className="flex flex-wrap items-center gap-2">
        {canManageSessions && tenantId && <EndSessionControl key={tenantId} label={t('memberSessions.endOrganization')}
          end={client.revokeOrganizationMemberSessions} description={t('memberSessions.confirmOrganization')}
          onEnded={() => setSessionsClosedFor(tenantId)} />}
        <Button onClick={() => select('invite')}>{t('members.invite')}</Button>
      </div>} columns={[
        { id: 'email', header: t('members.person'), rowHeader: true, cell: member => <>{member.name && member.name !== member.email && <div>{member.name}</div>}
          <div className={`wrap-anywhere ${member.name && member.name !== member.email ? 'text-sm font-normal text-(--wf-color-muted)' : ''}`}>{member.email}</div></> },
        { id: 'role', header: t('members.role'), cell: member => nameByRole.get(member.roleId) ?? <code>{member.roleId}</code> },
        { id: 'status', header: t('members.status'), stack: 'end', cell: member => <Badge tone={member.status === 'active' ? 'success' : 'neutral'}>{t(`members.${member.status}`)}</Badge> },
        { id: 'actions', header: t('settings.action'), stack: 'plain', cell: member => <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" aria-label={`${t('settings.edit')} ${member.email}`}
            onClick={() => select(member)}>{t('settings.edit')}</Button>
          {canManageSessions && tenantId && member.status === 'active' && member.userId !== userId && <Button variant="ghost"
            aria-label={t('memberSessions.title', { name: member.email })} onClick={() => showSessions({ member, tenantId })}>
            {t('memberSessions.action')}
          </Button>}
        </div> },
      ]} />
    {sessionMember && sessionMember.tenantId === tenantId && canManageSessions &&
      <MemberSessionsDialog member={sessionMember.member} close={() => showSessions(null)} />}
    {selection && <SettingsDialog title={selection === 'invite' ? t('members.invite') : selection.email} close={() => select(null)}>
      {selection === 'invite' ? <InviteForm roles={choices} complete={complete} /> : <RecordDetails id={selection.id} load={client.member}>
        {item => <MemberForm item={item} roles={choices} complete={complete} />}
      </RecordDetails>}
    </SettingsDialog>}
  </>
}
