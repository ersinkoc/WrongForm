import { aiFeatures, aiTranslationGlossarySchema, tenantAiSelectionInputSchema, WrongformApiError } from '@wrongform/sdk'
import type { AiConnection, AiFeature, AiTranslationGlossary, Revision, TenantAiSelection, TenantAiSettings } from '@wrongform/sdk'
import { AddIcon, Button, Card, Field, IconButton, Input, Select, Switch, TrashIcon } from '@wrongform/ui'
import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource, useTenantPermissions } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { Link } from '../../router.js'

const off = 'off'
const piiPolicies = ['off', 'mask', 'block'] as const
const pluginsPath = '/admin/settings/plugins'
const modelGroupClass = 'm-0 grid min-w-0 gap-3 rounded-xl border border-solid border-(--wf-color-border) px-3 pb-3 sm:px-4'
type Glossary = AiTranslationGlossary
type Provider = TenantAiSettings['providers'][number]
type FeatureTargets = Partial<NonNullable<TenantAiSelection['perFeature']>>
type ModelTarget = NonNullable<FeatureTargets[AiFeature]>
type ConnectionResult = { readonly target: 'default' | 'fallback' | AiFeature; readonly result?: AiConnection }

function savedFallback(selection: TenantAiSelection | null) {
  return selection?.fallback ?? (selection?.fallbackModel ? { provider: selection.provider, model: selection.fallbackModel } : undefined)
}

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
    <Link href="/admin/settings/ai/usage" className="w-fit text-sm">{t('ai.viewUsage')}</Link>
  </Card>
}

function ConnectionStatus({ connection, model }: { readonly connection: AiConnection; readonly model: string }) {
  const { t } = useMessages()
  const capabilities = connection.models.find(option => option.id === model.trim())
  const labels = [
    capabilities?.vision && t('ai.vision'),
    capabilities?.tools && t('ai.tools'),
    capabilities?.jsonSchema && t('ai.structuredOutput'),
    capabilities?.local && t('ai.localModel'),
  ].filter(Boolean)

  return <div role="status" className="grid gap-2 rounded-lg bg-(--wf-color-background) p-3 text-sm">
    <p className="m-0">{t(connection.selectedModelAvailable ? 'ai.connected' : 'ai.modelUnavailable', { count: connection.models.length })}</p>
    {labels.length > 0 && <p className="m-0 text-(--wf-color-muted)">{labels.join(' · ')}</p>}
  </div>
}

function AssignedModel({ label, providerLabelText, removeLabel, target, providers, connection, error,
  canEdit, canTest, busy, onChange, onRemove, onTest }: {
  readonly label: string
  readonly providerLabelText: string
  readonly removeLabel: string
  readonly target: ModelTarget
  readonly providers: readonly Provider[]
  readonly connection: AiConnection | undefined
  readonly error: unknown
  readonly canEdit: boolean
  readonly canTest: boolean
  readonly busy: boolean
  readonly onChange: (target: ModelTarget) => void
  readonly onRemove: () => void
  readonly onTest: () => void
}) {
  const { t, locale } = useMessages()
  const listId = useId()
  const selected = providers.find(option => option.id === target.provider)
  const options = providers.map(option => ({ value: option.id, label: providerLabel(option, locale), disabled: !option.active }))
  if (!selected) options.push({ value: target.provider, label: target.provider, disabled: true })

  return <fieldset className={modelGroupClass}>
    <legend className="px-1 text-sm font-semibold">{label}</legend>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <Field label={providerLabelText} required>{control => <Select value={target.provider} options={options}
        disabled={!canEdit || busy} triggerProps={control} onValueChange={provider => onChange({ provider, model: '' })} />}</Field>
      <Field label={t('ai.model')} required>{control => <Input {...control} value={target.model}
        list={listId} maxLength={240} readOnly={!canEdit} disabled={busy || selected?.active !== true}
        onChange={event => onChange({ ...target, model: event.target.value })} />}</Field>
    </div>
    <datalist id={listId}>{connection?.models.map(option => <option key={option.id} value={option.id} />)}</datalist>
    {!selected?.active && <p className="m-0 text-sm text-(--wf-color-muted)">{t('ai.inactive')}</p>}
    {canEdit && <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={!canTest || busy} onClick={onTest}>{t('ai.test')}</Button>
      <Button variant="ghost" disabled={busy} onClick={onRemove}>{removeLabel}</Button>
    </div>}
    {connection && <ConnectionStatus connection={connection} model={target.model} />}
    <RequestError error={error} />
  </fieldset>
}

