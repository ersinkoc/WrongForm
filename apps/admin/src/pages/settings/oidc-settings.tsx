import { v } from '@oxog/vld'
import type { OidcProviderSettings, OidcRoleMapping, Revision } from '@wrongform/sdk'
import { Accordion, Button, Card, Field, Input, Select, Switch } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { collectPages, RequestError, useApi, useResource } from '../../api.js'
import { roleName, useMessages } from '../../i18n.js'
import { loginPath } from '../../router.js'
import { ChoiceField, RecordDetails, SettingsDialog, SettingsForm, TextField } from './settings-form.js'

const noDefaultRole = '@none'
const https = v.string().trim().min(1).max(2048).refine(value => {
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
}, 'Expected a secure OpenID Connect URL.')
const origin = https.refine(value => new URL(value).pathname === '/', 'Expected a secure origin.')
const list = (value: string) => [...new Set(value.trim().split(/\s+/u).filter(Boolean))]
const rule = v.strictObject({ equals: v.string().min(1), roleKey: v.string().min(1),
  workspaceGrants: v.array(v.strictObject({ workspaceId: v.string(), permissions: v.array(v.string()) })).exactOptional() })
const settings = v.strictObject({
  name: v.string().trim().min(1).max(120), issuer: https, clientId: v.string().min(1).max(512), clientSecret: v.string().max(8192),
  scopes: v.string().transform(list), trustedOrigins: v.string().transform(list).pipe(v.array(origin).max(16)),
  source: v.enum(['claim', 'group']), attribute: v.string().min(1), rules: v.array(rule)
    .refine(rules => new Set(rules.map(value => value.equals)).size === rules.length, 'Choose distinct matching values.'),
  defaultRoleKey: v.string().min(1), syncOnLogin: v.boolean(), enabled: v.boolean(),
})
export type RoleChoice = { readonly value: string; readonly label: string }
type MappingRule = OidcRoleMapping['rules'][number]
export type RuleRow = { readonly id: string; readonly value: MappingRule }

export function RuleFields({ rows, roles, update }: {
  readonly rows: readonly RuleRow[]; readonly roles: readonly RoleChoice[]; readonly update: (rows: RuleRow[]) => void
}) {
  const { t } = useMessages()
  function edit(id: string, patch: Partial<MappingRule>) {
    update(rows.map(row => row.id === id ? { ...row, value: { ...row.value, ...patch } } : row))
  }
  return <section className="grid gap-3" aria-label={t('oidc.rules')}>
    {rows.map(({ id, value }) => <div key={id} className="grid items-end gap-3 rounded-lg border border-(--wf-color-border) p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <Field label={t('oidc.matchValue')} required>{control => <Input {...control} value={value.equals}
        onChange={event => edit(id, { equals: event.currentTarget.value })} />}</Field>
      <Field label={t('oidc.role')} required>{control => <Select value={value.roleKey} triggerProps={control} options={roles}
        onValueChange={roleKey => edit(id, { roleKey })} />}</Field>
      <Button variant="ghost" onClick={() => update(rows.filter(row => row.id !== id))}>{t('oidc.removeRule')}</Button>
    </div>)}
    <Button variant="secondary" className="justify-self-start" disabled={!roles.length}
      onClick={() => update([...rows, { id: crypto.randomUUID(), value: { equals: '', roleKey: roles[0]?.value ?? '' } }])}>{t('oidc.addRule')}</Button>
  </section>
}

