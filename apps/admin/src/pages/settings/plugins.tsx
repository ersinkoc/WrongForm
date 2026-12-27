import { v } from '@oxog/vld'
import { Badge, Button } from '@wrongform/ui'
import type { JsonValue, Revision, TenantPlugin } from '@wrongform/sdk'
import { useMemo, useState } from 'react'
import { useApi, useTenantPermissions } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { everyPage, ListFilter, PagedTable } from '../paged-table.js'
import styles from '../../app.module.css'
import settings from './settings.module.css'
import { GoogleSheetsSettings } from './google-sheets.js'
import { pluginFields, pluginValues } from './plugin-config.js'
import { PluginConfigEditor } from './plugin-config-editor.js'
import type { PluginEditorMode } from './plugin-config-editor.js'
import { RecordDetails, SettingsDialog, SettingsForm, TextField } from './settings-form.js'
import { pdfSigningIdentityLabel, PdfSigningIdentity } from './pdf-signing-identity.js'

const writeSecretSchema = v.strictObject({ value: v.string().min(1) })

function localText(text: Record<string, string>, locale: string, fallback: string) {
  return text[locale] ?? text.en ?? fallback
}

const pluginFilters = ['all', 'enabled', 'disabled', 'unavailable'] as const

function pluginState(plugin: TenantPlugin) {
  if (plugin.status !== 'installed' || (plugin.configuredEnabled && !plugin.enabled)) return 'unavailable'
  return plugin.enabled ? 'enabled' : 'disabled'
}

function PluginStatus({ plugin }: { readonly plugin: TenantPlugin }) {
  const { t } = useMessages()
  if (plugin.status === 'failed') return <Badge tone="danger">{t('plugins.failed')}</Badge>
  const state = pluginState(plugin)
  return <Badge tone={state === 'enabled' ? 'success' : 'neutral'}>{t(`plugins.${state}`)}</Badge>
}

function PluginValues({ plugin }: { readonly plugin: TenantPlugin }) {
  const { t } = useMessages()
  const values = pluginValues(plugin.configSchema ?? {}, plugin.config)
  const text = (value: JsonValue) => value === null ? t('plugins.null') : typeof value === 'boolean' ? t(value ? 'plugins.true' : 'plugins.false')
    : typeof value === 'object' ? <code className={settings.jsonEditor}>{JSON.stringify(value, null, 2)}</code>
      : value === '' ? t('app.none') : String(value)
  if (!values.length) return <p className={settings.secondary}>{t('plugins.noSettings')}</p>
  return <dl className={settings.pluginValues}>{values.map(({ name, label, value, inherited }) => <div key={name}>
    <dt>{label}</dt>
    <dd>{value === undefined ? t('plugins.inherited') : text(value)}
      {inherited && value !== undefined && <span className={settings.secondary}>{t('plugins.defaultValue')}</span>}</dd>
  </div>)}</dl>
}

