import { v } from '@oxog/vld'
import type { ScimCredential } from '@wrongform/sdk'
import { Accordion, Badge, Button, Card, Field, Input, Skeleton } from '@wrongform/ui'
import { useCallback, useRef, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { ScimRoleSettings } from './scim-role-settings.js'
import { SettingsDialog, SettingsForm, TextField } from './settings-form.js'

const fields = v.strictObject({
  name: v.string().trim().min(1).max(120),
  expiresAt: v.string().refine(value => !value || Number.isFinite(Date.parse(value)), 'Invalid date.'),
})

export function ScimSettings() {
  const { t } = useMessages()
  return <Card className="min-w-0">
    <Accordion.Root type="single" collapsible>
      <Accordion.Item value="keys"><Accordion.Header><Accordion.Trigger>{t('scim.title')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><DirectoryKeys /></Accordion.Content>
      </Accordion.Item>
      <Accordion.Item value="mapping"><Accordion.Header><Accordion.Trigger>{t('scim.mappingTitle')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><ScimRoleSettings /></Accordion.Content>
      </Accordion.Item>
    </Accordion.Root>
  </Card>
}

function DirectoryKeys() {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => collectPages(client.scimCredentials, signal), [client])
  const [resource, reload] = useResource(load)
  const [selection, select] = useState<'new' | ScimCredential | null>(null)
  const [issued, setIssued] = useState<string | null>(null)
  const [revoked, setRevoked] = useState(false)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <div className="grid gap-3">
    <Button className="justify-self-start" onClick={() => select('new')}>{t('scim.create')}</Button>
    {resource.kind === 'loading' && <Skeleton className="h-14 rounded-xl" />}
    {resource.kind === 'error' && <div>
      <RequestError error={resource.error} />
      <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {resource.kind === 'ready' && (resource.value.length ? <ul className="m-0 grid list-none gap-2 p-0">
      {resource.value.map(key => <li key={key.id} className="grid min-w-0 items-center gap-3 rounded-xl border border-(--wf-color-border) px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2"><strong className="wrap-anywhere">{key.name}</strong>
            {key.revokedAt ? <Badge>{t('keys.revoked')}</Badge>
              : key.expiresAt && Date.parse(key.expiresAt) <= Date.now() ? <Badge>{t('keys.expired')}</Badge> : <Badge tone="success">{t('keys.active')}</Badge>}
          </div>
          <p className="m-0 text-sm wrap-anywhere text-(--wf-color-muted)"><code>{key.prefix}</code>
            {' · '}{key.lastUsedAt ? t('scim.used', { date: date.format(new Date(key.lastUsedAt)) }) : t('scim.unused')}
            {key.expiresAt && ` · ${t('keys.expires')} ${date.format(new Date(key.expiresAt))}`}
          </p>
        </div>
        {!key.revokedAt && <Button variant="secondary" className="justify-self-start" onClick={() => select(key)}>{t('settings.revoke')}</Button>}
      </li>)}
    </ul> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('scim.empty')}</p>)}
    {revoked && <p className="m-0 text-sm" role="status">{t('scim.revoked')}</p>}
    {selection === 'new' && <SettingsDialog title={t('scim.create')} close={() => select(null)}>
      <SettingsForm initial={{ name: '', expiresAt: '' }} schema={fields} submitLabel={t('settings.create')}
        save={async ({ name, expiresAt }, requestKey) => {
          const result = await client.createScimCredential({ name, ...(expiresAt && { expiresAt: new Date(expiresAt).toISOString() }) }, requestKey)
          select(null)
          setIssued(result.token)
          reload()
        }}>
        {form => <>
          <TextField form={form} name="name" label={t('settings.name')} required maxLength={120} />
          <TextField form={form} name="expiresAt" label={t('keys.expirationInput')} type="datetime-local" />
        </>}
      </SettingsForm>
    </SettingsDialog>}
    {selection && selection !== 'new' && <RevokeDirectoryKey name={selection.name} close={() => select(null)} revoke={async () => {
      await client.revokeScimCredential(selection.id)
      select(null)
      setRevoked(true)
      reload()
    }} />}
    {issued && <IssuedDirectoryKey value={issued} close={() => setIssued(null)} />}
  </div>
}

function RevokeDirectoryKey({ name, revoke, close }: {
  readonly name: string; readonly revoke: () => Promise<void>; readonly close: () => void
}) {
  const { t } = useMessages()
  const action = useAction()
  return <SettingsDialog title={t('scim.revoke')} close={close}>
    <p>{t('scim.confirm', { name })}</p>
    <RequestError error={action.error} />
    <Button variant="danger" disabled={action.busy} onClick={() => void action.run(revoke)}>{t('settings.revoke')}</Button>
  </SettingsDialog>
}

function IssuedDirectoryKey({ value, close }: { readonly value: string; readonly close: () => void }) {
  const { t } = useMessages()
  const input = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState(false)
  return <SettingsDialog title={t('scim.token')} close={close}>
    <p>{t('scim.tokenHelp')}</p>
    <Field label={t('scim.token')}>{control => <Input {...control} ref={input} readOnly value={value}
      onFocus={event => event.currentTarget.select()} />}</Field>
    <Button variant="secondary" onClick={() => void (async () => {
      try { await navigator.clipboard.writeText(value); setCopied(true) }
      catch { input.current?.focus(); input.current?.select() }
    })()}>{t('scim.copy')}</Button>
    {copied && <p role="status">{t('scim.copied')}</p>}
  </SettingsDialog>
}
