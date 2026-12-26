import { v } from '@oxog/vld'
import type { Revision, SamlProviderSettings } from '@wrongform/sdk'
import { Accordion, Button, Card, Field, Input, Select, Switch, Textarea } from '@wrongform/ui'
import { useCallback, useRef, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../api.js'
import { roleName, useMessages } from '../../i18n.js'
import { RuleFields } from './oidc-settings.js'
import type { RoleChoice, RuleRow } from './oidc-settings.js'
import { ChoiceField, RecordDetails, SettingsDialog, SettingsForm, TextField } from './settings-form.js'

const noDefaultRole = '@none'
const identifier = v.string().trim().min(1).max(1024).regex(/^[^\s\p{Cc}]+$/u)
const pem = v.string().regex(/^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/]+={0,2}\r?\n)+-----END CERTIFICATE-----$/u)
const settings = v.strictObject({
  name: v.string().trim().min(1).max(120), idpEntityId: identifier,
  entryPoint: v.string().trim().max(2048).refine(value => {
    const url = URL.parse(value)
    return url?.protocol === 'https:' && !url.username && !url.password && !url.hash
  }, 'Expected an HTTPS SAML sign-in URL.'),
  certificates: v.string().max(85_000).transform(text => text.split(/(?=-----BEGIN CERTIFICATE-----)/u).map(part => part.trim()).filter(Boolean))
    .pipe(v.array(pem).min(1).max(5)),
  emailAttribute: identifier, nameAttribute: v.union([identifier, v.literal('')]).transform(value => value || null),
  defaultRoleKey: v.string().min(1), source: v.enum(['claim', 'group']), attribute: identifier,
  rules: v.array(v.strictObject({ equals: v.string().min(1), roleKey: v.string().min(1),
    workspaceGrants: v.array(v.strictObject({ workspaceId: v.string(), permissions: v.array(v.string()) })).exactOptional() }))
    .refine(rules => new Set(rules.map(rule => rule.equals)).size === rules.length, 'Choose distinct matching values.'),
  syncOnLogin: v.boolean(), enabled: v.boolean(), portalLoginEnabled: v.boolean(),
})

function AddressField({ label, value }: { readonly label: string; readonly value: string }) {
  const { t } = useMessages()
  const input = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState(false)
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true) }
    catch { input.current?.focus(); input.current?.select() }
  }
  return <Field label={label}>{control => <div className="flex min-w-0 items-center gap-2">
    <Input {...control} ref={input} className="min-w-0" readOnly value={value} onFocus={event => event.currentTarget.select()} />
    <Button variant="secondary" onClick={() => void copy()} aria-label={t('saml.copyAddress', { label })}>{t(copied ? 'saml.copied' : 'saml.copy')}</Button>
  </div>}</Field>
}

type MetadataDraft = Pick<SamlProviderSettings, 'idpEntityId' | 'entryPoint' | 'certificates'>

function MetadataImport({ apply }: { readonly apply: (draft: MetadataDraft) => void }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [source, setSource] = useState<'url' | 'xml'>('url')
  const [value, setValue] = useState('')
  const [loaded, setLoaded] = useState(false)
  const url = URL.parse(value.trim())
  const available = source === 'xml' ? Boolean(value.trim()) : url?.protocol === 'https:' && !url.username && !url.password && !url.hash
  return <Accordion.Root type="single" collapsible>
    <Accordion.Item value="metadata"><Accordion.Header><Accordion.Trigger>{t('saml.import')}</Accordion.Trigger></Accordion.Header>
      <Accordion.Content className="grid gap-3">
        <Field label={t('saml.metadataSource')}>{control => <Select value={source} triggerProps={control} disabled={busy}
          options={[{ value: 'url', label: 'HTTPS URL' }, { value: 'xml', label: 'XML' }]}
          onValueChange={choice => { setSource(choice === 'xml' ? 'xml' : 'url'); setValue(''); setLoaded(false) }} />}</Field>
        {source === 'url' ? <Field label={t('saml.metadataUrlInput')}>{control => <Input {...control} inputMode="url" value={value} disabled={busy}
          onChange={event => { setValue(event.currentTarget.value); setLoaded(false) }} />}</Field>
          : <Field label={t('saml.metadataXmlInput')}>{control => <Textarea {...control} rows={5} value={value} spellCheck={false} disabled={busy}
            onChange={event => { setValue(event.currentTarget.value); setLoaded(false) }} />}</Field>}
        <Button type="button" className="justify-self-start" variant="secondary" disabled={busy || !available} onClick={() => void run(async () => {
          setLoaded(false)
          const draft = await client.readSamlProviderMetadata(source === 'url' ? { source, url: value.trim() } : { source, xml: value.trim() })
          apply(draft)
          setLoaded(true)
        })}>{t('saml.readMetadata')}</Button>
        {loaded && <p role="status" className="text-sm text-(--wf-color-muted)">{t('saml.metadataLoaded')}</p>}
        <RequestError error={error} />
      </Accordion.Content>
    </Accordion.Item>
  </Accordion.Root>
}

