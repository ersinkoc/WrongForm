import { tenantAiSelectionSchema, WrongformApiError } from '@wrongform/sdk'
import type { AiConnection, Revision, TenantAiSettings } from '@wrongform/sdk'
import { Button, Card, Field, Input, Select } from '@wrongform/ui'
import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource, useTenantPermissions } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { Link } from '../../router.js'

const off = 'off'
const pluginsPath = '/admin/settings/plugins'
type Provider = TenantAiSettings['providers'][number]

function providerLabel(provider: Provider, locale: string) {
  return provider.name[locale] ?? provider.name[locale.split('-')[0] ?? locale] ?? provider.name.en ?? provider.id
}

function TokenUsage({ usage }: { readonly usage: TenantAiSettings['usage'] }) {
  const { t, locale } = useMessages()
  const format = new Intl.NumberFormat(locale)
  const period = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${usage.period}-01T00:00:00Z`))
  const used = BigInt(usage.usedTokens)
  const limit = usage.limit
  const capped = limit !== null && limit > 0
  return <Card className="grid gap-3 self-start">
    <div className="grid gap-1">
      <h2 className="m-0 text-lg font-semibold">{t('ai.usage')}</h2>
      <p className="m-0 text-sm text-(--wf-color-muted)">{period}</p>
    </div>
    <p className="m-0 text-lg font-semibold tabular-nums">
      {limit === null ? t('ai.usedUnlimited', { used: format.format(used) }) :
        t('ai.usedWithLimit', { used: format.format(used), limit: format.format(limit) })}
    </p>
    {capped && <progress className="h-2 w-full accent-(--wf-color-primary)" aria-label={t('ai.usage')}
      value={used > BigInt(limit) ? limit : Number(used)} max={limit} />}
  </Card>
}

function AiSettingsForm({ initial }: { readonly initial: Revision<TenantAiSettings> }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const permissions = useTenantPermissions()
  const canEdit = permissions.includes('tenant:manage')
  const canManagePlugins = permissions.includes('plugins:manage')
  const [settings, setSettings] = useState(initial)
  const [provider, setProvider] = useState(initial.value.selection?.provider ?? off)
  const [model, setModel] = useState(initial.value.selection?.model ?? '')
  const [fallback, setFallback] = useState(initial.value.selection?.fallbackModel ?? '')
  const [key, setKey] = useState('')
  const [connection, setConnection] = useState<AiConnection>()
  const [conflict, setConflict] = useState(false)
  const [saved, setSaved] = useState(false)
  const { run, busy, error } = useAction()
  const modelOptions = useId()
  const stored = settings.value.selection
  const selected = settings.value.providers.find(option => option.id === provider)
  const parsed = tenantAiSelectionSchema.safeParse({ provider, model, ...(fallback.trim() && { fallbackModel: fallback }) })
  const dirty = provider !== (stored?.provider ?? off) || model.trim() !== (stored?.model ?? '') ||
    fallback.trim() !== (stored?.fallbackModel ?? '') || key.trim() !== ''
  const canTest = canEdit && !dirty && !!stored && selected?.active === true
  const canSave = canEdit && !busy && !conflict && dirty && (provider === off || (selected?.active && parsed.success))
  const options = [{ value: off, label: t('ai.off') }, ...settings.value.providers.map(value => ({
    value: value.id, label: providerLabel(value, locale),
  })), ...(provider !== off && !selected ? [{ value: provider, label: provider }] : [])]

  function choose(value: string) {
    setProvider(value)
    setModel(value === stored?.provider ? stored.model : '')
    setFallback(value === stored?.provider ? stored.fallbackModel ?? '' : '')
    setKey('')
    setConnection(undefined)
    setSaved(false)
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || provider !== off && !parsed.success) return
    const selection = parsed.success && provider !== off ? parsed.data : null
    void run(async () => {
      try {
        const value = await client.updateTenantAiSettings({
          selection, ...(key.trim() && selection && canManagePlugins && { apiKey: key.trim() }),
        }, settings.etag)
        setSettings(value)
        setKey('')
        setConnection(undefined)
        setSaved(true)
      } catch (failure) {
        if (failure instanceof WrongformApiError && failure.code === 'conflict.stale') setConflict(true)
        throw failure
      }
    })
  }

  return <div className="grid w-full min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.8fr)_minmax(16rem,1fr)]">
    <Card className="grid min-w-0 gap-4">
      <form className="grid gap-4" onSubmit={save} aria-busy={busy}>
        <Field label={t('ai.provider')}>{control => <Select value={provider} onValueChange={choose} disabled={!canEdit || busy}
          triggerProps={control} options={options} />}</Field>
        {provider === off && settings.value.providers.length === 0 && <p className="m-0 text-sm text-(--wf-color-muted)">{t('ai.noProviders')}</p>}
        {provider !== off && !selected?.active && <div className="flex flex-wrap items-center gap-2">
          <p className="m-0 text-sm text-(--wf-color-muted)">{t('ai.inactive')}</p>
          {selected && canEdit && canManagePlugins && <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
            const plugin = await client.plugin(selected.pluginId)
            await client.updatePlugin(selected.pluginId, { enabled: true }, plugin.etag)
            setSettings(await client.tenantAiSettings())
          })}>{t('ai.activate')}</Button>}
        </div>}
        {provider !== off && <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Field label={t('ai.model')} required>{control => <Input {...control} value={model}
            list={modelOptions} maxLength={240} readOnly={!canEdit} disabled={busy || selected?.active !== true} onChange={event => {
              setModel(event.target.value)
              setSaved(false)
            }} />}</Field>
          <Field label={t('ai.fallback')}>{control => <Input {...control} value={fallback}
            list={modelOptions} maxLength={240} readOnly={!canEdit} disabled={busy || selected?.active !== true} onChange={event => {
              setFallback(event.target.value)
              setSaved(false)
            }} />}</Field>
          <datalist id={modelOptions}>{connection?.models.map(option => <option key={option.id} value={option.id} />)}</datalist>
        </div>}
        {selected?.active && selected.key !== 'unavailable' && (canEdit && canManagePlugins
          ? <Field label={t('ai.key')} description={t(selected.key === 'set' ? 'ai.keyStored' : 'ai.keyMissing')}>
            {control => <Input {...control} type="password" autoComplete="new-password" value={key} maxLength={4_096}
              disabled={busy} onChange={event => { setKey(event.target.value); setSaved(false) }} />}
          </Field>
          : <p className="m-0 text-sm text-(--wf-color-muted)">{t(selected.key === 'set' ? 'ai.keyStored' : 'ai.keyMissing')}</p>)}
        {conflict && <div className="grid justify-items-start gap-2">
          <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('ai.stale')}</p>
          <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
            setSettings(await client.tenantAiSettings())
            setConflict(false)
            setConnection(undefined)
          })}>{t('ai.reload')}</Button>
        </div>}
        {!(error instanceof WrongformApiError && error.code === 'conflict.stale') && <RequestError error={error} />}
        {saved && <p role="status" className="m-0 text-sm">{t('ai.saved')}</p>}
        {canEdit && <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!canSave}>{t('settings.save')}</Button>
          {provider !== off && <Button variant="secondary" disabled={busy || !canTest} onClick={() => void run(async () => {
            setConnection(undefined)
            setConnection(await client.testTenantAiConnection())
          })}>{t('ai.test')}</Button>}
        </div>}
        {connection && <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm">
          {t(connection.selectedModelAvailable ? 'ai.connected' : 'ai.modelUnavailable', { count: connection.models.length })}
        </p>}
      </form>
      {permissions.includes('plugins:read') && <Link href={pluginsPath} className="w-fit text-sm">{t('ai.pluginSettings')}</Link>}
    </Card>
    <TokenUsage usage={settings.value.usage} />
  </div>
}

export default function AiSettings() {
  const { t } = useMessages()
  const client = useApi()
  const [state, retry] = useResource(client.tenantAiSettings)
  return <>
    <PageHeading>{t('navigation.ai')}</PageHeading>
    {state.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {state.kind === 'error' && <><RequestError error={state.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>}
    {state.kind === 'ready' && <AiSettingsForm initial={state.value} />}
  </>
}
