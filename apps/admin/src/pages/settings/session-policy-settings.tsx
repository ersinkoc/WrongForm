import type { Revision, TenantPasswordPolicy, TenantSessionIdlePolicy, TenantSessionPolicy } from '@wrongform/sdk'
import { Accordion, Button, Card, Field, Input, Skeleton, Switch } from '@wrongform/ui'
import { useState } from 'react'
import { isStale, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function SessionPolicySettings() {
  const { t } = useMessages()
  return <Card className="min-w-0">
    <Accordion.Root type="single" collapsible>
      <Accordion.Item value="duration">
        <Accordion.Header><Accordion.Trigger>{t('sessionPolicy.title')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><SessionPolicyEditor /></Accordion.Content>
      </Accordion.Item>
      <Accordion.Item value="inactivity">
        <Accordion.Header><Accordion.Trigger>{t('sessionPolicy.idleTitle')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><SessionIdleEditor /></Accordion.Content>
      </Accordion.Item>
      <Accordion.Item value="password">
        <Accordion.Header><Accordion.Trigger>{t('passwordPolicy.title')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><PasswordPolicyEditor /></Accordion.Content>
      </Accordion.Item>
    </Accordion.Root>
  </Card>
}

function PasswordPolicyEditor() {
  const { t } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.tenantPasswordPolicy)
  const [saved, setSaved] = useState<Revision<TenantPasswordPolicy> | null>(null)
  if (resource.kind === 'loading') return <Skeleton className="h-20 rounded-xl" />
  if (resource.kind === 'error') return <div className="grid justify-items-start gap-3">
    <RequestError error={resource.error} />
    <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const record = saved ?? resource.value
  return <PasswordPolicyForm key={record.etag} record={record} saved={saved !== null} onSaved={setSaved}
    reload={() => { setSaved(null); reload() }} />
}

function PasswordPolicyForm({ record, saved, onSaved, reload }: {
  readonly record: Revision<TenantPasswordPolicy>
  readonly saved: boolean
  readonly onSaved: (value: Revision<TenantPasswordPolicy>) => void
  readonly reload: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [text, setText] = useState(String(record.value.minLength))
  const [clearLegacy, setClearLegacy] = useState(false)
  const minimum = Number(text)
  const installationMinimum = 8
  const valid = Number.isSafeInteger(minimum) && minimum >= installationMinimum && minimum <= 1_024
  const changed = minimum !== record.value.minLength || clearLegacy
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (valid && changed) void run(async () => onSaved(await client.updateTenantPasswordPolicy(minimum, record.etag, clearLegacy)))
  }}>
    <Field label={t('passwordPolicy.minimum')} description={t('passwordPolicy.timing')} required>{control =>
      <Input {...control} type="number" min={installationMinimum} max={1_024} step={1} value={text} className="max-w-40"
        onChange={event => setText(event.currentTarget.value)} disabled={busy} />}
    </Field>
    {record.value.legacyBreachRequirement && <Field label={t('passwordPolicy.clearLegacy')}
      description={t('passwordPolicy.legacyDescription')} className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 [&>div]:col-span-2">
      {control => <Switch {...control} checked={clearLegacy} onCheckedChange={setClearLegacy} disabled={busy} />}
    </Field>}
    <RequestError error={error} />
    {saved && !changed && <p className="m-0 text-sm" role="status">{t('passwordPolicy.saved')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={!valid || !changed || busy}>{t('settings.save')}</Button>
      {isStale(error) && <Button variant="secondary" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>}
    </div>
  </form>
}

function SessionIdleEditor() {
  const { t } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.tenantSessionIdlePolicy)
  const [saved, setSaved] = useState<Revision<TenantSessionIdlePolicy> | null>(null)
  if (resource.kind === 'loading') return <Skeleton className="h-20 rounded-xl" />
  if (resource.kind === 'error') return <div className="grid justify-items-start gap-3">
    <RequestError error={resource.error} />
    <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const record = saved ?? resource.value
  return <SessionIdleForm key={record.etag} record={record} saved={saved !== null} onSaved={setSaved}
    reload={() => { setSaved(null); reload() }} />
}

function SessionIdleForm({ record, saved, onSaved, reload }: {
  readonly record: Revision<TenantSessionIdlePolicy>
  readonly saved: boolean
  readonly onSaved: (value: Revision<TenantSessionIdlePolicy>) => void
  readonly reload: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const { minutes: current } = record.value
  const [enabled, setEnabled] = useState(current !== null)
  const [text, setText] = useState(String(current ?? 30))
  const minutes = enabled ? Number(text) : null
  const valid = minutes === null || (Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 525_600)
  const changed = minutes !== current
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (valid && changed) void run(async () => onSaved(await client.updateTenantSessionIdlePolicy(minutes, record.etag)))
  }}>
    <Field label={t('sessionPolicy.idleEnable')} description={t('sessionPolicy.idleTiming')}
      className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 [&>div]:col-span-2">
      {control => <Switch {...control} checked={enabled} onCheckedChange={setEnabled} disabled={busy} />}
    </Field>
    {enabled && <Field label={t('sessionPolicy.idleMinutes')} required>{control =>
      <Input {...control} type="number" min={1} max={525_600} step={1} value={text} className="max-w-40"
        onChange={event => setText(event.currentTarget.value)} disabled={busy} />
    }</Field>}
    <RequestError error={error} />
    {saved && !changed && <p className="m-0 text-sm" role="status">{t('sessionPolicy.idleSaved')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={!valid || !changed || busy}>{t('settings.save')}</Button>
      {isStale(error) && <Button variant="secondary" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>}
    </div>
  </form>
}

function SessionPolicyEditor() {
  const { t } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.tenantSessionPolicy)
  const [saved, setSaved] = useState<Revision<TenantSessionPolicy> | null>(null)
  if (resource.kind === 'loading') return <Skeleton className="h-20 rounded-xl" />
  if (resource.kind === 'error') return <div className="grid justify-items-start gap-3">
    <RequestError error={resource.error} />
    <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const record = saved ?? resource.value
  return <SessionPolicyForm key={record.etag} record={record} saved={saved !== null} onSaved={setSaved}
    reload={() => { setSaved(null); reload() }} />
}

function SessionPolicyForm({ record, saved, onSaved, reload }: {
  readonly record: Revision<TenantSessionPolicy>
  readonly saved: boolean
  readonly onSaved: (value: Revision<TenantSessionPolicy>) => void
  readonly reload: () => void
}) {
  const { t, formatNumber } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const { hours: current, installationHours } = record.value
  const [shorter, useShorter] = useState(current !== null)
  const [text, setText] = useState(String(current ?? Math.max(1, installationHours - 1)))
  const hours = shorter ? Number(text) : null
  const valid = hours === null || (Number.isSafeInteger(hours) && hours > 0 && hours < installationHours)
  const changed = hours !== current
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (valid && changed) void run(async () => onSaved(await client.updateTenantSessionPolicy(hours, record.etag)))
  }}>
    <p className="m-0 text-sm text-(--wf-color-muted)">{t('sessionPolicy.installation', { hours: formatNumber(installationHours) })}</p>
    <Field label={t('sessionPolicy.useShorter')} description={t('sessionPolicy.timing')}
      className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 [&>div]:col-span-2">
      {control => <Switch {...control} checked={shorter} onCheckedChange={useShorter} disabled={busy || installationHours <= 1} />}
    </Field>
    {shorter && <Field label={t('sessionPolicy.hours')} required>{control =>
      <Input {...control} type="number" min={1} max={installationHours - 1} step={1} value={text} className="max-w-40"
        onChange={event => setText(event.currentTarget.value)} disabled={busy} />
    }</Field>}
    <RequestError error={error} />
    {saved && !changed && <p className="m-0 text-sm" role="status">{t('sessionPolicy.saved')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={!valid || !changed || busy}>{t('settings.save')}</Button>
      {isStale(error) && <Button variant="secondary" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>}
    </div>
  </form>
}