function ProviderEditor({ roles, initial, onSave }: {
  readonly roles: readonly RoleChoice[]; readonly initial?: Revision<SamlProviderSettings>; readonly onSave: (id: string, created: boolean) => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const value = initial?.value
  const mapping = value?.claimMapping
  const [metadataRevision, setMetadataRevision] = useState(0)
  const [rows, setRows] = useState<RuleRow[]>(() => (mapping?.rules ?? []).map((rule, index) => ({ id: String(index), value: rule })))
  const initialValues = {
    name: value?.name ?? '', idpEntityId: value?.idpEntityId ?? '', entryPoint: value?.entryPoint ?? '',
    certificates: value?.certificates.join('\n\n') ?? '', emailAttribute: value?.emailAttribute ?? 'email', nameAttribute: value?.nameAttribute ?? '',
    defaultRoleKey: mapping?.defaultRoleKey ?? noDefaultRole, source: mapping?.source ?? 'group', attribute: mapping?.attribute ?? 'groups',
    rules: mapping?.rules ?? [], syncOnLogin: mapping?.syncOnLogin ?? true, enabled: value?.enabled ?? false, portalLoginEnabled: value?.portalLoginEnabled ?? false,
  }
  return <SettingsForm initial={initialValues} schema={settings} save={async ({ enabled, portalLoginEnabled, defaultRoleKey, source, attribute, rules, syncOnLogin, ...fields }) => {
    const claimMapping = { source, attribute, rules, syncOnLogin, ...(defaultRoleKey !== noDefaultRole && { defaultRoleKey }) }
    const saved = initial ? await client.updateSamlProvider(initial.value.id, { ...fields, claimMapping, enabled, ...(value?.portalCallbackUrl && { portalLoginEnabled }) }, initial.etag)
      : await client.createSamlProvider({ ...fields, claimMapping })
    onSave(saved.value.id, !initial)
  }}>
    {form => {
      const certificates = form.getValues().certificates
      return <>
        {value && <Accordion.Root type="single" collapsible defaultValue="service-provider">
          <Accordion.Item value="service-provider"><Accordion.Header><Accordion.Trigger>{t('saml.serviceProvider')}</Accordion.Trigger></Accordion.Header>
            <Accordion.Content className="grid gap-3">
              <AddressField label={t('saml.entityId')} value={value.entityId} />
              <AddressField label={t('saml.callback')} value={value.callbackUrl} />
              <AddressField label={t('saml.metadata')} value={value.metadataUrl} />
              {value.portalCallbackUrl && <AddressField label={t('saml.portalCallback')} value={value.portalCallbackUrl} />}
            </Accordion.Content>
          </Accordion.Item>
        </Accordion.Root>}
        <TextField form={form} name="name" label={t('oidc.providerName')} required maxLength={120} />
        <MetadataImport apply={draft => {
          form.setValue('idpEntityId', draft.idpEntityId)
          form.setValue('entryPoint', draft.entryPoint)
          form.setValue('certificates', draft.certificates.join('\n\n'))
          setMetadataRevision(revision => revision + 1)
        }} />
        <div key={metadataRevision} className="grid gap-3">
          <TextField form={form} name="idpEntityId" label={t('saml.idpEntityId')} required />
          <TextField form={form} name="entryPoint" label={t('saml.entryPoint')} type="url" required />
          <Field label={t('saml.certificates')} required>{control => <Textarea {...control} rows={5} defaultValue={typeof certificates === 'string' ? certificates : ''}
            spellCheck={false} autoCapitalize="none" className="font-mono text-xs" onChange={event => form.setValue('certificates', event.currentTarget.value)} />}</Field>
        </div>
        {initial && <Field label={t('oidc.enabled')} className="!flex items-center justify-between gap-3">
          {control => <Switch {...control} defaultChecked={initial.value.enabled} onCheckedChange={enabled => form.setValue('enabled', enabled)} />}
        </Field>}
        {value?.portalCallbackUrl && <Field label={t('saml.portalLogin')} description={t('saml.portalHelp')} className="!flex items-center justify-between gap-3">
          {control => <Switch {...control} defaultChecked={value.portalLoginEnabled} onCheckedChange={enabled => form.setValue('portalLoginEnabled', enabled)} />}
        </Field>}
        <ChoiceField form={form} name="defaultRoleKey" label={t('oidc.defaultRole')}
          options={[{ value: noDefaultRole, label: t('oidc.requireRule') }, ...roles]} />
        <Accordion.Root type="single" collapsible>
          <Accordion.Item value="rules"><Accordion.Header><Accordion.Trigger>{t('oidc.rules')}</Accordion.Trigger></Accordion.Header>
            <Accordion.Content className="grid gap-3">
              <ChoiceField form={form} name="source" label={t('oidc.claimType')}
                options={[{ value: 'group', label: t('oidc.groupClaim') }, { value: 'claim', label: t('oidc.textClaim') }]} />
              <TextField form={form} name="attribute" label={t('oidc.claimName')} required />
              <Field label={t('oidc.syncRoles')} className="!flex items-center justify-between gap-3">
                {control => <Switch {...control} defaultChecked={initialValues.syncOnLogin} onCheckedChange={checked => form.setValue('syncOnLogin', checked)} />}
              </Field>
              <RuleFields rows={rows} roles={roles} update={next => { setRows(next); form.setValue('rules', next.map(row => row.value)) }} />
            </Accordion.Content>
          </Accordion.Item>
          <Accordion.Item value="attributes"><Accordion.Header><Accordion.Trigger>{t('saml.attributes')}</Accordion.Trigger></Accordion.Header>
            <Accordion.Content className="grid gap-3">
              <TextField form={form} name="emailAttribute" label={t('saml.emailAttribute')} required />
              <TextField form={form} name="nameAttribute" label={t('saml.nameAttribute')} />
            </Accordion.Content>
          </Accordion.Item>
        </Accordion.Root>
      </>
    }}
  </SettingsForm>
}

export function SamlSettings() {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => Promise.all([collectPages(client.samlProviders, signal), client.oidcProviderOptions(signal)]), [client])
  const [providers, retry] = useResource(load)
  const [editing, setEditing] = useState<string | null | undefined>()
  const [list, options] = providers.kind === 'ready' ? providers.value : [[], null] as const
  const roles = options?.roles.map(role => ({ value: role.key, label: roleName(role, locale) })) ?? []
  function saved(id: string, created: boolean) {
    setEditing(created ? id : undefined)
    retry()
  }
  return <Card className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">{t('saml.title')}</h2>
      <Button variant="secondary" disabled={!options} onClick={() => setEditing(null)}>{t('saml.add')}</Button>
    </div>
    {providers.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {providers.kind === 'error' && <><RequestError error={providers.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>}
    {options && (list.length === 0 ? <p className="text-sm text-(--wf-color-muted)">{t('saml.empty')}</p>
      : <ul className="grid gap-2">{list.map(provider => <li key={provider.id}
        className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-(--wf-color-border) p-3">
        <div className="min-w-0"><p className="break-words font-medium">{provider.name}</p>
          <p className="break-all text-sm text-(--wf-color-muted)">{provider.idpEntityId}</p></div>
        <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-(--wf-color-muted)">{t(provider.enabled ? 'oidc.active' : 'oidc.inactive')}</span>
          <Button variant="secondary" onClick={() => setEditing(provider.id)}>{t('saml.edit')}</Button></div>
      </li>)}</ul>)}
    {editing !== undefined && <SettingsDialog title={t(editing ? 'saml.edit' : 'saml.add')} close={() => setEditing(undefined)}>
      {editing ? <RecordDetails id={editing} load={client.samlProviderRevision}>
        {record => <ProviderEditor key={record.etag} initial={record} roles={roles} onSave={saved} />}
      </RecordDetails> : <ProviderEditor roles={roles} onSave={saved} />}
    </SettingsDialog>}
  </Card>
}
