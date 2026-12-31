import { v } from '@oxog/vld'
import { Badge, Button, Field, Input } from '@wrongform/ui'
import type { TenantApiKey } from '@wrongform/sdk'
import { useState } from 'react'
import { useApi, useTenantPermissions } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import { ApiKeyAgeSettings } from './api-key-age-settings.js'
import { PermissionSummary } from './permissions.js'
import { PermissionFields, RemoveAction, SettingsDialog, SettingsForm, TextField } from './settings-form.js'

const keyForm = v.strictObject({ name: v.string().trim().min(1).max(160), scopes: v.array(v.string()).min(1),
  expiresAt: v.string().refine(value => !value || Number.isFinite(Date.parse(value)), 'Invalid date.') })

export default function ApiKeys() {
  const client = useApi()
  const { t, locale } = useMessages()
  const permittedScopes = useTenantPermissions()
  const [selection, select] = useState<'new' | TenantApiKey | null>(null)
  const [issued, setIssued] = useState<string | null>(null)
  const [generation, refresh] = useState(0)
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const finish = () => { select(null); refresh(current => current + 1) }
  return <>
    <PagedTable key={generation} title={t('navigation.apiKeys')} empty={t('keys.empty')} emptyHelp={t('keys.emptyHelp')} load={client.apiKeys}
      action={<Button onClick={() => select('new')}>{t('keys.new')}</Button>} columns={[
        { id: 'name', header: t('settings.name'), rowHeader: true, cell: key => key.name },
        { id: 'prefix', header: t('keys.prefix'), cell: key => <code>{key.prefix}</code> },
        { id: 'scopes', header: t('keys.scopes'), cell: key => <PermissionSummary permissions={key.scopes} /> },
        { id: 'expires', header: t('keys.expires'), cell: key => key.expiresAt ? dates.format(new Date(key.expiresAt)) : t('keys.never') },
        { id: 'status', header: t('members.status'), stack: 'end', cell: key => key.revokedAt ? <Badge>{t('keys.revoked')}</Badge>
          : key.expiresAt && Date.parse(key.expiresAt) <= Date.now() ? <Badge>{t('keys.expired')}</Badge> : <Badge tone="success">{t('keys.active')}</Badge> },
        { id: 'actions', header: t('settings.action'), stack: 'end', cell: key => !key.revokedAt && <Button variant="secondary"
          aria-label={`${t('settings.revoke')} ${key.name}`} onClick={() => select(key)}>{t('settings.revoke')}</Button> },
      ]} />
    {permittedScopes.includes('tenant:manage') && <ApiKeyAgeSettings onSaved={() => refresh(current => current + 1)} />}
    {selection && <SettingsDialog title={selection === 'new' ? t('keys.new') : selection.name} close={() => select(null)}>
      {selection === 'new' ? <SettingsForm initial={{ name: '', scopes: [], expiresAt: '' }} schema={keyForm} submitLabel={t('settings.create')}
        save={async ({ name, scopes, expiresAt }, requestKey) => {
          const response = await client.createApiKey({ name, scopes, ...(expiresAt && { expiresAt: new Date(expiresAt).toISOString() }) }, requestKey)
          finish()
          setIssued(response.token)
        }}>
        {form => <>
          <TextField form={form} name="name" label={t('settings.name')} required maxLength={160} />
          <PermissionFields form={form} name="scopes" label={t('keys.scopes')} options={permittedScopes} />
          <TextField form={form} name="expiresAt" label={t('keys.expirationInput')} type="datetime-local" />
        </>}
      </SettingsForm> : <RemoveAction label={t('settings.revoke')} remove={async () => { await client.revokeApiKey(selection.id); finish() }} />}
    </SettingsDialog>}
    {issued && <SettingsDialog title={t('keys.token')} close={() => setIssued(null)}>
      <p>{t('keys.tokenHelp')}</p>
      <Field label={t('keys.token')}>{control => <Input {...control} readOnly value={issued} onFocus={event => event.currentTarget.select()} />}</Field>
    </SettingsDialog>}
  </>
}