function PluginDetail({ record, manage, done }: { readonly record: Revision<TenantPlugin>; readonly manage: boolean; readonly done: () => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [mode, setMode] = useState<PluginEditorMode | null>(null)
  const [secretName, selectSecret] = useState<string | null>(null)
  const plugin = record.value
  const secret = plugin.secrets.find(entry => entry.name === secretName)
  const installed = plugin.status === 'installed'
  const localSigning = plugin.id === 'signing-pades'
  const signingCopy = pdfSigningIdentityLabel(locale)

  if (mode) return <PluginConfigEditor record={record} mode={mode} done={done} />
  if (localSigning && secret?.name === 'identity') return <PdfSigningIdentity done={done} />
  if (secret) return <>
    <p>{localText(secret.label, locale, secret.name)}</p>
    <p>{t('plugins.secretHelp')}</p>
    <SettingsForm initial={{ value: '' }} schema={writeSecretSchema} submitLabel={t('plugins.writeSecret')}
      save={async ({ value }) => { await client.putPluginSecret(plugin.id, secret.name, value); done() }}>
      {form => <TextField form={form} name="value" label={t('plugins.secretValue')} type="password" autoComplete="new-password" required />}
    </SettingsForm>
  </>

  return <>
    <dl className={styles.details}>
      <div><dt>{t('plugins.effective')}</dt><dd><PluginStatus plugin={plugin} /></dd></div>
      <div><dt>{t('plugins.requirements')}</dt><dd>{plugin.dependsOn.join(', ') || t('app.none')}</dd></div>
    </dl>
    {manage && (installed || plugin.configuredEnabled) && <div className={settings.rowActions}>
      {localSigning ? <Button onClick={() => setMode('activation')}>{signingCopy.activate}</Button> :
        (!installed || !plugin.configSchema || pluginFields(plugin.configSchema, plugin.config).length > 0) &&
        <Button onClick={() => setMode(installed && plugin.configSchema ? 'fields' : 'activation')}>{t('plugins.configure')}</Button>}
      {!localSigning && installed && plugin.configSchema && <Button variant="secondary" onClick={() => setMode('json')}>{t('plugins.editJson')}</Button>}
    </div>}
    {!localSigning && plugin.configSchema && <section className={settings.pluginSection}>
      <h2>{t('plugins.config')}</h2>
      <PluginValues plugin={plugin} />
    </section>}
    {plugin.secrets.length > 0 && <section className={settings.pluginSection}>
      <h2>{t('plugins.secrets')}</h2>
      {plugin.secrets.map(entry => <div key={entry.name} className={settings.workspaceNode}>
        <span>{localSigning && entry.name === 'identity' ? signingCopy.file : localText(entry.label, locale, entry.name)}</span>
        <Badge>{t(entry.configured ? 'plugins.secretPresent' : 'plugins.secretMissing')}</Badge>
        {manage && installed && (localSigning && entry.name === 'identity'
          ? <Button variant="secondary" onClick={() => selectSecret(entry.name)}>{entry.configured ? signingCopy.replace : signingCopy.upload}</Button>
          : <Button variant="secondary" onClick={() => selectSecret(entry.name)}
            aria-label={`${t('plugins.writeSecret')} · ${localText(entry.label, locale, entry.name)}`}>{t('plugins.writeSecret')}</Button>)}
      </div>)}
    </section>}
  </>
}

export default function Plugins() {
  const client = useApi()
  const { t, locale } = useMessages()
  const manage = useTenantPermissions().includes('plugins:manage')
  const [selected, select] = useState<{ readonly plugin: TenantPlugin } | null>(null)
  const [generation, refresh] = useState(0)
  const [query, setQuery] = useState('')
  const [state, setState] = useState<string>('all')
  const load = useMemo(() => everyPage(client.plugins), [client])
  const search = query.trim().toLocaleLowerCase(locale)
  const name = (plugin: TenantPlugin) => localText(plugin.displayName, locale, plugin.id)
  const closeSelection = () => select(current => current === selected ? null : current)
  return <>
    <div className="grid gap-4">
      <PageHeading>{t('navigation.plugins')}</PageHeading>
      <GoogleSheetsSettings />
      <PagedTable heading={false} key={generation} title={t('navigation.plugins')} empty={t('plugins.empty')} load={load} filter={{
        keep: plugin => (state === 'all' || pluginState(plugin) === state)
          && [name(plugin), localText(plugin.description, locale, ''), plugin.id].some(text => text.toLocaleLowerCase(locale).includes(search)),
        empty: t('plugins.noMatch'), emptyHelp: t('plugins.noMatchHelp'),
        controls: (shown, total) => <ListFilter label={t('plugins.search')} query={query} onQuery={setQuery} shown={shown} total={total}
          choice={{ label: t('plugins.status'), value: state, onChange: setState,
            options: pluginFilters.map(value => ({ value, label: t(value === 'all' ? 'plugins.all' : `plugins.${value}`) })) }} />,
      }} columns={[
        { id: 'name', header: t('navigation.plugins'), rowHeader: true, cell: plugin => <div>{name(plugin)}
          <p className={styles.tableDescription}>{localText(plugin.description, locale, '')}</p></div> },
        { id: 'version', header: t('plugins.version'), cell: plugin => plugin.version },
        { id: 'status', header: t('plugins.status'), cell: plugin => <PluginStatus plugin={plugin} /> },
        { id: 'action', header: t('settings.action'), cell: plugin => <Button variant="secondary" onClick={() => select({ plugin })}
          aria-label={`${t('plugins.details')} · ${name(plugin)}`}>{t('plugins.details')}</Button> },
      ]} />
    </div>
    {selected && <SettingsDialog title={name(selected.plugin)} close={closeSelection}>
      <RecordDetails id={selected.plugin.id} load={client.plugin}>
        {record => <PluginDetail record={record} manage={manage} done={() => { closeSelection(); refresh(previous => previous + 1) }} />}
      </RecordDetails>
    </SettingsDialog>}
  </>
}