function ProviderEditor({ roleOptions, publicOrigin, initial, onSave }: {
  readonly roleOptions: readonly RoleChoice[]; readonly publicOrigin: string; readonly initial?: Revision<OidcProviderSettings>; readonly onSave: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const value = initial?.value
  const mapping = value?.claimMapping
  const [ruleRows, setRuleRows] = useState<RuleRow[]>(() => (mapping?.rules ?? []).map((rule, index) => ({ id: String(index), value: rule })))
  const target = value && new URL(`/api/v1/auth/oidc/${encodeURIComponent(value.id)}/callback`, publicOrigin).href
  const initialValues = {
    name: value?.name ?? '', issuer: value?.issuer ?? '', clientId: value?.clientId ?? '', clientSecret: '',
    scopes: value?.scopes.join(' ') ?? 'email profile', trustedOrigins: value?.trustedOrigins.join(' ') ?? '',
    source: mapping?.source ?? 'group', attribute: mapping?.attribute ?? 'groups', rules: mapping?.rules ?? [],
    defaultRoleKey: mapping?.defaultRoleKey ?? noDefaultRole, syncOnLogin: mapping?.syncOnLogin ?? true, enabled: value?.enabled ?? false,
  }
  return <SettingsForm initial={initialValues} schema={initial ? settings : settings.extend({ clientSecret: v.string().min(1).max(8192) })}
    save={async ({ clientSecret, source, attribute, rules, defaultRoleKey, syncOnLogin, enabled, ...fields }) => {
      const claimMapping = { source, attribute, rules, syncOnLogin, ...(defaultRoleKey !== noDefaultRole && { defaultRoleKey }) }
      if (initial) await client.updateOidcProvider(initial.value.id, { ...fields, claimMapping, enabled, ...(clientSecret && { clientSecret }) }, initial.etag)
      else await client.createOidcProvider({ ...fields, claimMapping, clientSecret })
      onSave()
    }}>
    {form => <>
      {target && <Field label={t('oidc.callback')}>{control => <Input {...control} readOnly value={target} onFocus={event => event.currentTarget.select()} />}</Field>}
      <TextField form={form} name="name" label={t('oidc.providerName')} required maxLength={120} />
      <TextField form={form} name="issuer" label={t('oidc.issuer')} type="url" required />
      <TextField form={form} name="clientId" label={t('oidc.clientId')} required />
      <TextField form={form} name="clientSecret" label={t('oidc.secret')} type="password" autoComplete="new-password" required={!initial}
        {...(initial && { placeholder: t('oidc.keepSecret') })} />
      {initial && <Field label={t('oidc.enabled')} className="!flex items-center justify-between gap-3">
        {control => <Switch {...control} defaultChecked={initial.value.enabled} onCheckedChange={enabled => form.setValue('enabled', enabled)} />}
      </Field>}
      <ChoiceField form={form} name="defaultRoleKey" label={t('oidc.defaultRole')}
        options={[{ value: noDefaultRole, label: t('oidc.requireRule') }, ...roleOptions]} />
      <Accordion.Root type="single" collapsible>
        <Accordion.Item value="rules"><Accordion.Header><Accordion.Trigger>{t('oidc.rules')}</Accordion.Trigger></Accordion.Header>
          <Accordion.Content className="grid gap-3">
            <ChoiceField form={form} name="source" label={t('oidc.claimType')}
              options={[{ value: 'group', label: t('oidc.groupClaim') }, { value: 'claim', label: t('oidc.textClaim') }]} />
            <TextField form={form} name="attribute" label={t('oidc.claimName')} required />
            <Field label={t('oidc.syncRoles')} className="!flex items-center justify-between gap-3">
              {control => <Switch {...control} defaultChecked={initialValues.syncOnLogin} onCheckedChange={checked => form.setValue('syncOnLogin', checked)} />}
            </Field>
            <RuleFields rows={ruleRows} roles={roleOptions} update={rows => {
              setRuleRows(rows)
              form.setValue('rules', rows.map(row => row.value))
            }} />
          </Accordion.Content>
        </Accordion.Item>
        <Accordion.Item value="connection"><Accordion.Header><Accordion.Trigger>{t('oidc.advanced')}</Accordion.Trigger></Accordion.Header>
          <Accordion.Content className="grid gap-3">
            <TextField form={form} name="scopes" label={t('oidc.scopes')} placeholder="email profile" />
            <TextField form={form} name="trustedOrigins" label={t('oidc.origins')} placeholder="https://login.example.com" />
          </Accordion.Content>
        </Accordion.Item>
      </Accordion.Root>
    </>}
  </SettingsForm>
}

function ProviderDialog({ id, options, publicOrigin, close, saved }: {
  readonly id: string | null; readonly options: readonly RoleChoice[]; readonly publicOrigin: string;
  readonly close: () => void; readonly saved: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  return <SettingsDialog title={t(id ? 'oidc.edit' : 'oidc.add')} close={close}>
    {id ? <RecordDetails id={id} load={client.oidcProviderRevision}>
      {record => <ProviderEditor key={record.etag} initial={record} publicOrigin={publicOrigin} roleOptions={options} onSave={saved} />}
    </RecordDetails> : <ProviderEditor publicOrigin={publicOrigin} roleOptions={options} onSave={saved} />}
  </SettingsDialog>
}

export function OidcSettings({ tenant }: { readonly tenant: string }) {
  const client = useApi()
  const { t, locale } = useMessages()
  const load = useCallback((signal: AbortSignal) => Promise.all([collectPages(client.oidcProviders, signal), client.oidcProviderOptions(signal)]), [client])
  const [providers, retry] = useResource(load)
  const [editing, setEditing] = useState<string | null | undefined>()
  const path = loginPath('/admin/forms', { tenant })
  const [list, options] = providers.kind === 'ready' ? providers.value : [[], null] as const
  const title = t('oidc.title')
  return <Card className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <Button variant="secondary" disabled={!options} onClick={() => setEditing(null)}>{t('oidc.add')}</Button>
    </div>
    {providers.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {providers.kind === 'error' && <><RequestError error={providers.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>}
    {options && (list.length === 0 ? <p className="text-sm text-(--wf-color-muted)">{t('oidc.empty')}</p>
      : <><Field label={t('oidc.loginLink')}>{control => <Input {...control} readOnly value={new URL(path, options.publicOrigin).href}
        onFocus={event => event.currentTarget.select()} />}</Field>
      <ul className="grid gap-2">{list.map(provider => <li key={provider.id}
        className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-(--wf-color-border) p-3">
        <div className="min-w-0"><p className="break-words font-medium">{provider.name}</p>
          <p className="break-all text-sm text-(--wf-color-muted)">{provider.issuer}</p></div>
        <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-(--wf-color-muted)">{t(provider.enabled ? 'oidc.active' : 'oidc.inactive')}</span>
          <Button variant="secondary" onClick={() => setEditing(provider.id)}>{t('oidc.edit')}</Button></div>
      </li>)}</ul></>)}
    {editing !== undefined && options && <ProviderDialog id={editing} publicOrigin={options.publicOrigin}
      options={options.roles.map(role => ({ value: role.key, label: roleName(role, locale) }))}
      close={() => setEditing(undefined)} saved={() => { setEditing(undefined); retry() }} />}
  </Card>
}