function GlossarySettings({ entries, defaultLocale, editable, error, change, t }: {
  readonly entries: Glossary
  readonly defaultLocale: string
  readonly editable: boolean
  readonly error: boolean
  readonly change: (entries: Glossary) => void
  readonly t: ReturnType<typeof useMessages>['t']
}) {
  const languageCodes = useId()
  const languages = new Intl.DisplayNames([defaultLocale], { type: 'language' })
  return <section className="grid min-w-0 gap-3 border-t border-(--wf-color-border) pt-4">
    <h2 className="m-0 text-base font-semibold">{t('ai.glossary')}</h2>
    <p className="m-0 text-sm text-(--wf-color-muted)">{t('ai.glossaryHelp')}</p>
    {entries.length > 0 && editable && <datalist id={languageCodes}>
      {['tr', 'en', 'de', 'fr', 'es', 'it', 'ar', 'pt-BR', 'ja', 'zh-Hans'].map(code =>
        <option key={code} value={code} label={languages.of(code)} />)}
    </datalist>}
    {entries.map((entry, index) => {
      const row = index + 1
      const update = (property: keyof Glossary[number], value: string) => change(entries.with(index, { ...entry, [property]: value }))
      return <fieldset key={row} className={modelGroupClass} disabled={!editable}>
        <legend className="px-1 text-sm font-medium">{t('ai.glossaryTerm', { number: row })}</legend>
        <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_auto] sm:items-end">
          <Field label={t('ai.glossarySource')}>{control => <Input {...control} value={entry.source} maxLength={200}
            onChange={event => update('source', event.currentTarget.value)} />}</Field>
          <Field label={t('ai.glossaryTarget')}>{control => <Input {...control} value={entry.target} maxLength={200}
            onChange={event => update('target', event.currentTarget.value)} />}</Field>
          <Field label={t('ai.glossaryLocale')}>{control => <Input {...control} value={entry.locale} list={languageCodes} maxLength={35}
            onChange={event => update('locale', event.currentTarget.value)} />}</Field>
          {editable && <IconButton label={t('ai.glossaryRemove', { number: row })} variant="ghost"
            onClick={() => change(entries.filter((_, position) => position !== index))}><TrashIcon width={16} height={16} /></IconButton>}
        </div>
      </fieldset>
    })}
    {error && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('ai.glossaryInvalid')}</p>}
    {editable && <Button variant="secondary" className="justify-self-start" disabled={entries.length >= 100}
      onClick={() => change([...entries, { source: '', target: '', locale: defaultLocale }])}>
      <AddIcon width={16} height={16} />{t('ai.glossaryAdd')}
    </Button>}
  </section>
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
  const [fallback, setFallback] = useState(() => savedFallback(initial.value.selection))
  const [featureTargets, setFeatureTargets] = useState<FeatureTargets>(initial.value.selection?.perFeature ?? {})
  const [requireLocal, setRequireLocal] = useState(initial.value.privacy?.requireLocalForSubmissionData ?? false)
  const [glossary, setGlossary] = useState<Glossary>(initial.value.glossary ?? [])
  const [piiPolicy, setPiiPolicy] = useState(initial.value.privacy?.piiPolicy ?? off)
  const [key, setKey] = useState('')
  const [connection, setConnection] = useState<ConnectionResult>()
  const [conflict, setConflict] = useState(false)
  const [saved, setSaved] = useState(false)
  const { run, busy, error } = useAction()
  const modelOptions = useId()
  const stored = settings.value.selection
  const checkedGlossary = aiTranslationGlossarySchema.safeParse(glossary)
  const glossaryDirty = JSON.stringify(glossary) !== JSON.stringify(settings.value.glossary ?? [])
  const localityDirty = requireLocal !== (settings.value.privacy?.requireLocalForSubmissionData ?? false)
  const piiPolicyDirty = piiPolicy !== (settings.value.privacy?.piiPolicy ?? off)
  const privacyDirty = localityDirty || piiPolicyDirty
  const currentFallback = savedFallback(stored)
  const fallbackDirty = fallback?.provider !== currentFallback?.provider || fallback?.model.trim() !== currentFallback?.model
  const activeProviders = settings.value.providers.filter(option => option.active)
  const selected = settings.value.providers.find(option => option.id === provider)
  const defaultConnection = connection?.target === 'default' ? connection.result : undefined
  const featureTargetsDirty = aiFeatures.some(feature => {
    const draft = featureTargets[feature]
    const saved = stored?.perFeature?.[feature]
    return draft?.provider !== saved?.provider || draft?.model.trim() !== saved?.model
  })
  const preserveLegacyFallback = !fallbackDirty && !stored?.fallback && stored?.fallbackModel && provider === stored.provider
  const parsed = tenantAiSelectionInputSchema.safeParse({
    provider, model,
    ...(preserveLegacyFallback ? { fallbackModel: stored.fallbackModel } : (fallback || currentFallback) && { fallback: fallback ?? null }),
    ...(featureTargetsDirty && { perFeature: featureTargets }),
  })
  const dirty = provider !== (stored?.provider ?? off) || model.trim() !== (stored?.model ?? '') ||
    fallbackDirty || key.trim() !== '' || featureTargetsDirty || privacyDirty || glossaryDirty
  const fallbackActive = activeProviders.some(option => option.id === fallback?.provider)
  const inactiveTarget = aiFeatures.some(feature => {
    const target = featureTargets[feature]
    return target && !settings.value.providers.some(option => option.id === target.provider && option.active)
  })
  const canTest = canEdit && !dirty && !!stored && selected?.active === true
  const canSave = canEdit && !busy && !conflict && dirty && checkedGlossary.success &&
    (provider === off || (selected?.active && !inactiveTarget && (!fallback || fallbackActive) && parsed.success))
  const options = [{ value: off, label: t('ai.off') }, ...settings.value.providers.map(value => ({
    value: value.id, label: providerLabel(value, locale),
  })), ...(provider !== off && !selected ? [{ value: provider, label: provider }] : [])]

  function choose(value: string) {
    setProvider(value)
    setModel(value === stored?.provider ? stored.model : '')
    setKey('')
    setConnection(undefined)
    setSaved(false)
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || !checkedGlossary.success || provider !== off && !parsed.success) return
    const glossaryPatch = glossaryDirty ? { glossary: checkedGlossary.data } : {}
    const selection = parsed.success && provider !== off ? parsed.data : null
    void run(async () => {
      setConnection(undefined)
      try {
        const value = await client.updateTenantAiSettings({
          selection, ...glossaryPatch, ...(key.trim() && selection && canManagePlugins && { apiKey: key.trim() }),
          ...(privacyDirty && { privacy: { requireLocalForSubmissionData: requireLocal, ...(piiPolicyDirty && { piiPolicy }) } }),
        }, settings.etag)
        setSettings(value)
        setFallback(savedFallback(value.value.selection))
        setFeatureTargets(value.value.selection?.perFeature ?? {})
        setRequireLocal(value.value.privacy?.requireLocalForSubmissionData ?? false)
        setPiiPolicy(value.value.privacy?.piiPolicy ?? off)
        setGlossary(value.value.glossary ?? [])
        setKey('')
        setConnection(undefined)
        setSaved(true)
      } catch (failure) {
        if (failure instanceof WrongformApiError && failure.code === 'conflict.stale') setConflict(true)
        throw failure
      }
    })
  }

  function changeFallback(target?: ModelTarget) {
    setFallback(target)
    setConnection(undefined)
    setSaved(false)
  }

  function changeFeature(feature: AiFeature, target?: ModelTarget) {
    setFeatureTargets(current => {
      const next = { ...current }
      if (target) next[feature] = target
      else delete next[feature]
      return next
    })
    setConnection(undefined)
    setSaved(false)
  }

  function checkConnection(target: ConnectionResult['target']) {
    void run(async () => {
      setConnection({ target })
      const request = target === 'default' ? client.testTenantAiConnection()
        : target === 'fallback' ? client.testAiFallbackConnection() : client.testAiFeatureConnection(target)
      const result = await request
      setConnection({ target, result })
    })
  }

  const remainingFeatures = aiFeatures.filter(feature => !featureTargets[feature])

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
        {provider !== off && <>
          <Field label={t('ai.primaryModel')} required>{control => <Input {...control} value={model}
            list={modelOptions} maxLength={240} readOnly={!canEdit} disabled={busy || selected?.active !== true} onChange={event => {
              setModel(event.target.value)
              setConnection(undefined)
              setSaved(false)
            }} />}</Field>
          <datalist id={modelOptions}>{defaultConnection?.models.map(option => <option key={option.id} value={option.id} />)}</datalist>
        </>}
        {selected?.active && selected.key !== 'unavailable' && (canEdit && canManagePlugins
          ? <Field label={t('ai.key')} description={t(selected.key === 'set' ? 'ai.keyStored' : 'ai.keyMissing')}>
            {control => <Input {...control} type="password" autoComplete="new-password" value={key} maxLength={4_096}
              disabled={busy} onChange={event => { setKey(event.target.value); setSaved(false) }} />}
          </Field>
          : <p className="m-0 text-sm text-(--wf-color-muted)">{t(selected.key === 'set' ? 'ai.keyStored' : 'ai.keyMissing')}</p>)}
        {provider !== off && fallback && <AssignedModel label={t('ai.fallback')} providerLabelText={t('ai.fallbackProvider')}
          target={fallback} providers={settings.value.providers} removeLabel={t('ai.removeFallback')}
          canEdit={canEdit} canTest={canTest && fallbackActive} busy={busy}
          connection={connection?.target === 'fallback' ? connection.result : undefined}
          error={connection?.target === 'fallback' ? error : undefined}
          onChange={changeFallback} onRemove={() => changeFallback()} onTest={() => checkConnection('fallback')} />}
        {provider !== off && !fallback && canEdit && activeProviders.length > 0 && <fieldset className={modelGroupClass}>
          <legend className="px-1 text-sm font-semibold">{t('ai.fallback')}</legend>
          <Field label={t('ai.fallbackProvider')}>{control => <Select value="" placeholder={t('ai.chooseFallback')}
            triggerProps={control} disabled={busy} onValueChange={provider => changeFallback({ provider, model: '' })}
            options={activeProviders.map(option => ({ value: option.id, label: providerLabel(option, locale) }))} />}</Field>
        </fieldset>}
        {provider !== off && <section className="grid min-w-0 gap-3 border-t border-(--wf-color-border) pt-4">
          <div className="grid gap-1">
            <h2 className="m-0 text-base font-semibold">{t('ai.featureModels')}</h2>
            <p className="m-0 text-sm text-(--wf-color-muted)">{t('ai.featureModelHelp')}</p>
          </div>
          {aiFeatures.map(feature => {
            const target = featureTargets[feature]
            return target && <AssignedModel key={feature} label={t(`ai.feature.${feature}`)} providerLabelText={t('ai.provider')}
              removeLabel={t('ai.useDefault')} target={target} providers={settings.value.providers}
              canEdit={canEdit} canTest={canTest && settings.value.providers.some(option => option.active && option.id === target.provider)}
              busy={busy} connection={connection?.target === feature ? connection.result : undefined}
              error={connection?.target === feature ? error : undefined}
              onChange={value => changeFeature(feature, value)} onRemove={() => changeFeature(feature)}
              onTest={() => checkConnection(feature)} />
          })}
          {canEdit && selected?.active && remainingFeatures.length > 0 &&
            <Field label={t('ai.assignFeature')} className="max-w-sm">{control => <Select
              value="" placeholder={t('ai.chooseFeature')} disabled={busy} triggerProps={control}
              options={remainingFeatures.map(feature => ({ value: feature, label: t(`ai.feature.${feature}`) }))}
              onValueChange={value => {
                const feature = remainingFeatures.find(option => option === value)
                if (feature) changeFeature(feature, { provider, model: '' })
              }} />}</Field>}
        </section>}
        <section className="grid min-w-0 gap-3 border-t border-(--wf-color-border) pt-4">
          <h2 className="m-0 text-base font-semibold">{t('ai.privacy')}</h2>
          <Field label={t('ai.piiPolicy')} description={t('ai.piiPolicyHelp')} className="max-w-md">{control => <Select
            value={piiPolicy} options={piiPolicies.map(value => ({ value, label: t(`ai.piiPolicy.${value}`) }))}
            triggerProps={control} disabled={!canEdit || busy} onValueChange={value => {
              const policy = piiPolicies.find(option => option === value)
              if (!policy) return
              setPiiPolicy(policy)
              setConnection(undefined)
              setSaved(false)
            }} />}</Field>
          <Field label={t('ai.localResponses')} description={t('ai.localResponsesHelp')}
            className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 [&>div]:col-span-2">
            {control => <Switch {...control} checked={requireLocal} disabled={!canEdit || busy} onCheckedChange={value => {
              setRequireLocal(value)
              setConnection(undefined)
              setSaved(false)
            }} />}
          </Field>
        </section>
        <GlossarySettings entries={glossary} defaultLocale={locale} editable={canEdit && !busy}
          error={!checkedGlossary.success && glossary.every(entry => entry.source.trim() && entry.target.trim() && entry.locale.trim())}
          change={entries => { setGlossary(entries); setSaved(false); setConnection(undefined) }} t={t} />
        {conflict && <div className="grid justify-items-start gap-2">
          <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('ai.stale')}</p>
          <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
            const value = await client.tenantAiSettings()
            setSettings(value)
            if (!fallbackDirty) setFallback(savedFallback(value.value.selection))
            if (!featureTargetsDirty) setFeatureTargets(value.value.selection?.perFeature ?? {})
            if (!localityDirty) setRequireLocal(value.value.privacy?.requireLocalForSubmissionData ?? false)
            if (!piiPolicyDirty) setPiiPolicy(value.value.privacy?.piiPolicy ?? off)
            if (!glossaryDirty) setGlossary(value.value.glossary ?? [])
            setConflict(false)
            setConnection(undefined)
          })}>{t('ai.reload')}</Button>
        </div>}
        {(!connection || connection.target === 'default') && !(error instanceof WrongformApiError && error.code === 'conflict.stale') &&
          <RequestError error={error} />}
        {saved && <p role="status" className="m-0 text-sm">{t('ai.saved')}</p>}
        {canEdit && <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!canSave}>{t('settings.save')}</Button>
          {provider !== off && <Button variant="secondary" disabled={busy || !canTest}
            onClick={() => checkConnection('default')}>{t('ai.test')}</Button>}
        </div>}
        {defaultConnection && <ConnectionStatus connection={defaultConnection} model={model} />}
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
